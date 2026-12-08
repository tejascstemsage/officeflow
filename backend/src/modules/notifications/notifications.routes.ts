import { Router } from 'express';
import { z } from 'zod';
import { features } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { ah } from '../../utils/async.js';
import { conflict, notFound } from '../../utils/http.js';
import { kickOutbox } from './outbox.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

// ---------- The caller's own inbox ----------
notificationsRouter.get(
  '/',
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({ filter: z.enum(['all', 'unread']).default('all'), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20) }).parse(req.query);
    const where = `n.user_id = $1 and n.show_in_app ${q.filter === 'unread' ? 'and n.read_at is null' : ''}`;
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(
        `select n.id, n.type, n.title, n.body, n.task_id, n.read_at, n.created_at, t.task_number,
                (t.id is not null and t.deleted_at is null) as task_available
           from notifications n left join tasks t on t.id = n.task_id
          where ${where} order by n.created_at desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
        [me.id],
      ),
      pool.query(`select count(*)::int as total, count(*) filter (where n.read_at is null)::int as unread from notifications n where n.user_id = $1 and n.show_in_app ${q.filter === 'unread' ? 'and n.read_at is null' : ''}`, [me.id]),
    ]);
    const unread = q.filter === 'unread' ? c[0].total : (await pool.query(`select count(*)::int as n from notifications where user_id = $1 and show_in_app and read_at is null`, [me.id])).rows[0].n;
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total, unread } });
  }),
);

/** Cheap endpoint for the bell badge (polled). */
notificationsRouter.get(
  '/unread-count',
  ah(async (req, res) => {
    const { rows } = await pool.query(`select count(*)::int as n from notifications where user_id = $1 and show_in_app and read_at is null`, [req.user!.id]);
    res.json({ data: { unread: rows[0].n } });
  }),
);

notificationsRouter.post(
  '/read-all',
  ah(async (req, res) => {
    const { rowCount } = await pool.query(`update notifications set read_at = now() where user_id = $1 and read_at is null`, [req.user!.id]);
    res.json({ data: { updated: rowCount } });
  }),
);

notificationsRouter.post(
  '/:id/read',
  ah(async (req, res) => {
    const { rows } = await pool.query(
      `update notifications set read_at = coalesce(read_at, now()) where id = $1 and user_id = $2 returning id, read_at`,
      [z.string().uuid().parse(req.params.id), req.user!.id],
    );
    if (!rows[0]) throw notFound('Notification not found');
    res.json({ data: rows[0] });
  }),
);

// ---------- Delivery log (admin) ----------
notificationsRouter.get(
  '/deliveries',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({
      status: z.enum(['QUEUED', 'SENT', 'FAILED', 'SKIPPED']).optional(), channel: z.enum(['EMAIL', 'WHATSAPP']).optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }).parse(req.query);
    const params: unknown[] = [me.organizationId];
    let where = 'u.organization_id = $1';
    if (q.status) { params.push(q.status); where += ` and d.status = $${params.length}`; }
    if (q.channel) { params.push(q.channel); where += ` and d.channel = $${params.length}`; }
    const from = `from notification_delivery_logs d join notifications n on n.id = d.notification_id join users u on u.id = n.user_id
                  join employee_profiles p on p.user_id = u.id where ${where}`;
    const [{ rows }, { rows: c }, { rows: summary }] = await Promise.all([
      pool.query(
        `select d.id, d.channel, d.recipient, d.status, d.attempts, d.last_error, d.skip_reason, d.provider_message_id, d.created_at, d.updated_at,
                d.next_attempt_at, n.title, n.type, p.full_name as recipient_name
           ${from} order by d.created_at desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
        params,
      ),
      pool.query(`select count(*)::int as total ${from}`, params),
      pool.query(
        `select d.status, count(*)::int as n from notification_delivery_logs d join notifications n on n.id = d.notification_id join users u on u.id = n.user_id
          where u.organization_id = $1 and d.created_at > now() - interval '30 days' group by d.status`,
        [me.organizationId],
      ),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total, last30Days: Object.fromEntries(summary.map((s) => [s.status, s.n])), channels: features } });
  }),
);

notificationsRouter.post(
  '/deliveries/:id/retry',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const { rows } = await pool.query(
      `update notification_delivery_logs d set status = 'QUEUED', attempts = 0, next_attempt_at = now(), last_error = null
         from notifications n, users u
        where d.id = $1 and n.id = d.notification_id and u.id = n.user_id and u.organization_id = $2 and d.status = 'FAILED'
        returning d.id`,
      [z.string().uuid().parse(req.params.id), me.organizationId],
    );
    if (!rows[0]) throw conflict('Only failed deliveries in your organization can be retried');
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'DELIVERY_RETRIED', entityType: 'notification_delivery', entityId: rows[0].id, ip: req.ip });
    kickOutbox();
    res.json({ data: { queued: true } });
  }),
);
