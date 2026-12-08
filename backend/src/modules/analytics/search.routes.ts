import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';
import { taskStatusExpr, visibleTo } from '../tasks/tasks.sql.js';

/**
 * Global search (spec §18): people by name, employee ID, designation or email; tasks by title or
 * task ID — each filtered by exactly the same visibility rules as the rest of the API.
 */
export const searchRouter = Router();
searchRouter.use(authenticate);

searchRouter.get(
  '/',
  ah(async (req, res) => {
    const me = req.user!;
    const { q } = z.object({ q: z.string().trim().min(2).max(100) }).parse(req.query);
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const num = q.match(/^(?:#|OF-?)?(\d{1,9})$/i)?.[1];
    const [people, tasks] = await Promise.all([
      me.role === 'SUB_USER'
        ? Promise.resolve({ rows: [] })
        : pool.query(
            `select u.id, p.full_name, p.employee_code, p.designation, u.role, u.status from users u join employee_profiles p on p.user_id = u.id
              where u.organization_id = $1 and u.deleted_at is null and u.role <> 'SUPER_ADMIN'
                and ($3 = 'SUPER_ADMIN' or u.manager_id = $2)
                and (p.full_name ilike $4 or p.employee_code ilike $4 or p.designation ilike $4 or u.email ilike $4)
              order by (p.full_name ilike $5) desc, p.full_name limit 5`,
            [me.organizationId, me.id, me.role, like, `${q.replace(/[\\%_]/g, '\\$&')}%`],
          ),
      pool.query(
        `select t.id, t.task_number, t.title, t.priority, t.deadline_at, ${taskStatusExpr('t')} as status from tasks t
          where ${visibleTo('t')} and (t.title ilike $4 ${num ? 'or t.task_number = $5' : ''})
          order by ${num ? '(t.task_number = $5) desc,' : ''} t.deadline_at desc limit 6`,
        num ? [me.organizationId, me.id, me.role, like, Number(num)] : [me.organizationId, me.id, me.role, like],
      ),
    ]);
    res.json({ data: { people: people.rows, tasks: tasks.rows } });
  }),
);
