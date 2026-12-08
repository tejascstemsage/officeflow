/**
 * The assignee's own workflow. Every route here acts ONLY on an assignment belonging to the caller:
 * managers, creators and admins cannot change someone else's acknowledgement, status or progress (spec §8).
 */
import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction, type Db } from '../../db/pool.js';
import { authenticate, type AuthUser } from '../../middleware/auth.js';
import { ah } from '../../utils/async.js';
import { conflict, notFound } from '../../utils/http.js';
import { Notifier } from './notify.js';
import { logEvent } from './tasks.routes.js';

export const assignmentsRouter = Router();
assignmentsRouter.use(authenticate);

interface Row {
  id: string; task_id: string; status: 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED'; ack: 'UNREAD' | 'READ' | 'ACCEPTED';
  progress: number; started_at: Date | null; title: string; created_by: string; deadline_at: Date; organization_id: string; me_name: string;
}

async function myAssignment(db: Db, me: AuthUser, id: string): Promise<Row> {
  const { rows } = await db.query(
    `select a.id, a.task_id, a.status, a.ack, a.progress, a.started_at, t.title, t.created_by, t.deadline_at, t.organization_id, p.full_name as me_name
       from task_assignments a join tasks t on t.id = a.task_id join employee_profiles p on p.user_id = a.assignee_id
      where a.id = $1 and a.assignee_id = $2 and a.is_active and t.deleted_at is null and t.organization_id = $3
      for update of a`,
    [z.string().uuid().parse(id), me.id, me.organizationId],
  );
  if (!rows[0]) throw notFound('Task not found');
  return rows[0];
}

const view = async (id: string) =>
  (await pool.query(
    `select a.id, a.task_id, a.status, a.ack, a.progress, a.block_reason, a.read_at, a.accepted_at, a.started_at, a.completed_at,
            (a.status <> 'COMPLETED' and t.deadline_at < now()) as is_overdue, a.completed_at > t.deadline_at as completed_late
       from task_assignments a join tasks t on t.id = a.task_id where a.id = $1`,
    [id],
  )).rows[0];

/** Admins to alert on blockers (spec §8): every active admin in the org other than the creator. */
const admins = async (db: Db, orgId: string, exclude: string) =>
  (await db.query(`select id from users where organization_id = $1 and role = 'SUPER_ADMIN' and status = 'ACTIVE' and deleted_at is null and id <> $2`, [orgId, exclude])).rows.map((r) => r.id as string);

function route(path: string, body: z.ZodTypeAny, act: (c: Db, a: Row, me: AuthUser, input: any, n: Notifier) => Promise<void>) {
  assignmentsRouter.post(
    `/:id/${path}`,
    ah(async (req, res) => {
      const me = req.user!;
      const input = body.parse(req.body ?? {});
      const n = new Notifier();
      await withTransaction(async (c) => act(c, await myAssignment(c, me, req.params.id!), me, input, n));
      n.flush();
      res.json({ data: await view(req.params.id!) });
    }),
  );
}
const none = z.object({}).passthrough();
const notDone = (a: Row) => { if (a.status === 'COMPLETED') throw conflict('This task is already completed'); };

// Opening the task marks it read (idempotent).
route('read', none, async (c, a, me) => {
  if (a.ack !== 'UNREAD') return;
  await c.query(`update task_assignments set ack = 'READ', read_at = now() where id = $1`, [a.id]);
  await logEvent(c, a.task_id, me.id, 'READ', { assignmentId: a.id });
});

route('accept', none, async (c, a, me) => {
  if (a.ack === 'ACCEPTED') return;
  await c.query(`update task_assignments set ack = 'ACCEPTED', read_at = coalesce(read_at, now()), accepted_at = now() where id = $1`, [a.id]);
  await logEvent(c, a.task_id, me.id, 'ACCEPTED', { assignmentId: a.id });
});

route('start', none, async (c, a, me) => {
  notDone(a);
  if (a.status === 'BLOCKED') throw conflict('Unblock the task before starting it');
  if (a.status === 'IN_PROGRESS') return;
  await c.query(
    `update task_assignments set status = 'IN_PROGRESS', ack = 'ACCEPTED', read_at = coalesce(read_at, now()),
        accepted_at = coalesce(accepted_at, now()), started_at = coalesce(started_at, now()), progress = greatest(progress, 1) where id = $1`,
    [a.id],
  );
  if (a.ack !== 'ACCEPTED') await logEvent(c, a.task_id, me.id, 'ACCEPTED', { assignmentId: a.id });
  await logEvent(c, a.task_id, me.id, 'STARTED', { assignmentId: a.id });
});

const complete = async (c: Db, a: Row, me: AuthUser, n: Notifier) => {
  notDone(a);
  await c.query(
    `update task_assignments set status = 'COMPLETED', progress = 100, completed_at = now(), block_reason = null,
        ack = 'ACCEPTED', read_at = coalesce(read_at, now()), accepted_at = coalesce(accepted_at, now()), started_at = coalesce(started_at, now())
      where id = $1`,
    [a.id],
  );
  await logEvent(c, a.task_id, me.id, 'COMPLETED', { assignmentId: a.id, from: { progress: a.progress, status: a.status } });
  const late = new Date() > new Date(a.deadline_at);
  if (a.created_by !== me.id)
    await n.add(c, {
      userId: a.created_by, type: 'TASK_COMPLETED', taskId: a.task_id, dedupeKey: `completed:${a.id}`,
      title: `Completed: ${a.title}`, body: `${a.me_name} marked this task as completed${late ? ' (after the deadline)' : ''}.`,
      email: { heading: `${a.me_name} completed a task`, intro: `"${a.title}" was marked completed${late ? ' after its deadline' : ' on time'}.` },
    });
};

route('progress', z.object({ progress: z.coerce.number().int().min(1, 'Progress must be at least 1%').max(100) }), async (c, a, me, { progress }, n) => {
  notDone(a);
  if (a.status === 'BLOCKED') throw conflict('Unblock the task before updating progress');
  if (progress === 100) return complete(c, a, me, n);
  await c.query(
    `update task_assignments set progress = $2, status = 'IN_PROGRESS', ack = 'ACCEPTED', read_at = coalesce(read_at, now()),
        accepted_at = coalesce(accepted_at, now()), started_at = coalesce(started_at, now()) where id = $1`,
    [a.id, progress],
  );
  if (a.status === 'PENDING') await logEvent(c, a.task_id, me.id, 'STARTED', { assignmentId: a.id });
  await logEvent(c, a.task_id, me.id, 'PROGRESS_CHANGED', { assignmentId: a.id, from: a.progress, to: progress });
  const { rows } = await c.query('select progress_updates from notification_preferences where user_id = $1', [a.created_by]);
  if (rows[0]?.progress_updates && a.created_by !== me.id)
    await n.add(c, { userId: a.created_by, type: 'TASK_PROGRESS', taskId: a.task_id, title: `${a.me_name}: ${progress}% on ${a.title}`, body: `Progress moved from ${a.progress}% to ${progress}%.`, email: true });
});

route('block', z.object({ reason: z.string().trim().min(3, 'Explain what is blocking you (at least 3 characters)').max(1000) }), async (c, a, me, { reason }, n) => {
  notDone(a);
  if (a.status === 'BLOCKED') throw conflict('This task is already blocked');
  await c.query(`update task_assignments set status = 'BLOCKED', block_reason = $2, read_at = coalesce(read_at, now()) where id = $1`, [a.id, reason]);
  await logEvent(c, a.task_id, me.id, 'BLOCKED', { assignmentId: a.id, from: a.status, to: { reason } });
  const recipients = new Set([a.created_by, ...(await admins(c, a.organization_id, a.created_by))]);
  recipients.delete(me.id);
  for (const uid of recipients)
    await n.add(c, {
      userId: uid, type: 'TASK_BLOCKED', taskId: a.task_id, title: `Blocked: ${a.title}`, body: `${a.me_name}: ${reason}`,
      email: { heading: `${a.me_name} is blocked`, intro: `"${a.title}" is blocked.\n\nReason: ${reason}` },
    });
});

route('unblock', none, async (c, a, me, _i, n) => {
  if (a.status !== 'BLOCKED') throw conflict('This task is not blocked');
  const next = a.started_at || a.progress > 0 ? 'IN_PROGRESS' : 'PENDING';
  await c.query(`update task_assignments set status = $2, block_reason = null where id = $1`, [a.id, next]);
  await logEvent(c, a.task_id, me.id, 'UNBLOCKED', { assignmentId: a.id, to: next });
  if (a.created_by !== me.id)
    await n.add(c, { userId: a.created_by, type: 'TASK_UNBLOCKED', taskId: a.task_id, title: `Unblocked: ${a.title}`, body: `${a.me_name} is working on this task again.` });
});

route('complete', none, async (c, a, me, _i, n) => complete(c, a, me, n));
