/** Issues a fresh invitation link for a not-yet-activated account (voids older links). Usage: npm run reissue-invite -- someone@example.com */
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { issueActionToken } from '../modules/auth/actionTokens.js';

const emailArg = z.string().email().parse(process.argv[2]);
const { rows } = await pool.query("select id from users where email = $1 and status = 'INVITED' and deleted_at is null", [emailArg]);
if (!rows[0]) {
  console.error('No pending (not yet activated) account with that email.');
} else {
  const token = await issueActionToken(pool, rows[0].id, 'INVITE');
  console.log(`New activation link (valid 48 h, single use; older links no longer work):\n${env.APP_URL}/activate?token=${token}`);
}
await pool.end();
