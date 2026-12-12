import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { canViewUser, loadTargetUser } from '../../policy/access.js';
import { ah } from '../../utils/async.js';
import { forbidden, notFound } from '../../utils/http.js';
import { add, counts, monthlyTrend, perPerson, perTeam, priorityBreakdown, scope, type Scope } from './stats.js';

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

const range = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  employeeId: z.string().uuid().optional(),
  months: z.coerce.number().int().min(3).max(24).default(6),
});

/** Date filters apply to when the work was assigned. */
function applyRange(s: Scope, q: { from?: Date; to?: Date }) {
  if (q.from) add(s, 'a.assigned_at >= ?', q.from);
  if (q.to) add(s, 'a.assigned_at <= ?', q.to);
  return s;
}

/** Recent activity on a set of tasks, newest first. */
export async function recentActivity(where: string, params: unknown[], limit = 12) {
  const { rows } = await pool.query(
    `select l.id, l.event, l.created_at, l.to_value, t.id as task_id, t.task_number, t.title, p.full_name as actor_name, ap.full_name as assignee_name
       from task_activity_logs l join tasks t on t.id = l.task_id and t.deleted_at is null
       left join employee_profiles p on p.user_id = l.actor_id
       left join task_assignments a on a.id = l.assignment_id left join employee_profiles ap on ap.user_id = a.assignee_id
      where l.event <> 'NOTIFICATION_SENT' and ${where}
      order by l.created_at desc, l.id desc limit ${limit}`,
    params,
  );
  return rows;
}

// ---------- Super Admin overview ----------
dashboardRouter.get(
  '/admin',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const q = range.parse(req.query);
    const s = applyRange(scope(me.organizationId), q);
    if (q.employeeId) add(s, '(a.assignee_id = ? or au.manager_id = ?)', q.employeeId, q.employeeId);

    const [{ rows: people }, { rows: employees }] = await Promise.all([pool.query(
      `select count(*) filter (where role = 'EMPLOYEE')::int as employees, count(*) filter (where role = 'SUB_USER')::int as sub_users
         from users where organization_id = $1 and deleted_at is null and status <> 'DEACTIVATED'`,
      [me.organizationId],
    ), pool.query(
      `select u.id, p.full_name, p.designation, u.status from users u join employee_profiles p on p.user_id = u.id
        where u.organization_id = $1 and u.role = 'EMPLOYEE' and u.deleted_at is null ${q.employeeId ? 'and u.id = $2' : ''}
        order by p.full_name`,
      q.employeeId ? [me.organizationId, q.employeeId] : [me.organizationId],
    )]);
    const ids = employees.map((e) => e.id as string);
    const base = applyRange(scope(me.organizationId), q);
    // The trend has its own month axis, so it ignores the date filter (but keeps the employee filter).
    const trendScope = scope(me.organizationId);
    if (q.employeeId) add(trendScope, '(a.assignee_id = ? or au.manager_id = ?)', q.employeeId, q.employeeId);
    const [totals, priority, own, team, trend] = await Promise.all([
      counts(pool, s),
      priorityBreakdown(pool, s),
      perPerson(pool, base, ids),
      perTeam(pool, base, ids),
      monthlyTrend(pool, trendScope, q.months, q.to ?? new Date()),
    ]);
    res.json({
      data: {
        people: people[0],
        totals,
        priority,
        employees: employees.map((e) => ({ ...e, own: own[e.id], team: team[e.id] })),
        trend,
      },
    });
  }),
);

// ---------- Personal dashboard (employee & sub-user; admin gets their own too) ----------
dashboardRouter.get(
  '/me',
  ah(async (req, res) => {
    const me = req.user!;
    const mine = add(scope(me.organizationId), 'a.assignee_id = ?', me.id);
    const teamWork = me.role === 'EMPLOYEE' ? (async () => {
      const { rows: members } = await pool.query(
        `select u.id, p.full_name, p.designation, u.status from users u join employee_profiles p on p.user_id = u.id
          where u.manager_id = $1 and u.deleted_at is null order by p.full_name`,
        [me.id],
      );
      const s = add(scope(me.organizationId), 'au.manager_id = ?', me.id);
      const [totals, per] = await Promise.all([counts(pool, s), perPerson(pool, scope(me.organizationId), members.map((m) => m.id))]);
      return { size: members.filter((m) => m.status !== 'DEACTIVATED').length, totals, members: members.map((m) => ({ ...m, counts: per[m.id] })) };
    })() : Promise.resolve(null);
    const [my, upcoming, notifications, activity, team] = await Promise.all([
      counts(pool, mine),
      pool.query(
        `select t.id, t.task_number, t.title, t.priority, t.deadline_at, t.deadline_time_set, a.status, a.progress,
                (t.deadline_at < now()) as is_overdue
           from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null
          where a.assignee_id = $1 and a.is_active and a.status <> 'COMPLETED' and t.deadline_at < now() + interval '7 days'
          order by t.deadline_at limit 6`,
        [me.id],
      ),
      pool.query(`select id, type, title, body, task_id, read_at, created_at from notifications where user_id = $1 order by created_at desc limit 5`, [me.id]),
      recentActivity(
        `t.organization_id = $1 and (t.created_by = $2 or exists (select 1 from task_assignments v where v.task_id = t.id and v.assignee_id = $2))`,
        [me.organizationId, me.id], 10,
      ),
      teamWork,
    ]);
    res.json({ data: { my, team, upcoming: upcoming.rows, notifications: notifications.rows, activity } });
  }),
);

// ---------- Team performance (employee) ----------
dashboardRouter.get(
  '/team',
  requireRole('EMPLOYEE'),
  ah(async (req, res) => {
    const me = req.user!;
    const q = range.parse(req.query);
    const { rows: members } = await pool.query(
      `select u.id, p.full_name, p.designation, u.status from users u join employee_profiles p on p.user_id = u.id
        where u.manager_id = $1 and u.deleted_at is null order by p.full_name`,
      [me.id],
    );
    const s = applyRange(add(scope(me.organizationId), 'au.manager_id = ?', me.id), q);
    const t = add(scope(me.organizationId), 'au.manager_id = ?', me.id);
    const [totals, per, trend, priority] = await Promise.all([
      counts(pool, s),
      perPerson(pool, applyRange(scope(me.organizationId), q), members.map((m) => m.id)),
      monthlyTrend(pool, t, q.months, q.to ?? new Date()),
      priorityBreakdown(pool, s),
    ]);
    res.json({ data: { totals, priority, trend, members: members.map((m) => ({ ...m, counts: per[m.id] })) } });
  }),
);

// ---------- One person's overview (manager / admin / self) ----------
dashboardRouter.get(
  '/person/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const t = await loadTargetUser(pool, me, z.string().uuid().parse(req.params.id));
    if (!t || !canViewUser(me, t)) throw notFound('Person not found');
    if (me.role === 'SUB_USER' && t.id !== me.id) throw forbidden();
    const own = add(scope(me.organizationId), 'a.assignee_id = ?', t.id);
    const [c, tasks] = await Promise.all([
      counts(pool, own),
      pool.query(
        `select t.id, t.task_number, t.title, t.priority, t.start_at, t.deadline_at, t.deadline_time_set, a.status, a.progress,
                a.assigned_at, a.completed_at, (a.status <> 'COMPLETED' and t.deadline_at < now()) as is_overdue,
                a.completed_at > t.deadline_at as completed_late, cp.full_name as creator_name
           from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null
           join employee_profiles cp on cp.user_id = t.created_by
          where a.assignee_id = $1 and a.is_active order by (a.status = 'COMPLETED'), t.deadline_at limit 100`,
        [t.id],
      ),
    ]);
    res.json({ data: { counts: c, tasks: tasks.rows } });
  }),
);
