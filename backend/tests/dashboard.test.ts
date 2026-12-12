import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';
const d = TEST_DB ? describe : describe.skip;

d('dashboards & inspection (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tok: Record<string, string> = {};
  const as = (w: string) => ({ Authorization: `Bearer ${tok[w]}` });
  const day = 86_400_000;
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  const mk = async (who: string, assignee: string, o: Record<string, unknown>) =>
    (await request(app).post('/api/v1/tasks').set(as(who)).send({ title: 'Task ' + Math.random(), startAt: iso(0), deadlineAt: iso(3 * day), assigneeIds: [assignee], ...o })).body.data;
  const act = (who: string, aid: string, a: string, body = {}) => request(app).post(`/api/v1/assignments/${aid}/${a}`).set(as(who)).send(body);

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin'], ['A', 'a'], ['B', 'b'], ['A1', 'a1'], ['B1', 'b1']] as const)
      tok[k] = (await request(app).post('/api/v1/auth/login').send({ email: `${e}@test.dev`, password: PASSWORD })).body.data.accessToken;
    // Known fixture:
    // t1 admin→A completed on time (URGENT) · t2 admin→A overdue, pending (HIGH)
    // t3 admin→B blocked (MEDIUM) · t4 A→A1 completed late (LOW)
    const t1 = await mk('admin', ids.empA, { priority: 'URGENT' });
    await act('A', t1.assignments[0].id, 'complete');
    const t2 = await mk('admin', ids.empA, { priority: 'HIGH' });
    await pool.query(`update tasks set start_at = $2, deadline_at = $3 where id = $1`, [t2.id, new Date(Date.now() - 10 * day), new Date(Date.now() - 2 * day)]);
    const t3 = await mk('admin', ids.empB, { priority: 'MEDIUM' });
    await act('B', t3.assignments[0].id, 'block', { reason: 'Waiting for parts' });
    const t4 = await mk('A', ids.subA1, { priority: 'LOW' });
    await pool.query(`update tasks set start_at = $2, deadline_at = $3 where id = $1`, [t4.id, new Date(Date.now() - 10 * day), new Date(Date.now() - day)]);
    await act('A1', t4.assignments[0].id, 'complete');
  });
  afterAll(async () => { await pool.end(); });

  it('admin totals are exact and never double count', async () => {
    const r = await request(app).get('/api/v1/dashboard/admin').set(as('admin'));
    expect(r.status).toBe(200);
    expect(r.body.data.people).toEqual({ employees: 2, sub_users: 3 }); // invited counts; deactivated doesn't
    expect(r.body.data.totals).toMatchObject({ total: 4, pending: 1, in_progress: 0, blocked: 1, completed: 2, overdue: 1, completed_on_time: 1, completed_late: 1, completion_rate: 50, on_time_rate: 50 });
    expect(r.body.data.priority).toEqual([{ priority: 'URGENT', count: 1 }, { priority: 'HIGH', count: 1 }, { priority: 'MEDIUM', count: 1 }, { priority: 'LOW', count: 1 }]);
    const a = r.body.data.employees.find((e: { id: string }) => e.id === ids.empA);
    expect(a.own).toMatchObject({ total: 2, completed: 1, overdue: 1, completion_rate: 50 });
    expect(a.team).toMatchObject({ total: 1, completed: 1, completed_late: 1, completion_rate: 100 });
    const thisMonth = r.body.data.trend.at(-1);
    expect(r.body.data.trend).toHaveLength(6);
    expect(thisMonth).toMatchObject({ assigned: 4, completed: 2, blocked: 1 });
  });

  it('a late completion is never counted as overdue', async () => {
    const r = await request(app).get('/api/v1/dashboard/admin').set(as('admin'));
    const a = r.body.data.employees.find((e: { id: string }) => e.id === ids.empA);
    expect(a.team.overdue).toBe(0);
    expect(a.team.completed_late).toBe(1);
  });

  it('filters by employee (their own work plus their team) and by date', async () => {
    const byA = await request(app).get(`/api/v1/dashboard/admin?employeeId=${ids.empA}`).set(as('admin'));
    expect(byA.body.data.totals.total).toBe(3);
    expect(byA.body.data.employees).toHaveLength(1);
    const future = await request(app).get(`/api/v1/dashboard/admin?from=${iso(day)}`).set(as('admin'));
    expect(future.body.data.totals.total).toBe(0);
    expect(future.body.data.totals.completion_rate).toBeNull();
  });

  it('personal dashboards show only the caller\'s own numbers; employees also get their team', async () => {
    const a1 = (await request(app).get('/api/v1/dashboard/me').set(as('A1'))).body.data;
    expect(a1.my).toMatchObject({ total: 1, completed: 1 });
    expect(a1.team).toBeNull();
    const a = (await request(app).get('/api/v1/dashboard/me').set(as('A'))).body.data;
    expect(a.my).toMatchObject({ total: 2, overdue: 1 });
    expect(a.team.totals.total).toBe(1);
    expect(a.team.members.map((m: { id: string }) => m.id).sort()).toEqual([ids.subA1, ids.invited].sort());
    expect(a.upcoming.length).toBe(1); // the overdue one (the completed one is excluded)
    expect(a.notifications.length).toBeGreaterThan(0);
  });

  it('team performance is employee-only and scoped to their own team', async () => {
    const r = await request(app).get('/api/v1/dashboard/team').set(as('A'));
    expect(r.body.data.totals.total).toBe(1);
    expect((await request(app).get('/api/v1/dashboard/team').set(as('admin'))).status).toBe(403);
    expect((await request(app).get('/api/v1/dashboard/admin').set(as('A'))).status).toBe(403);
  });

  it('person overview follows the hierarchy', async () => {
    expect((await request(app).get(`/api/v1/dashboard/person/${ids.subA1}`).set(as('A'))).body.data.counts.total).toBe(1);
    expect((await request(app).get(`/api/v1/dashboard/person/${ids.subA1}`).set(as('B'))).status).toBe(404);
    expect((await request(app).get(`/api/v1/dashboard/person/${ids.subA1}`).set(as('A1'))).status).toBe(200);
    expect((await request(app).get(`/api/v1/dashboard/person/${ids.empA}`).set(as('A1'))).status).toBe(404);
  });

  it('[spec 3/13] inspection shows the full hierarchy to the admin, read-only, and to nobody else', async () => {
    const list = await request(app).get('/api/v1/inspect/employees').set(as('admin'));
    const a = list.body.data.find((e: { id: string }) => e.id === ids.empA);
    expect(a.own.total).toBe(2);
    expect(a.team.total).toBe(1);
    const view = (await request(app).get(`/api/v1/inspect/employees/${ids.empA}`).set(as('admin'))).body.data;
    expect(view.members.find((m: { id: string }) => m.id === ids.subA1).counts.completed).toBe(1);
    expect(view.activity.length).toBeGreaterThan(0);
    const team = await request(app).get(`/api/v1/inspect/employees/${ids.empA}/tasks?scope=team&memberId=${ids.subA1}`).set(as('admin'));
    expect(team.body.meta.total).toBe(1);
    expect(team.body.data[0].completed_late).toBe(true);
    for (const m of ['post', 'patch', 'put', 'delete'] as const) {
      const r = await request(app)[m](`/api/v1/inspect/employees/${ids.empA}`).set(as('admin')).send({ designation: 'x' });
      expect(r.status).toBe(405);
      expect(r.body.error.code).toBe('READ_ONLY');
    }
    expect((await request(app).get('/api/v1/inspect/employees').set(as('A'))).status).toBe(403);
    expect((await request(app).get(`/api/v1/inspect/employees/${ids.subA1}`).set(as('admin'))).status).toBe(404);
  });
});
