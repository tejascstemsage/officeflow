/**
 * Aggregation helpers. The unit is ONE ACTIVE ASSIGNMENT (one task given to one person), so a task
 * shared by two people counts once for each and never twice for the same person (spec §15).
 * Everything is computed in SQL with FILTER aggregates — no task lists are loaded to count them.
 */
import type { Db } from '../../db/pool.js';

export const countCols = `
  count(*)::int as total,
  count(*) filter (where a.status = 'PENDING')::int as pending,
  count(*) filter (where a.status = 'IN_PROGRESS')::int as in_progress,
  count(*) filter (where a.status = 'BLOCKED')::int as blocked,
  count(*) filter (where a.status = 'COMPLETED')::int as completed,
  count(*) filter (where a.status <> 'COMPLETED' and t.deadline_at < now())::int as overdue,
  count(*) filter (where a.status = 'COMPLETED' and a.completed_at <= t.deadline_at)::int as completed_on_time,
  count(*) filter (where a.status = 'COMPLETED' and a.completed_at > t.deadline_at)::int as completed_late`;

export const baseFrom = `
  from task_assignments a
  join tasks t on t.id = a.task_id and t.deleted_at is null
  join users au on au.id = a.assignee_id`;

export interface Counts {
  total: number; pending: number; in_progress: number; blocked: number; completed: number; overdue: number;
  completed_on_time: number; completed_late: number; completion_rate: number | null; on_time_rate: number | null;
}

/** Completion rate = completed ÷ all assignments in scope. On-time rate = on-time ÷ completed. */
export const withRates = (c: Omit<Counts, 'completion_rate' | 'on_time_rate'>): Counts => ({
  ...c,
  completion_rate: c.total ? Math.round((c.completed / c.total) * 1000) / 10 : null,
  on_time_rate: c.completed ? Math.round((c.completed_on_time / c.completed) * 1000) / 10 : null,
});

export interface Scope { where: string[]; params: unknown[] }
export const scope = (orgId: string): Scope => ({ where: ['a.is_active', 't.organization_id = $1'], params: [orgId] });
export function add(s: Scope, sql: string, ...vals: unknown[]) {
  let out = sql;
  for (const v of vals) { s.params.push(v); out = out.replace('?', `$${s.params.length}`); }
  s.where.push(out);
  return s;
}
export const clone = (s: Scope): Scope => ({ where: [...s.where], params: [...s.params] });

export async function counts(db: Db, s: Scope): Promise<Counts> {
  const { rows } = await db.query(`select ${countCols} ${baseFrom} where ${s.where.join(' and ')}`, s.params);
  return withRates(rows[0]);
}

export async function priorityBreakdown(db: Db, s: Scope) {
  const { rows } = await db.query(
    `select p.priority, count(a.id)::int as count
       from unnest(array['URGENT','HIGH','MEDIUM','LOW']::task_priority[]) with ordinality p(priority, ord)
       left join (select a.id, t.priority ${baseFrom} where ${s.where.join(' and ')}) a on a.priority = p.priority
      group by p.priority, p.ord order by p.ord`,
    s.params,
  );
  return rows as { priority: string; count: number }[];
}

/**
 * Month-by-month trend. assigned = assigned that month; completed = completed that month;
 * overdue = deadline fell in that month (and has passed) and it wasn't completed by the deadline;
 * blocked = times a task was blocked that month (from the activity history).
 */
export async function monthlyTrend(db: Db, s: Scope, months: number, endMonth = new Date()) {
  const w = s.where.join(' and ');
  const { rows } = await db.query(
    `with m as (
       select generate_series(date_trunc('month', $${s.params.length + 1}::timestamptz) - make_interval(months => $${s.params.length + 2} - 1),
                              date_trunc('month', $${s.params.length + 1}::timestamptz), interval '1 month') as month),
     x as (select a.id, a.assigned_at, a.completed_at, t.deadline_at ${baseFrom} where ${w})
     select to_char(m.month, 'YYYY-MM') as month,
       (select count(*) from x where x.assigned_at >= m.month and x.assigned_at < m.month + interval '1 month')::int as assigned,
       (select count(*) from x where x.completed_at >= m.month and x.completed_at < m.month + interval '1 month')::int as completed,
       (select count(*) from x where x.deadline_at >= m.month and x.deadline_at < m.month + interval '1 month' and x.deadline_at < now()
                                and (x.completed_at is null or x.completed_at > x.deadline_at))::int as overdue,
       (select count(*) from task_activity_logs l join x on x.id = l.assignment_id
         where l.event = 'BLOCKED' and l.created_at >= m.month and l.created_at < m.month + interval '1 month')::int as blocked
     from m order by m.month`,
    [...s.params, endMonth, months],
  );
  return rows as { month: string; assigned: number; completed: number; overdue: number; blocked: number }[];
}

/** Per-person counts for a set of people (own assignments). */
export async function perPerson(db: Db, s: Scope, userIds: string[]) {
  if (!userIds.length) return {} as Record<string, Counts>;
  const q = clone(s);
  add(q, 'a.assignee_id = any(?::uuid[])', userIds);
  const { rows } = await db.query(`select a.assignee_id, ${countCols} ${baseFrom} where ${q.where.join(' and ')} group by a.assignee_id`, q.params);
  const out: Record<string, Counts> = {};
  for (const id of userIds) out[id] = withRates({ total: 0, pending: 0, in_progress: 0, blocked: 0, completed: 0, overdue: 0, completed_on_time: 0, completed_late: 0 });
  for (const r of rows) { const { assignee_id, ...c } = r; out[assignee_id] = withRates(c); }
  return out;
}

/** Per-manager counts of their team's (direct sub-users') assignments. */
export async function perTeam(db: Db, s: Scope, managerIds: string[]) {
  if (!managerIds.length) return {} as Record<string, Counts>;
  const q = clone(s);
  add(q, 'au.manager_id = any(?::uuid[])', managerIds);
  const { rows } = await db.query(`select au.manager_id, ${countCols} ${baseFrom} where ${q.where.join(' and ')} group by au.manager_id`, q.params);
  const out: Record<string, Counts> = {};
  for (const id of managerIds) out[id] = withRates({ total: 0, pending: 0, in_progress: 0, blocked: 0, completed: 0, overdue: 0, completed_on_time: 0, completed_late: 0 });
  for (const r of rows) { const { manager_id, ...c } = r; out[manager_id] = withRates(c); }
  return out;
}
