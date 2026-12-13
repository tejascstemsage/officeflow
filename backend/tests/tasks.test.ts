import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

// Storage is an external service: replace it with an in-memory fake so file authorization can be tested.
const stored = new Map<string, Buffer>();
vi.mock('../src/services/storage.js', () => ({
  putObject: vi.fn(async (p: string, b: Buffer) => { stored.set(p, b); }),
  removeObjects: vi.fn(async (ps: string[]) => { ps.forEach((p) => stored.delete(p)); }),
  signedUrl: vi.fn(async (p: string) => `https://storage.test/signed/${encodeURIComponent(p)}?token=x`),
  sniffImage: () => null,
}));

const d = TEST_DB ? describe : describe.skip;
const PDF = Buffer.from('%PDF-1.4\n%fake but valid header\n');

d('tasks (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { hashPassword } = await import('../src/modules/auth/password.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>> & { subA2: string };
  const tok: Record<string, string> = {};
  const as = (w: string) => ({ Authorization: `Bearer ${tok[w]}` });
  const day = 86_400_000;
  const task = (o: Record<string, unknown> = {}) => ({
    title: 'Prepare robotics kit inventory', description: 'Count every kit', priority: 'HIGH',
    startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 3 * day).toISOString(), ...o,
  });
  const create = (who: string, assigneeIds: string[], o = {}) => request(app).post('/api/v1/tasks').set(as(who)).send(task({ assigneeIds, ...o }));
  const act = (who: string, aid: string, action: string, body: object = {}) => request(app).post(`/api/v1/assignments/${aid}/${action}`).set(as(who)).send(body);
  const events = async (taskId: string) => (await pool.query('select event from task_activity_logs where task_id = $1 order by id', [taskId])).rows.map((r) => r.event);

  beforeEach(async () => {
    await resetDb(pool);
    const s = await seed(pool);
    const subA2 = (await pool.query(
      `insert into users(organization_id, role, manager_id, email, status, password_hash) values ($1,'SUB_USER',$2,'a2@test.dev','ACTIVE',$3) returning id`,
      [s.org, s.empA, await hashPassword(PASSWORD)])).rows[0].id;
    await pool.query(`insert into employee_profiles(user_id, organization_id, employee_code, full_name, designation, joining_date) values ($1,$2,'a2','a2','Intern',current_date)`, [subA2, s.org]);
    ids = { ...s, subA2 };
    for (const [k, e] of [['admin', 'admin'], ['A', 'a'], ['B', 'b'], ['A1', 'a1'], ['A2', 'a2'], ['B1', 'b1']] as const)
      tok[k] = (await request(app).post('/api/v1/auth/login').send({ email: `${e}@test.dev`, password: PASSWORD })).body.data.accessToken;
  });
  afterAll(async () => { await pool.end(); });

  it('admin assigns one task to several employees; each is notified and the history is logged', async () => {
    const res = await create('admin', [ids.empA, ids.empB], { driveLinks: ['https://drive.google.com/file/d/abc/view'] });
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('PENDING');
    expect(res.body.data.assignments).toHaveLength(2);
    expect(res.body.data.attachment_count).toBe(1);
    const n = await pool.query(`select user_id from notifications where task_id = $1 and type = 'TASK_ASSIGNED'`, [res.body.data.id]);
    expect(n.rows.map((r) => r.user_id).sort()).toEqual([ids.empA, ids.empB].sort());
    expect(await events(res.body.data.id)).toEqual(['CREATED', 'ASSIGNED', 'NOTIFICATION_SENT', 'ASSIGNED', 'NOTIFICATION_SENT']);
  });

  it('assignment scope: admin → employees, employee → own active sub-users only', async () => {
    expect((await create('admin', [ids.subA1])).status).toBe(403);
    expect((await create('A', [ids.subB1])).status).toBe(403);
    expect((await create('A', [ids.empB])).status).toBe(403);
    expect((await create('A', [ids.invited])).status).toBe(403);
    expect((await create('A1', [ids.subA2])).status).toBe(403);
    expect((await create('A', [ids.subA1, ids.subA2])).status).toBe(201);
  });

  it('everyone can assign tasks to themselves; team members only to themselves', async () => {
    for (const [who, id] of [['admin', ids.admin], ['A', ids.empA], ['A1', ids.subA1]] as const) {
      expect((await create(who, [id])).status).toBe(201);
      const opts = (await request(app).get('/api/v1/tasks/options').set(as(who))).body.data.assignees;
      expect(opts[0]).toMatchObject({ id, is_self: true }); // "yourself" is listed first
    }
    expect((await request(app).get('/api/v1/tasks/options').set(as('A1'))).body.data.assignees).toHaveLength(1);
    expect((await create('A1', [ids.subA2 ?? ids.empA])).status).toBe(403);
    expect((await create('A1', [ids.subA1, ids.empA])).status).toBe(403);
    const mine = (await request(app).get('/api/v1/tasks/mine').set(as('A1'))).body.data;
    expect(mine.length).toBeGreaterThan(0);
  });

  it('employees (one level below admin) can assign to the admin, who then works the task like anyone else', async () => {
    expect((await create('A1', [ids.admin])).status).toBe(403); // sub-users cannot
    const opts = await request(app).get('/api/v1/tasks/options').set(as('A'));
    expect(opts.body.data.assignees.find((a: { id: string }) => a.id === ids.admin)).toMatchObject({ role: 'SUPER_ADMIN' });
    const res = await create('A', [ids.admin, ids.subA1]);
    expect(res.status).toBe(201);
    const mine = await request(app).get('/api/v1/tasks/mine').set(as('admin'));
    const row = mine.body.data.find((r: { task_id?: string; id: string }) => (r.task_id ?? r.id) === res.body.data.id) ?? mine.body.data[0];
    expect(row).toBeTruthy();
    const aid = res.body.data.assignments.find((a: { assignee_id: string }) => a.assignee_id === ids.admin).id;
    expect((await act('admin', aid, 'progress', { progress: 40 })).status).toBeLessThan(300);
    const n = await pool.query(`select count(*)::int as n from notifications where user_id = $1 and type = 'TASK_ASSIGNED'`, [ids.admin]);
    expect(n.rows[0].n).toBe(1);
  });

  it('validates dates (including disallowing backdated tasks) and Drive links', async () => {
    expect((await create('A', [ids.subA1], { startAt: new Date(Date.now() - 2 * day).toISOString() })).status).toBe(400);
    expect((await create('A', [ids.subA1], { startAt: new Date(Date.now() - 3 * day).toISOString(), deadlineAt: new Date(Date.now() - 2 * day).toISOString() })).status).toBe(400);
    expect((await create('A', [ids.subA1], { deadlineAt: new Date(Date.now() - 3 * day).toISOString() })).status).toBe(400);
    expect((await create('A', [ids.subA1], { driveLinks: ['https://evil.example/drive.google.com'] })).status).toBe(400);
    expect((await create('A', [ids.subA1], { driveLinks: ['http://drive.google.com/x'] })).status).toBe(400);
  });

  it('[spec 1/2] tasks are invisible across teams', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    for (const who of ['B', 'B1', 'A2']) expect((await request(app).get(`/api/v1/tasks/${t.id}`).set(as(who))).status).toBe(404);
    expect((await request(app).get(`/api/v1/tasks/${t.id}`).set(as('A1'))).status).toBe(200);
    expect((await request(app).get('/api/v1/tasks').set(as('B'))).body.meta.total).toBe(0);
    expect((await request(app).get('/api/v1/tasks/mine').set(as('A2'))).body.meta.total).toBe(0);
    const aid = t.assignments[0].id;
    expect((await act('B1', aid, 'progress', { progress: 50 })).status).toBe(404);
  });

  it('[spec 3] the admin can see an employee\'s task but cannot change it', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    const view = await request(app).get(`/api/v1/tasks/${t.id}`).set(as('admin'));
    expect(view.status).toBe(200);
    expect(view.body.data.can_manage).toBe(false);
    expect((await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('admin')).send({ title: 'Changed by admin' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/tasks/${t.id}`).set(as('admin'))).status).toBe(403);
    expect((await request(app).post(`/api/v1/tasks/${t.id}/reassign`).set(as('admin')).send({ fromAssigneeId: ids.subA1, toAssigneeId: ids.subA2 })).status).toBe(403);
    expect((await act('admin', t.assignments[0].id, 'progress', { progress: 90 })).status).toBe(404);
  });

  it('only the assignee can update acknowledgement, status and progress — not even the creator', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    const aid = t.assignments[0].id;
    for (const a of ['read', 'accept', 'start', 'complete']) expect((await act('A', aid, a)).status).toBe(404);
    expect((await act('A', aid, 'progress', { progress: 80 })).status).toBe(404);
  });

  it('runs the full workflow: unread → read → accepted → in progress → blocked → unblocked → completed', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    const aid = t.assignments[0].id;
    expect(t.assignments[0].ack).toBe('UNREAD');
    expect((await act('A1', aid, 'read')).body.data.ack).toBe('READ');
    expect((await act('A1', aid, 'accept')).body.data.ack).toBe('ACCEPTED');
    const started = (await act('A1', aid, 'start')).body.data;
    expect(started).toMatchObject({ status: 'IN_PROGRESS', progress: 1 });
    expect((await act('A1', aid, 'progress', { progress: 50 })).body.data.progress).toBe(50);
    expect((await act('A1', aid, 'block', { reason: '' })).status).toBe(400);
    expect((await act('A1', aid, 'block', { reason: 'Waiting for motor drivers' })).body.data).toMatchObject({ status: 'BLOCKED', block_reason: 'Waiting for motor drivers' });
    const blockedNotes = await pool.query(`select user_id from notifications where type = 'TASK_BLOCKED'`);
    expect(blockedNotes.rows.map((r) => r.user_id).sort()).toEqual([ids.admin, ids.empA].sort());
    expect((await request(app).get(`/api/v1/tasks/${t.id}`).set(as('A'))).body.data.status).toBe('BLOCKED');
    expect((await act('A1', aid, 'progress', { progress: 60 })).status).toBe(409);
    expect((await act('A1', aid, 'unblock')).body.data.status).toBe('IN_PROGRESS');
    const done = (await act('A1', aid, 'progress', { progress: 100 })).body.data;
    expect(done.status).toBe('COMPLETED');
    expect(done.completed_at).not.toBeNull();
    expect((await act('A1', aid, 'complete')).status).toBe(409);
    expect(await events(t.id)).toEqual(['CREATED', 'ASSIGNED', 'NOTIFICATION_SENT', 'READ', 'ACCEPTED', 'STARTED', 'PROGRESS_CHANGED', 'BLOCKED', 'UNBLOCKED', 'COMPLETED']);
    expect((await pool.query(`select count(*)::int as n from notifications where type = 'TASK_COMPLETED' and user_id = $1`, [ids.empA])).rows[0].n).toBe(1);
  });

  it('overdue is computed, never stored; a late completion is not overdue but is marked late', async () => {
    const created = (await create('A', [ids.subA1])).body.data;
    await pool.query(`update tasks set start_at = $2, deadline_at = $3 where id = $1`, [created.id, new Date(Date.now() - 5 * day), new Date(Date.now() - day)]);
    const t = (await request(app).get(`/api/v1/tasks/${created.id}`).set(as('A'))).body.data;
    expect(t.is_overdue).toBe(true);
    const mine = await request(app).get('/api/v1/tasks/mine?bucket=overdue').set(as('A1'));
    expect(mine.body.data.map((r: { id: string }) => r.id)).toEqual([t.id]);
    expect(mine.body.meta.counts.overdue).toBe(1);
    expect((await request(app).get('/api/v1/tasks?overdue=true').set(as('A'))).body.meta.total).toBe(1);
    await act('A1', t.assignments[0].id, 'complete');
    const after = (await request(app).get(`/api/v1/tasks/${t.id}`).set(as('A'))).body.data;
    expect(after.is_overdue).toBe(false);
    expect(after.assignments[0].completed_late).toBe(true);
    // Existing tasks with older dates remain editable for details like title without changing dates.
    expect((await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('A')).send({ title: 'Updated overdue title', startAt: after.start_at, deadlineAt: after.deadline_at })).status).toBe(200);
    // Moving a date into the past is still rejected.
    expect((await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('A')).send({ deadlineAt: new Date(Date.now() - 2 * day).toISOString() })).status).toBe(400);
  });

  it('reassignment keeps history and moves the work', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    await act('A1', t.assignments[0].id, 'start');
    const r = await request(app).post(`/api/v1/tasks/${t.id}/reassign`).set(as('A')).send({ fromAssigneeId: ids.subA1, toAssigneeId: ids.subA2 });
    expect(r.status).toBe(200);
    expect(r.body.data.assignments.map((a: { assignee_id: string }) => a.assignee_id)).toEqual([ids.subA2]);
    expect((await request(app).get('/api/v1/tasks/mine').set(as('A1'))).body.meta.total).toBe(0);
    expect((await request(app).get('/api/v1/tasks/mine').set(as('A2'))).body.meta.total).toBe(1);
    expect((await act('A1', t.assignments[0].id, 'progress', { progress: 20 })).status).toBe(404);
    expect(await events(t.id)).toContain('REASSIGNED');
    expect((await request(app).post(`/api/v1/tasks/${t.id}/reassign`).set(as('A')).send({ fromAssigneeId: ids.subA2, toAssigneeId: ids.subB1 })).status).toBe(403);
  });

  it('creator can edit details; assignees are told about deadline changes', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    const nd = new Date(Date.now() + 10 * day).toISOString();
    const r = await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('A')).send({ deadlineAt: nd, priority: 'URGENT' });
    expect(r.body.data.priority).toBe('URGENT');
    expect(await events(t.id)).toContain('UPDATED');
    expect((await pool.query(`select count(*)::int as n from notifications where type = 'TASK_UPDATED' and user_id = $1`, [ids.subA1])).rows[0].n).toBe(1);
    expect((await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('A')).send({ deadlineAt: new Date(Date.now() - 9 * day).toISOString() })).status).toBe(400);
    expect((await request(app).patch(`/api/v1/tasks/${t.id}`).set(as('A1')).send({ title: 'Mine now' })).status).toBe(403);
  });

  it('soft delete hides the task from everyone but keeps the record', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    expect((await request(app).delete(`/api/v1/tasks/${t.id}`).set(as('A'))).status).toBe(204);
    expect((await request(app).get(`/api/v1/tasks/${t.id}`).set(as('A1'))).status).toBe(404);
    expect((await request(app).get('/api/v1/tasks/mine').set(as('A1'))).body.meta.total).toBe(0);
    expect((await pool.query('select deleted_at from tasks where id = $1', [t.id])).rows[0].deleted_at).not.toBeNull();
  });

  it('[spec 5] attachments: validated on upload; signed links only for people who can see the task', async () => {
    const t = (await create('A', [ids.subA1])).body.data;
    const up = (who: string, buf: Buffer, name: string) => request(app).post(`/api/v1/tasks/${t.id}/attachments`).set(as(who)).attach('files', buf, name);
    expect((await up('A', PDF, 'Kit list.pdf')).status).toBe(201);
    expect((await up('A', Buffer.from('MZ...'), 'setup.exe')).body.error.message).toMatch(/isn't allowed/);
    expect((await up('A', Buffer.from('hello'), 'fake.pdf')).body.error.message).toMatch(/doesn't look like a real/);
    expect((await up('A1', PDF, 'mine.pdf')).status).toBe(403);
    const detail = (await request(app).get(`/api/v1/tasks/${t.id}`).set(as('A1'))).body.data;
    const file = detail.attachments.find((f: { kind: string }) => f.kind === 'FILE');
    expect(file.file_name).toBe('Kit list.pdf');
    const url = `/api/v1/tasks/${t.id}/attachments/${file.id}/url`;
    expect((await request(app).get(url).set(as('A1'))).body.data.url).toMatch(/^https:\/\/storage\.test/);
    expect((await request(app).get(url).set(as('admin'))).status).toBe(200);
    expect((await request(app).get(url).set(as('B1'))).status).toBe(404);
    expect((await request(app).get(url).set(as('B'))).status).toBe(404);
    expect((await request(app).get(url)).status).toBe(401);
    expect(JSON.stringify(detail)).not.toMatch(/storage_path|tasks\//);
  });

  it('finds tasks by number or title', async () => {
    const t = (await create('A', [ids.subA1], { title: 'Calibrate line follower' })).body.data;
    expect((await request(app).get(`/api/v1/tasks?search=OF-${t.task_number}`).set(as('A'))).body.data[0].id).toBe(t.id);
    expect((await request(app).get('/api/v1/tasks?search=line%20foll').set(as('A'))).body.meta.total).toBe(1);
    expect((await request(app).get('/api/v1/tasks?view=all').set(as('admin'))).body.meta.total).toBe(1);
  });
});
