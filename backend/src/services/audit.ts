import type { Db } from '../db/pool.js';

export interface AuditEntry {
  organizationId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  previous?: unknown;
  next?: unknown;
  ip?: string | null;
}

export async function audit(db: Db, e: AuditEntry) {
  await db.query(
    `insert into audit_logs(organization_id, actor_id, action, entity_type, entity_id, previous_value, new_value, ip)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.organizationId, e.actorId, e.action, e.entityType, e.entityId ?? null,
     e.previous === undefined ? null : JSON.stringify(e.previous),
     e.next === undefined ? null : JSON.stringify(e.next), e.ip ?? null],
  );
}
