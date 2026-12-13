import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, withTransaction, type Db } from '../../db/pool.js';
import { authenticate, requireRole, type AuthUser } from '../../middleware/auth.js';
import { allowedNewUser, canManageUser, canViewUser, loadTargetUser } from '../../policy/access.js';
import { audit } from '../../services/audit.js';
import { putObject, removeObjects, signedUrl, sniffImage } from '../../services/storage.js';
import { ah } from '../../utils/async.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../utils/http.js';
import { sendInvite, sendResetLink } from './invites.js';
import { getUserRow, uniqueViolationMessage, userColumns, userJoins } from './users.repo.js';
import { convertSchema, createUserSchema, listQuerySchema, updateUserSchema } from './users.schemas.js';

export const usersRouter = Router();
usersRouter.use(authenticate);

const uuid = z.string().uuid();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

const actorName = async (db: Db, me: AuthUser) =>
  ((await db.query('select full_name from employee_profiles where user_id = $1', [me.id])).rows[0]?.full_name as string) ?? 'Your administrator';

/** Load a person the caller may manage, or 404 (never reveal people outside scope). */
async function manageable(db: Db, me: AuthUser, id: string) {
  const t = await loadTargetUser(db, me, uuid.parse(id));
  if (!t || !canViewUser(me, t)) throw notFound('Person not found');
  if (!canManageUser(me, t)) throw forbidden();
  return t;
}

async function assertEmployeeManager(db: Db, orgId: string, id: string) {
  const { rows } = await db.query(
    `select status from users where id = $1 and organization_id = $2 and role = 'EMPLOYEE' and deleted_at is null`,
    [id, orgId],
  );
  if (!rows[0]) throw badRequest('Choose a valid reporting employee');
  if (rows[0].status === 'DEACTIVATED') throw badRequest('That employee is deactivated; choose an active one');
}

async function revokeSessions(db: Db, userId: string) {
  await db.query('update users set token_version = token_version + 1 where id = $1', [userId]);
  await db.query('update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null', [userId]);
}

const translateUnique = (err: unknown): never => {
  const msg = uniqueViolationMessage(err);
  throw msg ? conflict(msg) : err;
};

// ---------- List (admin: everyone · employee: own sub-users · sub-user: forbidden) ----------
usersRouter.get(
  '/',
  requireRole('SUPER_ADMIN', 'EMPLOYEE'),
  ah(async (req, res) => {
    const me = req.user!;
    const q = listQuerySchema.parse(req.query);
    const where = ['u.organization_id = $1', 'u.deleted_at is null', "u.role <> 'SUPER_ADMIN'"];
    const params: unknown[] = [me.organizationId];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };

    if (me.role === 'EMPLOYEE') add('u.manager_id = ?', me.id); // hard scope, ignores client filters
    else if (q.managerId) add('u.manager_id = ?', q.managerId);
    if (q.role) add('u.role = ?', q.role);
    if (q.status) add('u.status = ?', q.status);
    if (q.search) {
      params.push(`%${q.search.replace(/[\\%_]/g, '\\$&')}%`);
      const i = `$${params.length}`;
      where.push(`(p.full_name ilike ${i} or p.employee_code ilike ${i} or p.designation ilike ${i} or u.email ilike ${i})`);
    }
    const order = { name: 'p.full_name asc', joined: 'p.joining_date desc', code: 'p.employee_code asc', created: 'u.created_at desc' }[q.sort];
    const whereSql = where.join(' and ');
    const [{ rows }, { rows: count }] = await Promise.all([
      pool.query(`select ${userColumns} ${userJoins} where ${whereSql} order by ${order}, u.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`, params),
      pool.query(`select count(*) as total ${userJoins} where ${whereSql}`, params),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: count[0].total } });
  }),
);

/** Employees available as reporting managers (admin's add/move forms). */
usersRouter.get(
  '/options/managers',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const { rows } = await pool.query(
      `select u.id, p.full_name, p.employee_code, p.designation, u.status from users u join employee_profiles p on p.user_id = u.id
        where u.organization_id = $1 and u.role = 'EMPLOYEE' and u.deleted_at is null and u.status <> 'DEACTIVATED' order by p.full_name`,
      [req.user!.organizationId],
    );
    res.json({ data: rows });
  }),
);

// ---------- Create ----------
usersRouter.post(
  '/',
  requireRole('SUPER_ADMIN', 'EMPLOYEE'),
  ah(async (req, res) => {
    const me = req.user!;
    const input = createUserSchema.parse(req.body);
    // Employees can only ever create sub-users under themselves; admins create employees under themselves.
    const managerId = me.role === 'EMPLOYEE' || input.role === 'EMPLOYEE' ? me.id : input.managerId;
    if (!managerId) throw badRequest('Choose the employee this team member reports to');
    if (!allowedNewUser(me, input.role, managerId)) throw forbidden('You can only add members to your own team');

    const created = await withTransaction(async (c) => {
      if (input.role === 'SUB_USER' && me.role === 'SUPER_ADMIN') await assertEmployeeManager(c, me.organizationId, managerId);
      const user = (
        await c
          .query(
            `insert into users(organization_id, role, manager_id, email, status) values ($1,$2,$3,$4,'INVITED') returning id`,
            [me.organizationId, input.role, managerId, input.email],
          )
          .catch(translateUnique)
      ).rows[0] as { id: string };
      await c
        .query(
          `insert into employee_profiles(user_id, organization_id, employee_code, full_name, designation,
             whatsapp_number, whatsapp_opt_in, phone, address, emergency_contact, employment_type, joining_date, notes)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [user.id, me.organizationId, input.employeeCode, input.fullName, input.designation,
           input.whatsappNumber, input.whatsappOptIn, input.phone, input.address, input.emergencyContact, input.employmentType,
           input.joiningDate, input.notes],
        )
        .catch(translateUnique);
      await c.query('insert into notification_preferences(user_id, whatsapp) values ($1, $2)', [user.id, input.whatsappOptIn]);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'USER_CREATED', entityType: 'user', entityId: user.id, next: { ...input, managerId }, ip: req.ip });
      const org = (await c.query('select name from organizations where id = $1', [me.organizationId])).rows[0].name as string;
      const invite = await sendInvite(c, { id: user.id, email: input.email, fullName: input.fullName, orgName: org, invitedBy: await actorName(c, me) });
      return { id: user.id, invite };
    });
    res.status(201).json({ data: { user: await getUserRow(pool, me.organizationId, created.id), ...created.invite } });
  }),
);

// ---------- Read ----------
usersRouter.get(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const t = await loadTargetUser(pool, me, uuid.parse(req.params.id));
    if (!t || !canViewUser(me, t)) throw notFound('Person not found');
    const [user, team] = await Promise.all([
      getUserRow(pool, me.organizationId, t.id),
      t.role === 'EMPLOYEE' && (me.role === 'SUPER_ADMIN' || me.id === t.id)
        ? pool.query(`select ${userColumns} ${userJoins} where u.manager_id = $1 and u.deleted_at is null order by p.full_name`, [t.id]).then((r) => r.rows)
        : undefined,
    ]);
    res.json({ data: { ...user, can_manage: canManageUser(me, t), team } });
  }),
);

// ---------- Update ----------
usersRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const input = updateUserSchema.parse(req.body);
    const updated = await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const before = await getUserRow(c, me.organizationId, t.id);

      if (input.managerId && input.managerId !== t.manager_id) {
        // Moving a team member between employees is an admin decision.
        if (me.role !== 'SUPER_ADMIN' || t.role !== 'SUB_USER') throw forbidden('Only an administrator can move team members between employees');
        await assertEmployeeManager(c, me.organizationId, input.managerId);
        await c.query('update users set manager_id = $2 where id = $1', [t.id, input.managerId]);
      }
      if (input.email && input.email !== before.email) {
        await c.query('update users set email = $2 where id = $1', [t.id, input.email]).catch(translateUnique);
        await revokeSessions(c, t.id); // credentials changed → sign out everywhere
      }
      const map: Record<string, string> = {
        fullName: 'full_name', employeeCode: 'employee_code', designation: 'designation',
        whatsappNumber: 'whatsapp_number', whatsappOptIn: 'whatsapp_opt_in', joiningDate: 'joining_date',
        employmentType: 'employment_type', phone: 'phone', address: 'address', emergencyContact: 'emergency_contact', notes: 'notes',
      };
      const sets: string[] = [];
      const vals: unknown[] = [t.id];
      for (const [k, col] of Object.entries(map)) {
        if (k in input) { vals.push((input as Record<string, unknown>)[k]); sets.push(`${col} = $${vals.length}`); }
      }
      if (sets.length) await c.query(`update employee_profiles set ${sets.join(', ')} where user_id = $1`, vals).catch(translateUnique);
      if ('whatsappOptIn' in input) await c.query('update notification_preferences set whatsapp = $2 where user_id = $1', [t.id, input.whatsappOptIn]);
      const after = await getUserRow(c, me.organizationId, t.id);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'USER_UPDATED', entityType: 'user', entityId: t.id, previous: before, next: after, ip: req.ip });
      return after;
    });
    res.json({ data: updated });
  }),
);

// ---------- Status ----------
/**
 * Convert an intern or consultant to an employee (admin only).
 * Changes the employment type (Full-time by default) and optionally the designation. With
 * makeEmployee, a team member also becomes an Employee: they leave their leader's team, report to
 * the administrator, and can lead a team and assign tasks. Their tasks and history stay as they are.
 */
usersRouter.post(
  '/:id/convert',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const input = convertSchema.parse(req.body ?? {});
    await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const before = await getUserRow(c, me.organizationId, t.id);
      if (!['INTERN', 'CONSULTANT'].includes(before.employment_type)) {
        throw badRequest('Only interns and consultants can be converted. Use Edit details to change anything else.');
      }
      const promote = input.makeEmployee && before.role === 'SUB_USER';
      await c.query(
        `update employee_profiles set employment_type = $2, designation = coalesce($3, designation) where user_id = $1`,
        [t.id, input.employmentType, input.designation ?? null],
      );
      if (promote) {
        await c.query(`update users set role = 'EMPLOYEE', manager_id = $2 where id = $1`, [t.id, me.id]); // employees report to the admin
        await revokeSessions(c, t.id); // their next sign-in gets the new menu and permissions
      }
      await audit(c, {
        organizationId: me.organizationId, actorId: me.id, action: 'USER_CONVERTED', entityType: 'user', entityId: t.id,
        previous: { employment_type: before.employment_type, role: before.role, designation: before.designation, manager_id: before.manager_id },
        next: { employment_type: input.employmentType, role: promote ? 'EMPLOYEE' : before.role, designation: input.designation ?? before.designation, manager_id: promote ? me.id : before.manager_id },
        ip: req.ip,
      });
    });
    res.json({ data: await getUserRow(pool, me.organizationId, req.params.id!) });
  }),
);

usersRouter.post(
  '/:id/deactivate',
  ah(async (req, res) => {
    const me = req.user!;
    await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const { rows } = await c.query(`select count(*) as n from users where manager_id = $1 and deleted_at is null and status <> 'DEACTIVATED'`, [t.id]);
      if (rows[0].n > 0) throw conflict(`This employee still manages ${rows[0].n} active team member(s). Move or deactivate them first.`);
      await c.query(`update users set status = 'DEACTIVATED' where id = $1`, [t.id]);
      await revokeSessions(c, t.id);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'USER_DEACTIVATED', entityType: 'user', entityId: t.id, ip: req.ip });
    });
    res.json({ data: await getUserRow(pool, me.organizationId, req.params.id!) });
  }),
);

usersRouter.post(
  '/:id/activate',
  ah(async (req, res) => {
    const me = req.user!;
    await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      if (t.manager_id && t.role === 'SUB_USER') {
        const { rows } = await c.query('select status from users where id = $1', [t.manager_id]);
        if (rows[0]?.status === 'DEACTIVATED') throw conflict("Their reporting employee is deactivated. Move them to an active employee first.");
      }
      // Never-activated accounts go back to INVITED so they still have to set a password.
      await c.query(`update users set status = case when password_hash is null then 'INVITED'::account_status else 'ACTIVE'::account_status end where id = $1`, [t.id]);
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'USER_REACTIVATED', entityType: 'user', entityId: t.id, ip: req.ip });
    });
    res.json({ data: await getUserRow(pool, me.organizationId, req.params.id!) });
  }),
);

usersRouter.post(
  '/:id/resend-invite',
  ah(async (req, res) => {
    const me = req.user!;
    const out = await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const u = await getUserRow(c, me.organizationId, t.id);
      if (u.status !== 'INVITED') throw conflict('This person has already activated their account');
      const org = (await c.query('select name from organizations where id = $1', [me.organizationId])).rows[0].name;
      const r = await sendInvite(c, { id: t.id, email: u.email, fullName: u.full_name, orgName: org, invitedBy: await actorName(c, me) });
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'INVITE_RESENT', entityType: 'user', entityId: t.id, ip: req.ip });
      return r;
    });
    res.json({ data: out });
  }),
);

/** Secure credential reset by a manager/admin: sends the person a reset link; nobody else learns a password. */
usersRouter.post(
  '/:id/send-password-reset',
  ah(async (req, res) => {
    const me = req.user!;
    const out = await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const u = await getUserRow(c, me.organizationId, t.id);
      if (u.status !== 'ACTIVE') throw conflict(u.status === 'INVITED' ? 'This person has not activated yet — resend the invitation instead' : 'Reactivate this account first');
      const r = await sendResetLink(c, { id: t.id, email: u.email, fullName: u.full_name, requestedBy: await actorName(c, me) });
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'PASSWORD_RESET_SENT', entityType: 'user', entityId: t.id, ip: req.ip });
      return r;
    });
    res.json({ data: out });
  }),
);

/**
 * Permanent delete (admin): removes the person and their data from the database — profile, sign-in,
 * notifications, the tasks they created and their own assignments — plus their files in storage.
 * The audit trail records who deleted whom. Leaders must have their team moved or deleted first.
 */
usersRouter.delete(
  '/:id',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const paths = await withTransaction(async (c) => {
      const t = await manageable(c, me, req.params.id!);
      const { rows } = await c.query('select count(*)::int as n from users where manager_id = $1', [t.id]);
      if (rows[0].n > 0) throw conflict(`Move or delete their ${rows[0].n} team member(s) first`);
      const before = await getUserRow(c, me.organizationId, t.id);
      await audit(c, {
        organizationId: me.organizationId, actorId: me.id, action: 'USER_DELETED', entityType: 'user', entityId: t.id,
        previous: { full_name: before.full_name, employee_code: before.employee_code, role: before.role },
        ip: req.ip,
      });
      const { rows: r } = await c.query<{ paths: string[] }>('select purge_user($1) as paths', [t.id]);
      return r[0]!.paths;
    });
    await removeObjects(paths); // after commit: files go only once the data is really gone
    res.status(204).end();
  }),
);

// ---------- Avatar ----------
usersRouter.post(
  '/:id/avatar',
  upload.single('file'),
  ah(async (req, res) => {
    const me = req.user!;
    const id = uuid.parse(req.params.id);
    const t = await loadTargetUser(pool, me, id);
    if (!t || !canViewUser(me, t)) throw notFound('Person not found');
    if (t.id !== me.id && !canManageUser(me, t)) throw forbidden();
    if (!req.file) throw badRequest('Choose an image file');
    const type = sniffImage(req.file.buffer);
    if (!type) throw badRequest('Profile pictures must be PNG, JPEG or WebP images');
    const path = `avatars/${me.organizationId}/${t.id}-${randomBytes(6).toString('hex')}.${type.split('/')[1]}`;
    await putObject(path, req.file.buffer, type);
    const { rows } = await pool.query(
      `update employee_profiles p set avatar_path = $2 from employee_profiles old
        where p.user_id = $1 and old.user_id = p.user_id returning old.avatar_path as previous`,
      [t.id, path],
    );
    if (rows[0]?.previous) await removeObjects([rows[0].previous]);
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'AVATAR_UPDATED', entityType: 'user', entityId: t.id, ip: req.ip });
    res.json({ data: { url: await signedUrl(path, 3600) } });
  }),
);

usersRouter.get(
  '/:id/avatar',
  ah(async (req, res) => {
    const me = req.user!;
    const t = await loadTargetUser(pool, me, uuid.parse(req.params.id));
    if (!t || !canViewUser(me, t)) throw notFound('Person not found');
    const { rows } = await pool.query('select avatar_path from employee_profiles where user_id = $1', [t.id]);
    if (!rows[0]?.avatar_path) throw notFound('No profile picture');
    res.json({ data: { url: await signedUrl(rows[0].avatar_path, 3600) } });
  }),
);

// Multer errors (file too large) → friendly 400.
usersRouter.use(((err, _req, _res, next) => {
  if (err instanceof multer.MulterError) return next(new HttpError(400, 'UPLOAD_ERROR', err.code === 'LIMIT_FILE_SIZE' ? 'Image must be 2 MB or smaller' : err.message));
  next(err);
}) as import('express').ErrorRequestHandler);
