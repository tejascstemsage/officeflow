import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';

/** Organization audit trail (spec §19). Read-only for the Super Admin; rows are append-only in the database. */
export const auditRouter = Router();
auditRouter.use(authenticate, requireRole('SUPER_ADMIN'));

auditRouter.get(
  '/',
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({
      action: z.string().max(60).optional(),
      entityType: z.string().max(40).optional(),
      actorId: z.string().uuid().optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(50),
    }).parse(req.query);
    const params: unknown[] = [me.organizationId];
    const where = ['l.organization_id = $1'];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
    if (q.action) add('l.action = ?', q.action);
    if (q.entityType) add('l.entity_type = ?', q.entityType);
    if (q.actorId) add('l.actor_id = ?', q.actorId);
    if (q.from) add('l.created_at >= ?', q.from);
    if (q.to) add('l.created_at < ?', q.to);
    const w = where.join(' and ');
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(
        `select l.id, l.action, l.entity_type, l.entity_id, l.previous_value, l.new_value, l.ip, l.created_at,
                l.actor_id, p.full_name as actor_name, u.role as actor_role,
                case l.entity_type
                  when 'user' then (select full_name from employee_profiles where user_id::text = l.entity_id)
                  when 'task' then (select 'OF-' || task_number || ' ' || title from tasks where id::text = l.entity_id)
                end as entity_label
           from audit_logs l left join users u on u.id = l.actor_id left join employee_profiles p on p.user_id = l.actor_id
          where ${w} order by l.created_at desc, l.id desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
        params,
      ),
      pool.query(`select count(*)::int as total from audit_logs l where ${w}`, params),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total } });
  }),
);

/** Filter options: actions and entity types that actually occur, and people who acted. */
auditRouter.get(
  '/options',
  ah(async (req, res) => {
    const org = req.user!.organizationId;
    const [a, e, p] = await Promise.all([
      pool.query('select distinct action from audit_logs where organization_id = $1 order by action', [org]),
      pool.query('select distinct entity_type from audit_logs where organization_id = $1 order by entity_type', [org]),
      pool.query(`select distinct l.actor_id as id, p.full_name from audit_logs l join employee_profiles p on p.user_id = l.actor_id where l.organization_id = $1 order by p.full_name`, [org]),
    ]);
    res.json({ data: { actions: a.rows.map((r) => r.action), entityTypes: e.rows.map((r) => r.entity_type), actors: p.rows } });
  }),
);
