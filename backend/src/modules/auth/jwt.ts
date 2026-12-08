import { SignJWT, jwtVerify } from 'jose';
import { env } from '../../config/env.js';

const key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const ISSUER = 'officeflow';

export interface AccessClaims {
  sub: string;
  org: string;
  role: string;
  tv: number; // token_version — bumped to revoke all sessions
}

export const signAccessToken = (c: AccessClaims) =>
  new SignJWT({ org: c.org, role: c.role, tv: c.tv })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.sub)
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_MIN}m`)
    .sign(key);

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key, { issuer: ISSUER, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || typeof payload.tv !== 'number') return null;
    return { sub: payload.sub, org: String(payload.org), role: String(payload.role), tv: payload.tv };
  } catch {
    return null;
  }
}
