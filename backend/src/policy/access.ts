/**
 * Hierarchical authorization rules. Every route that takes an ID from the client
 * must pass through one of these before reading or writing, so a guessed UUID
 * from another team returns 404 (IDOR protection).
 */
import type { Db } from '../db/pool.js';
import type { AuthUser } from '../middleware/auth.js';

export interface TargetUser {
  id: string;
  organization_id: string;
  role: AuthUser['role'];
  manager_id: string | null;
}

export async function loadTargetUser(db: Db, actor: AuthUser, id: string): Promise<TargetUser | null> {
  const { rows } = await db.query<TargetUser>(
    'select id, organization_id, role, manager_id from users where id = $1 and organization_id = $2 and deleted_at is null',
    [id, actor.organizationId],
  );
  return rows[0] ?? null;
}

/** Who may see a person's profile. */
export function canViewUser(actor: AuthUser, t: TargetUser): boolean {
  if (t.organization_id !== actor.organizationId) return false;
  if (actor.role === 'SUPER_ADMIN') return true;
  if (t.id === actor.id) return true;
  if (actor.role === 'EMPLOYEE') return t.manager_id === actor.id; // own sub-users only
  return false;
}

/** Who may edit / deactivate a person (never themselves through this path, never an admin). */
export function canManageUser(actor: AuthUser, t: TargetUser): boolean {
  if (t.organization_id !== actor.organizationId || t.id === actor.id || t.role === 'SUPER_ADMIN') return false;
  if (actor.role === 'SUPER_ADMIN') return true;
  if (actor.role === 'EMPLOYEE') return t.role === 'SUB_USER' && t.manager_id === actor.id;
  return false;
}

/** Which roles an actor may create, and under which manager. */
export function allowedNewUser(actor: AuthUser, role: AuthUser['role'], managerId: string | null): boolean {
  if (role === 'SUPER_ADMIN') return false; // only the bootstrap script creates admins
  if (actor.role === 'SUPER_ADMIN') return role === 'EMPLOYEE' ? managerId === actor.id : managerId !== null;
  if (actor.role === 'EMPLOYEE') return role === 'SUB_USER' && managerId === actor.id;
  return false;
}
