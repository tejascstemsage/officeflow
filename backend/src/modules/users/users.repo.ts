import type { Db } from '../../db/pool.js';

/** Columns returned for a person everywhere in the API (never credentials). */
export const userColumns = `
  u.id, u.email, u.role, u.status, u.manager_id, u.last_login_at, u.created_at,
  p.employee_code, p.full_name, p.designation, p.whatsapp_number, p.whatsapp_opt_in,
  p.phone, p.address, p.emergency_contact, p.employment_type, p.joining_date, p.notes,
  p.avatar_path is not null as has_avatar,
  mp.full_name as manager_name,
  (select count(*) from users s where s.manager_id = u.id and s.deleted_at is null) as team_size`;

export const userJoins = `
  from users u
  join employee_profiles p on p.user_id = u.id
  left join employee_profiles mp on mp.user_id = u.manager_id`;

export async function getUserRow(db: Db, orgId: string, id: string) {
  const { rows } = await db.query(`select ${userColumns} ${userJoins} where u.id = $1 and u.organization_id = $2 and u.deleted_at is null`, [id, orgId]);
  return rows[0] ?? null;
}

/** Friendly messages for the profile unique constraints. */
export function uniqueViolationMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object' || (err as { code?: string }).code !== '23505') return null;
  const c = (err as { constraint?: string }).constraint ?? '';
  if (c.includes('code')) return 'That employee ID is already in use';
  if (c.includes('email')) return 'That email is already in use';
  return 'A person with these details already exists';
}
