/**
 * Monthly performance (spec §15) — computed from immutable history, so past months never change
 * when someone is deactivated, a task is reassigned later, or statuses move on.
 *
 * Unit: one assignment (one task given to one person). For month M (organization time zone):
 *   workload      = assigned before M ends AND not completed before M starts     (the denominator)
 *   assigned      = workload assigned during M
 *   carried       = workload assigned before M (carried forward)
 *   completed     = completed during M            → on time if completed_at <= deadline, else late
 *   at month end (or now, for the current month), for workload not yet completed:
 *     blocked     = last BLOCKED/UNBLOCKED event before the cut-off was BLOCKED
 *     in progress = started before the cut-off and not blocked
 *     pending     = not started and not blocked
 *     overdue     = deadline before the cut-off (overlaps the three above)
 *   completion %  = completed ÷ workload;  on-time % = on time ÷ completed
 *   avg completion time = mean(completed_at − assigned_at) over completions in M
 */
import type { Db } from '../../db/pool.js';

export interface MonthMetrics {
  workload: number; assigned: number; carried: number; completed: number; on_time: number; late: number;
  open: number; pending: number; in_progress: number; blocked: number; overdue: number;
  avg_completion_hours: number | null; completion_rate: number | null; on_time_rate: number | null;
}
export interface PersonMonth extends MonthMetrics {
  id: string; full_name: string; employee_code: string; designation: string; role: 'EMPLOYEE' | 'SUB_USER';
  manager_id: string | null; manager_name: string | null; status: string; deleted: boolean;
}

const zero = (): Omit<MonthMetrics, 'completion_rate' | 'on_time_rate' | 'avg_completion_hours'> & { hours_sum: number } => ({
  workload: 0, assigned: 0, carried: 0, completed: 0, on_time: 0, late: 0, open: 0, pending: 0, in_progress: 0, blocked: 0, overdue: 0, hours_sum: 0,
});
const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
export function finish(m: ReturnType<typeof zero>): MonthMetrics {
  const { hours_sum, ...rest } = m;
  return { ...rest, avg_completion_hours: m.completed ? Math.round((hours_sum / m.completed) * 10) / 10 : null, completion_rate: rate(m.completed, m.workload), on_time_rate: rate(m.on_time, m.completed) };
}
export function sum(rows: (MonthMetrics & { avg_completion_hours: number | null })[]) {
  const t = zero();
  for (const r of rows) {
    for (const k of Object.keys(t) as (keyof typeof t)[]) if (k !== 'hours_sum') t[k] += r[k as keyof MonthMetrics] as number;
    t.hours_sum += (r.avg_completion_hours ?? 0) * r.completed;
  }
  return finish(t);
}

export interface MonthQuery { orgId: string; year: number; month: number; managerId?: string; role?: 'EMPLOYEE' | 'SUB_USER'; userId?: string }

export async function monthlyPeople(db: Db, q: MonthQuery): Promise<{ period: { start: string; end: string; cutoff: string; current: boolean }; people: PersonMonth[] }> {
  const params: unknown[] = [q.orgId, q.year, q.month];
  const filters: string[] = [];
  if (q.managerId) { params.push(q.managerId); filters.push(`u.manager_id = $${params.length}`); }
  if (q.role) { params.push(q.role); filters.push(`u.role = $${params.length}`); }
  if (q.userId) { params.push(q.userId); filters.push(`u.id = $${params.length}`); }
  const { rows } = await db.query(
    `with tz as (select coalesce((select timezone from organization_settings where organization_id = $1), 'Asia/Kolkata') as tz),
     p as (select make_timestamptz($2, $3, 1, 0, 0, 0, (select tz from tz)) as ms),
     b as (select ms, ms + interval '1 month' as me, least(ms + interval '1 month', now()) as cutoff from p),
     x as (
       select a.assignee_id, a.assigned_at, a.started_at, a.completed_at, t.deadline_at,
              (select l.event from task_activity_logs l where l.assignment_id = a.id and l.event in ('BLOCKED','UNBLOCKED')
                 and l.created_at < b.cutoff order by l.created_at desc, l.id desc limit 1) = 'BLOCKED' as blocked_at_cutoff,
              b.ms, b.me, b.cutoff
         from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null and t.organization_id = $1, b
        where a.is_active and a.assigned_at < b.me and (a.completed_at is null or a.completed_at >= b.ms)),
     s as (
       select assignee_id,
         count(*)::int as workload,
         count(*) filter (where assigned_at >= ms)::int as assigned,
         count(*) filter (where assigned_at < ms)::int as carried,
         count(*) filter (where completed_at >= ms and completed_at < me)::int as completed,
         count(*) filter (where completed_at >= ms and completed_at < me and completed_at <= deadline_at)::int as on_time,
         count(*) filter (where completed_at >= ms and completed_at < me and completed_at > deadline_at)::int as late,
         count(*) filter (where completed_at is null or completed_at >= cutoff)::int as open,
         count(*) filter (where (completed_at is null or completed_at >= cutoff) and coalesce(blocked_at_cutoff, false))::int as blocked,
         count(*) filter (where (completed_at is null or completed_at >= cutoff) and not coalesce(blocked_at_cutoff, false) and started_at < cutoff)::int as in_progress,
         count(*) filter (where (completed_at is null or completed_at >= cutoff) and not coalesce(blocked_at_cutoff, false) and (started_at is null or started_at >= cutoff))::int as pending,
         count(*) filter (where (completed_at is null or completed_at >= cutoff) and deadline_at < cutoff)::int as overdue,
         coalesce(sum(extract(epoch from completed_at - assigned_at) / 3600) filter (where completed_at >= ms and completed_at < me), 0)::float as hours_sum
       from x group by assignee_id)
     select u.id, p.full_name, p.employee_code, p.designation, u.role, u.manager_id, mp.full_name as manager_name, u.status,
            u.deleted_at is not null as deleted, s.*
       from users u join employee_profiles p on p.user_id = u.id left join employee_profiles mp on mp.user_id = u.manager_id
       left join s on s.assignee_id = u.id
      where u.organization_id = $1 and u.role <> 'SUPER_ADMIN' ${filters.map((f) => 'and ' + f).join(' ')}
        -- keep history: anyone with work that month, even if since deactivated or removed
        and (coalesce(s.workload, 0) > 0 or (u.deleted_at is null and u.status <> 'DEACTIVATED'))
      order by p.full_name`,
    params,
  );
  const { rows: pr } = await db.query(
    `with p as (select make_timestamptz($2, $3, 1, 0, 0, 0, coalesce((select timezone from organization_settings where organization_id = $1), 'Asia/Kolkata')) as ms)
     select ms, ms + interval '1 month' as me, least(ms + interval '1 month', now()) as cutoff from p`,
    [q.orgId, q.year, q.month],
  );
  const start = new Date(pr[0].ms);
  const end = new Date(pr[0].me);
  const cutoff = new Date(pr[0].cutoff);
  const people = rows.map((r) => {
    const base = zero();
    for (const k of Object.keys(base) as (keyof typeof base)[]) base[k] = Number(r[k] ?? 0);
    return { id: r.id, full_name: r.full_name, employee_code: r.employee_code, designation: r.designation, role: r.role, manager_id: r.manager_id,
      manager_name: r.manager_name, status: r.status, deleted: r.deleted, ...finish(base) } as PersonMonth;
  });
  return { period: { start: start.toISOString(), end: end.toISOString(), cutoff: cutoff.toISOString(), current: cutoff < end }, people };
}

/** Fair ranking: only people with enough work that month; completion first, then on-time rate, then volume. */
export const MIN_WORKLOAD_FOR_RANKING = 3;
export function rank(people: PersonMonth[]) {
  return people
    .filter((p) => p.workload >= MIN_WORKLOAD_FOR_RANKING)
    .sort((a, b) => (b.completion_rate ?? 0) - (a.completion_rate ?? 0) || (b.on_time_rate ?? 0) - (a.on_time_rate ?? 0) || b.completed - a.completed)
    .map((p, i) => ({ rank: i + 1, id: p.id, full_name: p.full_name, role: p.role, workload: p.workload, completed: p.completed, completion_rate: p.completion_rate, on_time_rate: p.on_time_rate }));
}
