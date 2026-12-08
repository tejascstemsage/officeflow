import type { Db } from '../../db/pool.js';
import { randomToken, sha256 } from '../../utils/crypto.js';

type Purpose = 'INVITE' | 'PASSWORD_RESET';
const TTL: Record<Purpose, string> = { INVITE: '48 hours', PASSWORD_RESET: '1 hour' };

/** Issues a single-use token (only its hash is stored) and voids any older unused one of the same purpose. */
export async function issueActionToken(db: Db, userId: string, purpose: Purpose): Promise<string> {
  const token = randomToken();
  await db.query('update auth_action_tokens set used_at = now() where user_id = $1 and purpose = $2 and used_at is null', [userId, purpose]);
  await db.query(
    `insert into auth_action_tokens(user_id, purpose, token_hash, expires_at) values ($1, $2, $3, now() + $4::interval)`,
    [userId, purpose, sha256(token), TTL[purpose]],
  );
  return token;
}

export interface ActionTokenRow {
  id: string;
  user_id: string;
}

/** Locks and returns a valid token row, or null if unknown / used / expired. */
export async function findValidActionToken(db: Db, token: string, purpose: Purpose, lock = false): Promise<ActionTokenRow | null> {
  const { rows } = await db.query<ActionTokenRow>(
    `select id, user_id from auth_action_tokens
      where token_hash = $1 and purpose = $2 and used_at is null and expires_at > now() ${lock ? 'for update' : ''}`,
    [sha256(token), purpose],
  );
  return rows[0] ?? null;
}
