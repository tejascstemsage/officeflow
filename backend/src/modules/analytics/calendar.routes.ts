import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';
import { badRequest } from '../../utils/http.js';
import { assignmentOverdue, taskStatusExpr, visibleTo } from '../tasks/tasks.sql.js';

/** Task calendar (spec §17): starts, deadlines and completions in a date range, scoped like the task lists. */
export const calendarRouter = Router();
calendarRouter.use(authenticate);

calendarRouter.get(
  '/',
  ah(async (req, res) => {
    const me = req.user!;
    const p = z.object({
      from: z.coerce.date(), to: z.coerce.date(), assigneeId: z.string().uuid().optional(),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
    }).parse(req.query);
    if (p.to <= p.from || p.to.getTime() - p.from.getTime() > 62 * 86_400_000) throw badRequest('Choose a range of up to two months');
    const params: unknown[] = [me.organizationId, me.id, me.role, p.from, p.to];
    const where = [visibleTo('t'),
      `(t.start_at between $4 and $5 or t.deadline_at between $4 and $5
        or exists (select 1 from task_assignments c where c.task_id = t.id and c.is_active and c.completed_at between $4 and $5))`];
    if (p.assigneeId) { params.push(p.assigneeId); where.push(`exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and a.assignee_id = $${params.length})`); }
    if (p.priority) { params.push(p.priority); where.push(`t.priority = $${params.length}`); }
    const { rows } = await pool.query(
      `select t.id, t.task_number, t.title, t.priority, t.start_at, t.start_time_set, t.deadline_at, t.deadline_time_set,
              ${taskStatusExpr('t')} as status,
              exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and ${assignmentOverdue('a', 't')}) as is_overdue,
              (select max(a.completed_at) from task_assignments a where a.task_id = t.id and a.is_active) as completed_at,
              (select string_agg(ap.full_name, ', ' order by ap.full_name) from task_assignments a join employee_profiles ap on ap.user_id = a.assignee_id
                 where a.task_id = t.id and a.is_active) as assignees
         from tasks t where ${where.join(' and ')} order by t.deadline_at limit 500`,
      params,
    );
    res.json({ data: rows, meta: { truncated: rows.length === 500 } });
  }),
);

/** People the caller may filter the calendar by: admin → everyone; employee → self + team; sub-user → self. */
calendarRouter.get(
  '/people',
  ah(async (req, res) => {
    const me = req.user!;
    const { rows } = await pool.query(
      `select u.id, p.full_name, u.role from users u join employee_profiles p on p.user_id = u.id
        where u.organization_id = $1 and u.deleted_at is null and u.role <> 'SUPER_ADMIN'
          and ($3 = 'SUPER_ADMIN' or u.id = $2 or ($3 = 'EMPLOYEE' and u.manager_id = $2))
        order by p.full_name`,
      [me.organizationId, me.id, me.role],
    );
    res.json({ data: rows });
  }),
);
