/**
 * Team Inspection (spec §13): the Super Admin's window into an employee's area.
 * Mounted behind requireRole('SUPER_ADMIN') AND the readOnly guard, so any non-GET request
 * is refused with 405 by the server itself — read-only is not just a hidden button.
 */
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate, readOnly, requireRole } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';
import { notFound } from '../../utils/http.js';
import { getUserRow, userColumns, userJoins } from '../users/users.repo.js';
import { recentActivity } from './dashboard.routes.js';
import { add, counts, monthlyTrend, perPerson, perTeam, scope } from './stats.js';

export const inspectRouter = Router();
inspectRouter.use(authenticate, requireRole('SUPER_ADMIN'), readOnly);

const uuid = z.string().uuid();

async function employee(orgId: string, id: string) {
  const u = await getUserRow(pool, orgId, uuid.parse(id));
  if (!u || u.role !== 'EMPLOYEE') throw notFound('Employee not found');
  return u;
}

/** Every employee with their own and their team's headline numbers. */
inspectRouter.get(
  '/employees',
  ah(async (req, res) => {
    const org = req.user!.organizationId;
    const { rows } = await pool.query(`select ${userColumns} ${userJoins} where u.organization_id = $1 and u.role = 'EMPLOYEE' and u.deleted_at is null order by p.full_name`, [org]);
    const ids = rows.map((r) => r.id as string);
    const [own, team] = await Promise.all([perPerson(pool, scope(org), ids), perTeam(pool, scope(org), ids)]);
    res.json({ data: rows.map((r) => ({ ...r, own: own[r.id], team: team[r.id] })) });
  }),
);

/** Employee's dashboard as they see it, plus their team, trend and history. */
inspectRouter.get(
  '/employees/:id',
  ah(async (req, res) => {
    const org = req.user!.organizationId;
    // Load the person and their team at the same time (a team query for an unknown id just returns nothing).
    const [e, { rows: members }] = await Promise.all([
      employee(org, req.params.id!),
      pool.query(`select ${userColumns} ${userJoins} where u.manager_id = $1 and u.organization_id = $2 and u.deleted_at is null order by p.full_name`, [uuid.parse(req.params.id), org]),
    ]);
    const teamScope = add(scope(org), 'au.manager_id = ?', e.id);
    const allScope = add(scope(org), '(a.assignee_id = ? or au.manager_id = ?)', e.id, e.id);
    const [own, team, per, trend, activity] = await Promise.all([
      counts(pool, add(scope(org), 'a.assignee_id = ?', e.id)),
      counts(pool, teamScope),
      perPerson(pool, scope(org), members.map((m) => m.id)),
      monthlyTrend(pool, allScope, 6),
      recentActivity(
        `t.organization_id = $1 and (t.created_by = $2 or exists (select 1 from task_assignments v join users vu on vu.id = v.assignee_id
           where v.task_id = t.id and (v.assignee_id = $2 or vu.manager_id = $2)))`,
        [org, e.id], 25,
      ),
    ]);
    res.json({ data: { employee: e, own, team, members: members.map((m) => ({ ...m, counts: per[m.id] })), trend, activity } });
  }),
);

/**
 * Task rows for the inspection lists, one per assignment.
 * scope=own → assigned to the employee · team → assigned to their sub-users (optionally one member).
 */
inspectRouter.get(
  '/employees/:id/tasks',
  ah(async (req, res) => {
    const org = req.user!.organizationId;
    const e = await employee(org, req.params.id!);
    const q = z.object({ scope: z.enum(['own', 'team']).default('own'), memberId: uuid.optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
    const params: unknown[] = [org, e.id];
    let who = 'a.assignee_id = $2';
    if (q.scope === 'team') {
      who = 'au.manager_id = $2';
      if (q.memberId) { params.push(q.memberId); who += ` and a.assignee_id = $${params.length}`; }
    }
    const from = `from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null join users au on au.id = a.assignee_id
                  join employee_profiles ap on ap.user_id = a.assignee_id join employee_profiles cp on cp.user_id = t.created_by
                 where t.organization_id = $1 and a.is_active and ${who}`;
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(
        `select t.id, t.task_number, t.title, t.priority, t.start_at, t.start_time_set, t.deadline_at, t.deadline_time_set,
                a.id as assignment_id, a.status, a.ack, a.progress, a.block_reason, a.assigned_at, a.completed_at,
                (a.status <> 'COMPLETED' and t.deadline_at < now()) as is_overdue, a.completed_at > t.deadline_at as completed_late,
                ap.full_name as assignee_name, a.assignee_id, cp.full_name as creator_name
           ${from} order by (a.status = 'COMPLETED'), t.deadline_at, t.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
        params,
      ),
      pool.query(`select count(*)::int as total ${from}`, params),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total } });
  }),
);
