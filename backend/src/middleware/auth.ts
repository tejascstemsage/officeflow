import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { pool } from '../db/pool.js';
import { verifyAccessToken } from '../modules/auth/jwt.js';
import { forbidden, HttpError, unauthorized } from '../utils/http.js';

export type Role = 'SUPER_ADMIN' | 'EMPLOYEE' | 'SUB_USER';
export interface AuthUser {
  id: string;
  organizationId: string;
  role: Role;
  managerId: string | null;
  email: string;
}

/**
 * Verifies the access token AND re-reads the user row on every request, so deactivation,
 * role changes and "log out everywhere" take effect immediately rather than at token expiry.
 */
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    const claims = await verifyAccessToken(token);
    if (!claims) throw new HttpError(401, 'TOKEN_EXPIRED', 'Session expired');
    const { rows } = await pool.query(
      `select id, organization_id, role, manager_id, email, status, token_version
         from users where id = $1 and deleted_at is null`,
      [claims.sub],
    );
    const u = rows[0];
    if (!u || u.status !== 'ACTIVE' || u.token_version !== claims.tv) throw unauthorized('Session is no longer valid');
    req.user = { id: u.id, organizationId: u.organization_id, role: u.role, managerId: u.manager_id, email: u.email };
    next();
  } catch (err) {
    next(err);
  }
};

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };

/** Mount on inspection routers: the backend itself refuses any write, regardless of UI. */
export const readOnly = (req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.status(405).json({ error: { code: 'READ_ONLY', message: 'Inspection mode is read-only' } });
};
