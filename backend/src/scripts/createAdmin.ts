/**
 * One-time bootstrap: creates the organization (if missing) and the first Super Admin
 * as INVITED, then prints a single-use activation link. No password is ever printed or stored in code.
 */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool, withTransaction } from '../db/pool.js';

const input = z
  .object({
    BOOTSTRAP_ORG_NAME: z.string().min(2),
    BOOTSTRAP_ADMIN_EMAIL: z.string().email(),
    BOOTSTRAP_ADMIN_NAME: z.string().min(2),
  })
  .parse(process.env);

const token = randomBytes(32).toString('base64url');
const tokenHash = createHash('sha256').update(token).digest('hex');

try {
await withTransaction(async (c) => {
  const existing = await c.query("select 1 from users where role = 'SUPER_ADMIN' and deleted_at is null limit 1");
  if (existing.rowCount) throw new Error('A Super Admin already exists. Use the password-reset flow instead.');

  const org =
    (await c.query<{ id: string }>('select id from organizations where name = $1', [input.BOOTSTRAP_ORG_NAME])).rows[0] ??
    (await c.query<{ id: string }>('insert into organizations(name) values ($1) returning id', [input.BOOTSTRAP_ORG_NAME])).rows[0]!;
  await c.query('insert into organization_settings(organization_id) values ($1) on conflict do nothing', [org.id]);

  const user = (
    await c.query<{ id: string }>(
      "insert into users(organization_id, role, email, status) values ($1, 'SUPER_ADMIN', $2, 'INVITED') returning id",
      [org.id, input.BOOTSTRAP_ADMIN_EMAIL],
    )
  ).rows[0]!;
  await c.query(
    `insert into employee_profiles(user_id, organization_id, employee_code, full_name, designation, joining_date)
     values ($1, $2, 'ADMIN-001', $3, 'Administrator', current_date)`,
    [user.id, org.id, input.BOOTSTRAP_ADMIN_NAME],
  );
  await c.query('insert into notification_preferences(user_id) values ($1)', [user.id]);
  await c.query(
    "insert into auth_action_tokens(user_id, purpose, token_hash, expires_at) values ($1, 'INVITE', $2, now() + interval '48 hours')",
    [user.id, tokenHash],
  );
  await c.query(
    "insert into audit_logs(organization_id, actor_id, action, entity_type, entity_id) values ($1, null, 'BOOTSTRAP_ADMIN', 'user', $2)",
    [org.id, user.id],
  );
});

} catch (err) {
  console.error((err as Error).message);
  await pool.end();
  process.exit(1);
}
console.log(`Super Admin created. Activation link (valid 48 h, single use):\n${env.APP_URL}/activate?token=${token}`);
await pool.end();
