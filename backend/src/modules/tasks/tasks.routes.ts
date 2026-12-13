import { randomUUID } from 'node:crypto';
import { Router, type ErrorRequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { pool, withTransaction, type Db } from '../../db/pool.js';
import { authenticate, requireRole, type AuthUser } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { putObject, removeObjects, signedUrl } from '../../services/storage.js';
import { ah } from '../../utils/async.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../utils/http.js';
import { safeName, validateFile } from './files.js';
import { Notifier } from './notify.js';
import { createTaskSchema, driveUrl, listSchema, myListSchema, updateTaskSchema } from './tasks.schemas.js';
import { assignmentOverdue, taskColumns, taskJoins, visibleTo } from './tasks.sql.js';

export const tasksRouter = Router();
tasksRouter.use(authenticate);

const uuid = z.string().uuid();
const MAX_FILES = 10;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: MAX_FILES } });
const fmt = (d: Date) => d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

type Ev = 'CREATED' | 'ASSIGNED' | 'NOTIFICATION_SENT' | 'READ' | 'ACCEPTED' | 'STARTED' | 'PROGRESS_CHANGED' | 'BLOCKED' | 'UNBLOCKED' | 'COMPLETED' | 'REASSIGNED' | 'DELETED' | 'UPDATED';
export async function logEvent(db: Db, taskId: string, actorId: string | null, event: Ev, extra: { assignmentId?: string; from?: unknown; to?: unknown } = {}) {
  await db.query(
    `insert into task_activity_logs(task_id, assignment_id, actor_id, event, from_value, to_value) values ($1,$2,$3,$4,$5,$6)`,
    [taskId, extra.assignmentId ?? null, actorId, event, extra.from === undefined ? null : JSON.stringify(extra.from), extra.to === undefined ? null : JSON.stringify(extra.to)],
  );
}

const vis = (me: AuthUser) => [me.organizationId, me.id, me.role];

/** Loads a task the caller can see (404 otherwise — no probing of other teams' task IDs). */
export async function visibleTask(db: Db, me: AuthUser, id: string, lock = false) {
  const { rows } = await db.query(
    `select t.id, t.title, t.created_by, t.deadline_at, t.organization_id from tasks t where t.id = $4 and ${visibleTo('t')} ${lock ? 'for update of t' : ''}`,
    [...vis(me), uuid.parse(id)],
  );
  if (!rows[0]) throw notFound('Task not found');
  return rows[0] as { id: string; title: string; created_by: string; deadline_at: Date; organization_id: string };
}

/** Only the creator manages a task (edit, reassign, delete, attachments). Admins don't edit employees' tasks (spec §4). */
async function ownedTask(db: Db, me: AuthUser, id: string) {
  const t = await visibleTask(db, me, id, true);
  if (t.created_by !== me.id) throw forbidden('Only the person who created this task can change it');
  return t;
}

/** Who the caller may assign to: admin → active employees; employee → own active sub-users and the admin (one level up). */
/**
 * Who the caller may assign to:
 *  - everyone can assign to themselves (a personal task: shows on their own dashboard, never emailed)
 *  - admin → active employees
 *  - employee → own active team members and the admin (one level up)
 *  - team member → only themselves
 */
const assignableWhere = (me: AuthUser, col = '') =>
  me.role === 'SUPER_ADMIN' ? `(${col}role = 'EMPLOYEE' or ${col}id = $SELF)`
  : me.role === 'EMPLOYEE' ? `((${col}role = 'SUB_USER' and ${col}manager_id = $SELF) or ${col}role = 'SUPER_ADMIN' or ${col}id = $SELF)`
  : `${col}id = $SELF`;

async function assertAssignable(db: Db, me: AuthUser, ids: string[]) {
  const unique = [...new Set(ids)];
  const { rows } = await db.query(
    `select id from users where id = any($1::uuid[]) and organization_id = $2 and deleted_at is null and status = 'ACTIVE'
       and ${assignableWhere(me).replaceAll('$SELF', '$3')}`,
    [unique, me.organizationId, me.id],
  );
  if (rows.length !== unique.length)
    throw forbidden(
      me.role === 'SUPER_ADMIN' ? 'Tasks can only be assigned to active employees or yourself'
      : me.role === 'EMPLOYEE' ? 'You can only assign tasks to yourself, your own team members or the admin'
      : 'You can only create tasks for yourself',
    );
  return unique;
}

async function names(db: Db, ids: string[]) {
  const { rows } = await db.query('select user_id, full_name from employee_profiles where user_id = any($1::uuid[])', [ids]);
  return Object.fromEntries(rows.map((r) => [r.user_id, r.full_name as string])) as Record<string, string>;
}

/** Start of today (00:00) in the organization's configured timezone. */
async function orgTodayStart(db: Db, orgId: string): Promise<Date> {
  const { rows } = await db.query<{ today_start: Date }>(
    `select (date_trunc('day', now() at time zone coalesce(os.timezone, 'Asia/Kolkata'))
             at time zone coalesce(os.timezone, 'Asia/Kolkata')) as today_start
       from organizations o
       left join organization_settings os on os.organization_id = o.id
      where o.id = $1`,
    [orgId],
  );
  if (rows[0]?.today_start) return new Date(rows[0].today_start);
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function assertNotBackdated(dates: { startAt?: Date; deadlineAt?: Date }, todayStart: Date) {
  const fieldErrors: Record<string, string[]> = {};
  if (dates.startAt && dates.startAt < todayStart) fieldErrors.startAt = ['Start date cannot be before today'];
  if (dates.deadlineAt && dates.deadlineAt < todayStart) fieldErrors.deadlineAt = ['Deadline cannot be before today'];
  if (Object.keys(fieldErrors).length) {
    throw badRequest(fieldErrors.startAt?.[0] ?? fieldErrors.deadlineAt![0]!, { fieldErrors });
  }
}

async function getTask(db: Db, me: AuthUser, id: string) {
  const { rows } = await db.query(`select ${taskColumns('t')} from tasks t ${taskJoins('t')} where t.id = $4 and ${visibleTo('t')}`, [...vis(me), id]);
  return rows[0] ?? null;
}

// ---------- Options for the assign form ----------
tasksRouter.get(
  '/options',
  ah(async (req, res) => {
    const me = req.user!;
    const { rows: assignees } = await pool.query(
      `select u.id, p.full_name, p.employee_code, p.designation, u.role, u.id = $2 as is_self from users u join employee_profiles p on p.user_id = u.id
        where u.organization_id = $1 and u.deleted_at is null and u.status = 'ACTIVE'
          and ${assignableWhere(me, 'u.').replaceAll('$SELF', '$2')}
        order by (u.id = $2) desc, (u.role = 'SUPER_ADMIN') desc, p.full_name`,
      [me.organizationId, me.id],
    );
    const { rows: cats } = await pool.query(`select distinct category as v from tasks where organization_id = $1 and category is not null`, [me.organizationId]);
    const { rows: types } = await pool.query(`select distinct task_type as v from tasks where organization_id = $1 and task_type is not null`, [me.organizationId]);
    res.json({ data: { assignees, categories: cats.map((r) => r.v).sort(), taskTypes: types.map((r) => r.v).sort() } });
  }),
);

// ---------- Create ----------
tasksRouter.post(
  '/',
  ah(async (req, res) => {
    const me = req.user!;
    const input = createTaskSchema.parse(req.body);
    const notifier = new Notifier();
    const taskId = await withTransaction(async (c) => {
      assertNotBackdated({ startAt: input.startAt, deadlineAt: input.deadlineAt }, await orgTodayStart(c, me.organizationId));
      const assigneeIds = await assertAssignable(c, me, input.assigneeIds);
      const { rows } = await c.query(
        `insert into tasks(organization_id, title, description, instructions, category, task_type, priority, estimated_minutes,
            start_at, start_time_set, deadline_at, deadline_time_set, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id, task_number`,
        [me.organizationId, input.title, input.description, input.instructions, input.category, input.taskType, input.priority,
         input.estimatedMinutes, input.startAt, input.startTimeSet, input.deadlineAt, input.deadlineTimeSet, me.id],
      );
      const task = rows[0] as { id: string; task_number: number };
      await logEvent(c, task.id, me.id, 'CREATED', { to: { title: input.title, priority: input.priority } });
      for (const url of input.driveLinks)
        await c.query(`insert into task_attachments(task_id, kind, url, uploaded_by) values ($1,'DRIVE_LINK',$2,$3)`, [task.id, url, me.id]);
      const creator = (await names(c, [me.id]))[me.id] ?? 'Your manager';
      for (const uid of assigneeIds) {
        const { rows: a } = await c.query(
          `insert into task_assignments(task_id, assignee_id, assigned_by) values ($1,$2,$3) returning id`, [task.id, uid, me.id]);
        await logEvent(c, task.id, me.id, 'ASSIGNED', { assignmentId: a[0].id, to: { assigneeId: uid } });
        await notifier.add(c, {
          userId: uid, type: 'TASK_ASSIGNED', taskId: task.id, dedupeKey: `assigned:${a[0].id}`,
          title: `New task: ${input.title}`,
          body: `${creator} assigned you a ${input.priority.toLowerCase()} priority task. Starts ${fmt(input.startAt)}, due ${fmt(input.deadlineAt)}.`,
          email: { heading: input.title, intro: `${creator} assigned you a ${input.priority.toLowerCase()}-priority task.\n\n${input.description.slice(0, 500)}\n\nStarts: ${fmt(input.startAt)}\nDeadline: ${fmt(input.deadlineAt)}` },
        });
        await logEvent(c, task.id, null, 'NOTIFICATION_SENT', { assignmentId: a[0].id, to: { channel: 'IN_APP' } });
      }
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'TASK_CREATED', entityType: 'task', entityId: task.id, next: { ...input, assigneeIds }, ip: req.ip });
      return task.id;
    });
    notifier.flush();
    res.status(201).json({ data: await getTask(pool, me, taskId) });
  }),
);

// ---------- Lists ----------
/** Tasks the caller manages (created by them, or assigned to their team). Admin `view=all` sees the whole org. */
tasksRouter.get(
  '/',
  requireRole('SUPER_ADMIN', 'EMPLOYEE'),
  ah(async (req, res) => {
    const me = req.user!;
    const q = listSchema.parse(req.query);
    const params: unknown[] = [...vis(me)];
    const where = [visibleTo('t')];
    const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
    if (!(me.role === 'SUPER_ADMIN' && q.view === 'all')) {
      // "managed": created by me, or (employee) assigned to my sub-users — never tasks merely assigned to me.
      where.push(`(t.created_by = $2 or ($3 = 'EMPLOYEE' and exists (select 1 from task_assignments v join users vu on vu.id = v.assignee_id where v.task_id = t.id and v.is_active and vu.manager_id = $2)))`);
    }
    if (q.search) {
      // "OF-12", "#12" or "12" also match the task number; text always matches the title.
      const num = q.search.match(/^(?:#|OF-?)?(\d{1,9})$/i)?.[1];
      params.push(`%${q.search.replace(/[\\%_]/g, '\\$&')}%`);
      const like = `$${params.length}`;
      if (num) { params.push(Number(num)); where.push(`(t.title ilike ${like} or t.task_number = $${params.length})`); }
      else where.push(`t.title ilike ${like}`);
    }
    if (q.priority) add('t.priority = ?', q.priority);
    if (q.assigneeId) add('exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and a.assignee_id = ?)', q.assigneeId);
    if (q.creatorId) add('t.created_by = ?', q.creatorId);
    if (q.createdFrom) add('t.created_at >= ?', q.createdFrom);
    if (q.createdTo) add('t.created_at < ?', q.createdTo);
    if (q.deadlineFrom) add('t.deadline_at >= ?', q.deadlineFrom);
    if (q.deadlineTo) add('t.deadline_at <= ?', q.deadlineTo);
    if (q.status) add(`exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and a.status = ?)`, q.status);
    if (q.overdue === 'true') where.push(`exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and ${assignmentOverdue('a', 't')})`);
    if (q.overdue === 'false') where.push(`not exists (select 1 from task_assignments a where a.task_id = t.id and a.is_active and ${assignmentOverdue('a', 't')})`);
    const order = {
      deadline: 't.deadline_at asc',
      created: 't.created_at desc',
      priority: `array_position(array['URGENT','HIGH','MEDIUM','LOW']::task_priority[], t.priority), t.deadline_at`,
    }[q.sort];
    const w = where.join(' and ');
    const [{ rows }, { rows: c }] = await Promise.all([
      pool.query(`select ${taskColumns('t')} from tasks t ${taskJoins('t')} where ${w} order by ${order}, t.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`, params),
      pool.query(`select count(*) as total from tasks t where ${w}`, params),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total } });
  }),
);

/** The caller's own assignments ("My Tasks" / "Task History"). */
tasksRouter.get(
  '/mine',
  ah(async (req, res) => {
    const me = req.user!;
    const q = myListSchema.parse(req.query);
    const params: unknown[] = [me.id, me.organizationId];
    const where = ['a.assignee_id = $1', 'a.is_active', 't.organization_id = $2', 't.deleted_at is null'];
    if (q.bucket === 'active') where.push(`a.status <> 'COMPLETED'`);
    if (q.bucket === 'overdue') where.push(assignmentOverdue('a', 't'));
    if (q.bucket === 'completed') where.push(`a.status = 'COMPLETED'`);
    if (q.priority) { params.push(q.priority); where.push(`t.priority = $${params.length}`); }
    if (q.search) { params.push(`%${q.search.replace(/[\\%_]/g, '\\$&')}%`); where.push(`t.title ilike $${params.length}`); }
    const order = q.bucket === 'completed' ? 'a.completed_at desc' : `${assignmentOverdue('a', 't')} desc, t.deadline_at asc`;
    const w = where.join(' and ');
    const [{ rows }, { rows: c }, { rows: counts }] = await Promise.all([
      pool.query(
        `select t.id, t.task_number, t.title, t.priority, t.category, t.start_at, t.start_time_set, t.deadline_at, t.deadline_time_set,
                cp.full_name as creator_name, a.id as assignment_id, a.status, a.ack, a.progress, a.block_reason,
                a.assigned_at, a.started_at, a.completed_at, ${assignmentOverdue('a', 't')} as is_overdue,
                a.completed_at > t.deadline_at as completed_late,
                (select count(*) from task_attachments f where f.task_id = t.id) as attachment_count
           from task_assignments a join tasks t on t.id = a.task_id join employee_profiles cp on cp.user_id = t.created_by
          where ${w} order by ${order}, t.id limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
        params,
      ),
      pool.query(`select count(*) as total from task_assignments a join tasks t on t.id = a.task_id where ${w}`, params),
      pool.query(
        `select count(*) filter (where a.status <> 'COMPLETED') as active,
                count(*) filter (where ${assignmentOverdue('a', 't')}) as overdue,
                count(*) filter (where a.status = 'COMPLETED') as completed,
                count(*) filter (where a.ack = 'UNREAD') as unread
           from task_assignments a join tasks t on t.id = a.task_id
          where a.assignee_id = $1 and a.is_active and t.organization_id = $2 and t.deleted_at is null`,
        [me.id, me.organizationId],
      ),
    ]);
    res.json({ data: rows, meta: { page: q.page, pageSize: q.pageSize, total: c[0].total, counts: counts[0] } });
  }),
);

// ---------- Detail ----------
tasksRouter.get(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const id = req.params.id!;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Task not found');
    // Access check and every query run together; nothing is returned unless the check passes.
    const [, task, { rows: attachments }, { rows: activity }] = await Promise.all([
      visibleTask(pool, me, id),
      getTask(pool, me, id),
      pool.query(
        `select f.id, f.kind, f.file_name, f.mime_type, f.size_bytes, f.url, f.created_at, p.full_name as uploaded_by_name
           from task_attachments f join employee_profiles p on p.user_id = f.uploaded_by where f.task_id = $1 order by f.created_at`,
        [id],
      ),
      pool.query(
        `select l.id, l.event, l.from_value, l.to_value, l.created_at, l.assignment_id, p.full_name as actor_name,
                ap.full_name as assignee_name
           from task_activity_logs l
           left join employee_profiles p on p.user_id = l.actor_id
           left join task_assignments a on a.id = l.assignment_id
           left join employee_profiles ap on ap.user_id = a.assignee_id
          where l.task_id = $1 order by l.created_at desc, l.id desc limit 200`,
        [id],
      ),
    ]);
    const mine = (task.assignments as { id: string; assignee_id: string }[]).find((a) => a.assignee_id === me.id);
    res.json({
      data: {
        ...task, attachments, activity,
        my_assignment_id: mine?.id ?? null,
        can_manage: task.created_by === me.id,
      },
    });
  }),
);

// ---------- Edit (creator only) ----------
tasksRouter.patch(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const input = updateTaskSchema.parse(req.body);
    const notifier = new Notifier();
    await withTransaction(async (c) => {
      const t = await ownedTask(c, me, req.params.id!);
      const { rows: before } = await c.query('select * from tasks where id = $1', [t.id]);
      const b = before[0];
      const startAt = input.startAt ?? b.start_at;
      const deadlineAt = input.deadlineAt ?? b.deadline_at;
      if (deadlineAt < startAt) throw badRequest('Deadline must be on or after the start');
      const startChanged = input.startAt !== undefined && input.startAt.getTime() !== new Date(b.start_at).getTime();
      const deadlineChanged = input.deadlineAt !== undefined && input.deadlineAt.getTime() !== new Date(b.deadline_at).getTime();
      if (startChanged || deadlineChanged) {
        assertNotBackdated(
          { startAt: startChanged ? input.startAt : undefined, deadlineAt: deadlineChanged ? input.deadlineAt : undefined },
          await orgTodayStart(c, me.organizationId),
        );
      }
      const map: Record<string, string> = {
        title: 'title', description: 'description', instructions: 'instructions', category: 'category', taskType: 'task_type',
        priority: 'priority', estimatedMinutes: 'estimated_minutes', startAt: 'start_at', startTimeSet: 'start_time_set',
        deadlineAt: 'deadline_at', deadlineTimeSet: 'deadline_time_set',
      };
      const sets: string[] = [];
      const vals: unknown[] = [t.id];
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const [k, col] of Object.entries(map)) {
        if (!(k in input)) continue;
        const v = (input as Record<string, unknown>)[k];
        if (String(v) === String(b[col])) continue;
        vals.push(v); sets.push(`${col} = $${vals.length}`); changed[k] = { from: b[col], to: v };
      }
      if (!sets.length) return;
      await c.query(`update tasks set ${sets.join(', ')} where id = $1`, vals);
      await logEvent(c, t.id, me.id, 'UPDATED', { from: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.from])), to: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.to])) });
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'TASK_UPDATED', entityType: 'task', entityId: t.id, previous: b, next: input, ip: req.ip });
      if (changed.deadlineAt || changed.title || changed.priority) {
        const { rows: as } = await c.query(`select assignee_id from task_assignments where task_id = $1 and is_active and status <> 'COMPLETED'`, [t.id]);
        for (const a of as)
          await notifier.add(c, { userId: a.assignee_id, type: 'TASK_UPDATED', taskId: t.id, title: `Task updated: ${input.title ?? t.title}`,
            body: changed.deadlineAt ? `The deadline is now ${fmt(new Date(deadlineAt))}.` : 'The task details were updated.' });
      }
    });
    notifier.flush();
    res.json({ data: await getTask(pool, me, req.params.id!) });
  }),
);

// ---------- Reassign (creator only) ----------
tasksRouter.post(
  '/:id/reassign',
  ah(async (req, res) => {
    const me = req.user!;
    const body = z.object({ fromAssigneeId: z.string().uuid(), toAssigneeId: z.string().uuid() }).parse(req.body);
    if (body.fromAssigneeId === body.toAssigneeId) throw badRequest('Choose a different person');
    const notifier = new Notifier();
    await withTransaction(async (c) => {
      const t = await ownedTask(c, me, req.params.id!);
      await assertAssignable(c, me, [body.toAssigneeId]);
      const { rows: old } = await c.query(
        `update task_assignments set is_active = false where task_id = $1 and assignee_id = $2 and is_active returning id`, [t.id, body.fromAssigneeId]);
      if (!old[0]) throw badRequest('That person is not currently assigned to this task');
      const { rows: dup } = await c.query(`select 1 from task_assignments where task_id = $1 and assignee_id = $2 and is_active`, [t.id, body.toAssigneeId]);
      if (dup[0]) throw conflict('That person is already assigned to this task');
      const { rows: a } = await c.query(`insert into task_assignments(task_id, assignee_id, assigned_by) values ($1,$2,$3) returning id`, [t.id, body.toAssigneeId, me.id]);
      const nm = await names(c, [body.fromAssigneeId, body.toAssigneeId, me.id]);
      await logEvent(c, t.id, me.id, 'REASSIGNED', { assignmentId: a[0].id, from: { assigneeId: body.fromAssigneeId, name: nm[body.fromAssigneeId] }, to: { assigneeId: body.toAssigneeId, name: nm[body.toAssigneeId] } });
      await notifier.add(c, { userId: body.toAssigneeId, type: 'TASK_REASSIGNED', taskId: t.id, dedupeKey: `assigned:${a[0].id}`, title: `Task assigned to you: ${t.title}`,
        body: `${nm[me.id] ?? 'Your manager'} reassigned this task to you. Due ${fmt(t.deadline_at)}.`,
        email: { heading: t.title, intro: `${nm[me.id] ?? 'Your manager'} has reassigned this task to you.\n\nDeadline: ${fmt(t.deadline_at)}` } });
      await notifier.add(c, { userId: body.fromAssigneeId, type: 'TASK_REASSIGNED', taskId: null, title: `Task reassigned: ${t.title}`, body: 'This task has been given to someone else. No further action is needed from you.' });
      await logEvent(c, t.id, null, 'NOTIFICATION_SENT', { assignmentId: a[0].id, to: { channel: 'IN_APP' } });
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'TASK_REASSIGNED', entityType: 'task', entityId: t.id, previous: { assigneeId: body.fromAssigneeId }, next: { assigneeId: body.toAssigneeId }, ip: req.ip });
    });
    notifier.flush();
    res.json({ data: await getTask(pool, me, req.params.id!) });
  }),
);

// ---------- Delete (creator only, soft) ----------
tasksRouter.delete(
  '/:id',
  ah(async (req, res) => {
    const me = req.user!;
    const notifier = new Notifier();
    await withTransaction(async (c) => {
      const t = await ownedTask(c, me, req.params.id!);
      await c.query('update tasks set deleted_at = now(), deleted_by = $2 where id = $1', [t.id, me.id]);
      await logEvent(c, t.id, me.id, 'DELETED');
      const { rows: as } = await c.query(`select assignee_id from task_assignments where task_id = $1 and is_active and status <> 'COMPLETED'`, [t.id]);
      for (const a of as) await notifier.add(c, { userId: a.assignee_id, type: 'TASK_DELETED', taskId: null, title: `Task cancelled: ${t.title}`, body: 'This task was deleted by its creator. No further action is needed.' });
      await audit(c, { organizationId: me.organizationId, actorId: me.id, action: 'TASK_DELETED', entityType: 'task', entityId: t.id, previous: { title: t.title }, ip: req.ip });
    });
    notifier.flush();
    res.status(204).end();
  }),
);

// ---------- Attachments ----------
tasksRouter.post(
  '/:id/attachments',
  upload.array('files', MAX_FILES),
  ah(async (req, res) => {
    const me = req.user!;
    const t = await ownedTask(pool, me, req.params.id!);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (!files.length) throw badRequest('Choose at least one file');
    const { rows: s } = await pool.query('select max_upload_mb from organization_settings where organization_id = $1', [me.organizationId]);
    const maxBytes = (s[0]?.max_upload_mb ?? 10) * 1024 * 1024;
    const checked = files.map((f) => {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8'); // multer decodes names as latin1
      if (f.size > maxBytes) throw badRequest(`"${name}" is larger than ${maxBytes / 1024 / 1024} MB`);
      const v = validateFile(name, f.buffer);
      if (!v.ok) throw badRequest(v.reason);
      return { f, name, ...v };
    });
    // Upload everything first; only record rows once all files are safely stored (and clean up if any upload fails).
    const stored: { path: string; x: (typeof checked)[number] }[] = [];
    try {
      for (const x of checked) {
        const path = `tasks/${me.organizationId}/${t.id}/${randomUUID()}-${safeName(x.name)}`;
        await putObject(path, x.f.buffer, x.mime);
        stored.push({ path, x });
      }
      await withTransaction(async (c) => {
        for (const { path, x } of stored)
          await c.query(
            `insert into task_attachments(task_id, kind, file_name, storage_path, mime_type, size_bytes, uploaded_by) values ($1,'FILE',$2,$3,$4,$5,$6)`,
            [t.id, x.name, path, x.mime, x.f.size, me.id],
          );
      });
    } catch (err) {
      await removeObjects(stored.map((s) => s.path));
      throw err;
    }
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'ATTACHMENTS_ADDED', entityType: 'task', entityId: t.id, next: checked.map((x) => x.name), ip: req.ip });
    res.status(201).json({ data: { uploaded: checked.length } });
  }),
);

tasksRouter.post(
  '/:id/links',
  ah(async (req, res) => {
    const me = req.user!;
    const { url } = z.object({ url: driveUrl }).parse(req.body);
    const t = await ownedTask(pool, me, req.params.id!);
    await pool.query(`insert into task_attachments(task_id, kind, url, uploaded_by) values ($1,'DRIVE_LINK',$2,$3)`, [t.id, url, me.id]);
    res.status(201).json({ data: { ok: true } });
  }),
);

tasksRouter.delete(
  '/:id/attachments/:attachmentId',
  ah(async (req, res) => {
    const me = req.user!;
    const t = await ownedTask(pool, me, req.params.id!);
    const { rows } = await pool.query('delete from task_attachments where id = $1 and task_id = $2 returning storage_path, coalesce(file_name, url) as name', [uuid.parse(req.params.attachmentId), t.id]);
    if (!rows[0]) throw notFound('Attachment not found');
    if (rows[0].storage_path) await removeObjects([rows[0].storage_path]);
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'ATTACHMENT_REMOVED', entityType: 'task', entityId: t.id, previous: rows[0].name, ip: req.ip });
    res.status(204).end();
  }),
);

/** Short-lived signed URL, issued only after the task-visibility check (spec §24 scenario 5). */
tasksRouter.get(
  '/:id/attachments/:attachmentId/url',
  ah(async (req, res) => {
    const me = req.user!;
    const t = await visibleTask(pool, me, req.params.id!);
    const { rows } = await pool.query(`select storage_path, file_name from task_attachments where id = $1 and task_id = $2 and kind = 'FILE'`, [uuid.parse(req.params.attachmentId), t.id]);
    if (!rows[0]) throw notFound('Attachment not found');
    const download = req.query.download === '1';
    res.json({ data: { url: await signedUrl(rows[0].storage_path, 300, download ? rows[0].file_name : undefined) } });
  }),
);

tasksRouter.use(((err, _req, _res, next) => {
  if (err instanceof multer.MulterError)
    return next(new HttpError(400, 'UPLOAD_ERROR', err.code === 'LIMIT_FILE_COUNT' ? `Upload at most ${MAX_FILES} files at a time` : err.code === 'LIMIT_FILE_SIZE' ? 'A file is too large' : err.message));
  next(err);
}) as ErrorRequestHandler);
