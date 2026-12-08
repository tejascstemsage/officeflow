import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import type { Db } from '../../db/pool.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { signAccessToken } from './jwt.js';

export const REFRESH_COOKIE = 'of_rt';
const cookiePath = '/api/v1/auth';

export interface SessionUser {
  id: string;
  organization_id: string;
  role: string;
  token_version: number;
}

/** Creates a refresh token (new or continuing rotation family) and returns a fresh access token. */
export async function startSession(db: Db, u: SessionUser, req: Request, res: Response, familyId: string = randomUUID()) {
  const refresh = randomToken(48);
  await db.query(
    `insert into refresh_tokens(user_id, token_hash, family_id, expires_at, user_agent, ip)
     values ($1, $2, $3, now() + make_interval(days => $4), $5, $6)`,
    [u.id, sha256(refresh), familyId, env.REFRESH_TOKEN_TTL_DAYS, req.get('user-agent')?.slice(0, 300) ?? null, req.ip ?? null],
  );
  const prod = env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE, refresh, {
    httpOnly: true,
    secure: prod,
    // Frontend (Vercel) and API (Render) are different sites in production, so the cookie must be SameSite=None.
    sameSite: prod ? 'none' : 'lax',
    path: cookiePath,
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  });
  return signAccessToken({ sub: u.id, org: u.organization_id, role: u.role, tv: u.token_version });
}

export function clearRefreshCookie(res: Response) {
  const prod = env.NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: prod, sameSite: prod ? 'none' : 'lax', path: cookiePath });
}
