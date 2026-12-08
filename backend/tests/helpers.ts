/** Integration-test helpers. Requires TEST_DATABASE_URL pointing at a throwaway, migrated database. */
import { hashPassword } from '../src/modules/auth/password.js';
import type pg from 'pg';

export const PASSWORD = 'CorrectHorse42';

export async function resetDb(pool: pg.Pool) {
  // TRUNCATE doesn't fire row triggers, so the append-only audit table can be cleared in tests.
  await pool.query(`truncate organizations, users, refresh_tokens, auth_action_tokens cascade`);
}

export async function seed(pool: pg.Pool) {
  const hash = await hashPassword(PASSWORD);
  const org = (await pool.query(`insert into organizations(name) values ('Test Org') returning id`)).rows[0].id as string;
  const mk = async (email: string, role: string, managerId: string | null, status = 'ACTIVE', withPassword = true) => {
    const id = (
      await pool.query(
        `insert into users(organization_id, role, manager_id, email, status, password_hash) values ($1,$2,$3,$4,$5,$6) returning id`,
        [org, role, managerId, email, status, withPassword ? hash : null],
      )
    ).rows[0].id as string;
    await pool.query(
      `insert into employee_profiles(user_id, organization_id, employee_code, full_name, designation, joining_date)
       values ($1,$2,$3,$4,'Tester',current_date)`,
      [id, org, email.split('@')[0], email.split('@')[0]],
    );
    return id;
  };
  const admin = await mk('admin@test.dev', 'SUPER_ADMIN', null);
  const empA = await mk('a@test.dev', 'EMPLOYEE', admin);
  const empB = await mk('b@test.dev', 'EMPLOYEE', admin);
  const subA1 = await mk('a1@test.dev', 'SUB_USER', empA);
  const subB1 = await mk('b1@test.dev', 'SUB_USER', empB);
  const gone = await mk('gone@test.dev', 'EMPLOYEE', admin, 'DEACTIVATED');
  const invited = await mk('new@test.dev', 'SUB_USER', empA, 'INVITED', false);
  return { org, admin, empA, empB, subA1, subB1, gone, invited };
}
