import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { actionEmail, sendMail } from '../../services/mailer.js';
import { ah } from '../../utils/async.js';
import { sha256 } from '../../utils/crypto.js';
import { badRequest, HttpError, unauthorized } from '../../utils/http.js';
import { findValidActionToken, issueActionToken } from './actionTokens.js';
import { burnTime, hashPassword, passwordSchema, verifyPassword } from './password.js';
import { clearRefreshCookie, REFRESH_COOKIE, startSession } from './session.js';

export const authRouter = Router();

const strictLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: env.NODE_ENV === 'test' ? 1000 : 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait 15 minutes and try again.' } },
});

/**
 * Cookie-authenticated endpoints require a custom header. Browsers can't add it cross-site
 * without a CORS preflight, which our origin allowlist rejects — this blocks CSRF.
 */
const requireCsrfHeader: RequestHandler = (req, _res, next) =>
  req.get('x-officeflow') === '1' ? next() : next(new HttpError(403, 'CSRF', 'Missing request header'));

const email = z.string().trim().toLowerCase().email().max(254);
const tokenStr = z.string().min(20).max(200);

const publicUser = `u.id, u.email, u.role, u.organization_id, u.token_version, u.status, u.password_hash, p.full_name`;

// ---------- Login ----------
authRouter.post(
  '/login',
  strictLimit,
  ah(async (req, res) => {
    const body = z.object({ email, password: z.string().min(1).max(128) }).parse(req.body);
    const { rows } = await pool.query(
      `select ${publicUser} from users u left join employee_profiles p on p.user_id = u.id
        where u.email = $1 and u.deleted_at is null order by u.created_at limit 1`,
      [body.email],
    );
    const u = rows[0];
    const invalid = new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
    if (!u || !u.password_hash) {
      await burnTime(body.password);
      if (u?.status === 'INVITED') throw new HttpError(403, 'NOT_ACTIVATED', 'Please activate your account using the invitation link sent to your email.');
      throw invalid;
    }
    if (!(await verifyPassword(u.password_hash, body.password))) throw invalid;
    if (u.status === 'DEACTIVATED') throw new HttpError(403, 'ACCOUNT_DEACTIVATED', 'This account has been deactivated. Contact your administrator.');

    const accessToken = await withTransaction(async (c) => {
      await c.query('update users set last_login_at = now() where id = $1', [u.id]);
      await audit(c, { organizationId: u.organization_id, actorId: u.id, action: 'LOGIN', entityType: 'user', entityId: u.id, ip: req.ip });
      return startSession(c, u, req, res);
    });
    res.json({ data: { accessToken } });
  }),
);

// ---------- Refresh (rotation with reuse detection) ----------
authRouter.post(
  '/refresh',
  requireCsrfHeader,
  ah(async (req, res) => {
    const raw: string | undefined = req.cookies?.[REFRESH_COOKIE];
    if (!raw) throw unauthorized('No session');
    const result = await withTransaction(async (c) => {
      const { rows } = await c.query(
        `select rt.id, rt.family_id, rt.revoked_at, rt.rotated_at, rt.expires_at, u.id as user_id, u.organization_id, u.role, u.token_version, u.status
           from refresh_tokens rt join users u on u.id = rt.user_id
          where rt.token_hash = $1 and u.deleted_at is null for update of rt`,
        [sha256(raw)],
      );
      const t = rows[0];
      if (!t) return null;
      if (t.rotated_at && Date.now() - new Date(t.rotated_at).getTime() < 15_000) {
        // Two tabs refreshed at once: the other tab already rotated it. Not theft — ask the client to retry.
        return 'RACE' as const;
      }
      if (t.revoked_at && t.rotated_at) {
        // A rotated-out token was replayed: assume theft and kill the whole family.
        await c.query('update refresh_tokens set revoked_at = now() where family_id = $1 and revoked_at is null', [t.family_id]);
        await audit(c, { organizationId: t.organization_id, actorId: t.user_id, action: 'REFRESH_TOKEN_REUSE', entityType: 'user', entityId: t.user_id, ip: req.ip });
        return null;
      }
      if (t.revoked_at) return null; // logged out / password changed / family already killed
      if (new Date(t.expires_at) <= new Date() || t.status !== 'ACTIVE') return null;
      await c.query('update refresh_tokens set revoked_at = now(), rotated_at = now() where id = $1', [t.id]);
      return startSession(c, { id: t.user_id, organization_id: t.organization_id, role: t.role, token_version: t.token_version }, req, res, t.family_id);
    });
    if (result === 'RACE') throw new HttpError(409, 'REFRESH_RACE', 'Session was refreshed in another tab; retry');
    if (!result) {
      clearRefreshCookie(res);
      throw unauthorized('Session expired');
    }
    res.json({ data: { accessToken: result } });
  }),
);

// ---------- Logout ----------
authRouter.post(
  '/logout',
  requireCsrfHeader,
  ah(async (req, res) => {
    const raw: string | undefined = req.cookies?.[REFRESH_COOKIE];
    if (raw) await pool.query('update refresh_tokens set revoked_at = now() where token_hash = $1 and revoked_at is null', [sha256(raw)]);
    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

/** Signs out every device: bumping token_version invalidates all access tokens immediately. */
authRouter.post(
  '/logout-all',
  authenticate,
  ah(async (req, res) => {
    const me = req.user!;
    await withTransaction(async (c) => {
      await c.query('update users set token_version = token_version + 1 where id = $1', [me.id]);
      await c.query('update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [me.id]);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'LOGOUT_ALL', entityType: 'user', entityId: me.id, ip: req.ip });
    });
    clearRefreshCookie(res);
    res.status(204).end();
  }),
);

// ---------- Invitation ----------
authRouter.post(
  '/invitations/inspect',
  strictLimit,
  ah(async (req, res) => {
    const { token } = z.object({ token: tokenStr }).parse(req.body);
    const t = await findValidActionToken(pool, token, 'INVITE');
    if (!t) throw new HttpError(410, 'LINK_INVALID', 'This invitation link is invalid or has expired. Ask your administrator to send a new one.');
    const { rows } = await pool.query(
      `select u.email, p.full_name, o.name as organization_name from users u
         join organizations o on o.id = u.organization_id left join employee_profiles p on p.user_id = u.id where u.id = $1`,
      [t.user_id],
    );
    res.json({ data: { email: rows[0].email, fullName: rows[0].full_name, organizationName: rows[0].organization_name } });
  }),
);

authRouter.post(
  '/invitations/accept',
  strictLimit,
  ah(async (req, res) => {
    const body = z.object({ token: tokenStr, password: passwordSchema }).parse(req.body);
    const passwordHash = await hashPassword(body.password);
    const accessToken = await withTransaction(async (c) => {
      const t = await findValidActionToken(c, body.token, 'INVITE', true);
      if (!t) throw new HttpError(410, 'LINK_INVALID', 'This invitation link is invalid or has expired. Ask your administrator to send a new one.');
      const { rows } = await c.query(
        `update users set password_hash = $2, status = 'ACTIVE', token_version = token_version + 1
          where id = $1 and status = 'INVITED' and deleted_at is null
          returning id, organization_id, role, token_version`,
        [t.user_id, passwordHash],
      );
      if (!rows[0]) throw new HttpError(410, 'LINK_INVALID', 'This account is already active or has been deactivated.');
      await c.query('update auth_action_tokens set used_at = now() where id = $1', [t.id]);
      await audit(c, { organizationId: rows[0].organization_id, actorId: rows[0].id, action: 'ACCOUNT_ACTIVATED', entityType: 'user', entityId: rows[0].id, ip: req.ip });
      return startSession(c, rows[0], req, res);
    });
    res.json({ data: { accessToken } });
  }),
);

// ---------- Password reset ----------
authRouter.post(
  '/password/forgot',
  strictLimit,
  ah(async (req, res) => {
    const body = z.object({ email }).parse(req.body);
    // Same response whether or not the account exists (no account enumeration).
    const { rows } = await pool.query(
      `select u.id, u.email, u.organization_id, p.full_name from users u left join employee_profiles p on p.user_id = u.id
        where u.email = $1 and u.status = 'ACTIVE' and u.deleted_at is null limit 1`,
      [body.email],
    );
    const u = rows[0];
    if (u) {
      const token = await issueActionToken(pool, u.id, 'PASSWORD_RESET');
      const url = `${env.APP_URL}/reset-password?token=${token}`;
      await sendMail({
        to: u.email,
        subject: 'Reset your OfficeFlow password',
        ...actionEmail({
          heading: 'Reset your password',
          intro: `Hi ${u.full_name ?? ''}, we received a request to reset your OfficeFlow password.`,
          cta: 'Choose a new password',
          url,
          footer: "This link expires in 1 hour and can be used once. If you didn't ask for this, you can ignore this email.",
        }),
      });
      await audit(pool, { organizationId: u.organization_id, actorId: null, action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: u.id, ip: req.ip });
    } else {
      await burnTime('x');
    }
    res.json({ data: { message: 'If an active account uses that email, a reset link has been sent.' } });
  }),
);

authRouter.post(
  '/password/reset',
  strictLimit,
  ah(async (req, res) => {
    const body = z.object({ token: tokenStr, password: passwordSchema }).parse(req.body);
    const passwordHash = await hashPassword(body.password);
    await withTransaction(async (c) => {
      const t = await findValidActionToken(c, body.token, 'PASSWORD_RESET', true);
      if (!t) throw new HttpError(410, 'LINK_INVALID', 'This reset link is invalid or has expired. Request a new one.');
      const { rows } = await c.query(
        `update users set password_hash = $2, token_version = token_version + 1
          where id = $1 and status = 'ACTIVE' and deleted_at is null returning organization_id`,
        [t.user_id, passwordHash],
      );
      if (!rows[0]) throw new HttpError(410, 'LINK_INVALID', 'This account is not active.');
      await c.query('update auth_action_tokens set used_at = now() where id = $1', [t.id]);
      await c.query('update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [t.user_id]);
      await audit(c, { organizationId: rows[0].organization_id, actorId: t.user_id, action: 'PASSWORD_RESET', entityType: 'user', entityId: t.user_id, ip: req.ip });
    });
    clearRefreshCookie(res);
    res.json({ data: { message: 'Password updated. Please sign in.' } });
  }),
);

authRouter.post(
  '/password/change',
  authenticate,
  strictLimit,
  ah(async (req, res) => {
    const me = req.user!;
    const body = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).parse(req.body);
    if (body.currentPassword === body.newPassword) throw badRequest('New password must be different from the current one');
    const { rows } = await pool.query('select password_hash from users where id = $1', [me.id]);
    if (!(await verifyPassword(rows[0].password_hash, body.currentPassword)))
      throw new HttpError(400, 'WRONG_PASSWORD', 'Current password is incorrect');
    const passwordHash = await hashPassword(body.newPassword);
    const accessToken = await withTransaction(async (c) => {
      // Sign out all other devices, keep this one signed in with a fresh session.
      const { rows: u } = await c.query(
        'update users set password_hash = $2, token_version = token_version + 1 where id = $1 returning id, organization_id, role, token_version',
        [me.id, passwordHash],
      );
      await c.query('update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [me.id]);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: me.id, ip: req.ip });
      return startSession(c, u[0], req, res);
    });
    res.json({ data: { accessToken } });
  }),
);
