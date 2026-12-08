import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';
const d = TEST_DB ? describe : describe.skip;

d('analytics, reports, calendar, search (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tok: Record<string, string> = {};
  const as = (w: string) => ({ Authorization: `Bearer ${tok[w]}` });

  // Month under test: the previous calendar month, in IST.
  const now = new Date();
  const M = { year: now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear(), month: now.getMonth() === 0 ? 12 : now.getMonth() };
  const ms = new Date(Date.UTC(M.year, M.month - 1, 1) - 5.5 * 3_600_000); // 00:00 IST on the 1st
  const day = 86_400_000;
  const at = (d: number) => new Date(ms.getTime() + d * day); // d days after the month starts (negative = before)
  const monthQ = `year=${M.year}&month=${M.month}`;

  /** Inserts one task + assignment with exact history. */
  async function hist(o: { who: string; assigned: number; deadline: number; started?: number; completed?: number; events?: [string, number][]; title?: string }) {
    const t = (await pool.query(
      `insert into tasks(organization_id, title, start_at, deadline_at, created_by, created_at) values ($1,$2,$3,$4,$5,$3) returning id`,
      [ids.org, o.title ?? 'History task', at(o.assigned), at(o.deadline), ids.empA],
    )).rows[0].id;
    const done = o.completed !== undefined;
    const a = (await pool.query(
      `insert into task_assignments(task_id, assignee_id, assigned_by, assigned_at, started_at, completed_at, status, progress, block_reason)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [t, o.who, ids.empA, at(o.assigned), o.started !== undefined ? at(o.started) : done ? at(o.completed!) : null, done ? at(o.completed!) : null,
       done ? 'COMPLETED' : o.events?.at(-1)?.[0] === 'BLOCKED' ? 'BLOCKED' : o.started !== undefined ? 'IN_PROGRESS' : 'PENDING', done ? 100 : 10,
       o.events?.at(-1)?.[0] === 'BLOCKED' ? 'Waiting for parts' : null],
    )).rows[0].id;
    for (const [ev, when] of o.events ?? [])
      await pool.query(`insert into task_activity_logs(task_id, assignment_id, actor_id, event, created_at, to_value) values ($1,$2,$3,$4,$5,$6)`,
        [t, a, o.who, ev, at(when), ev === 'BLOCKED' ? JSON.stringify({ reason: 'x' }) : null]);
    return { t, a };
  }

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin'], ['A', 'a'], ['B', 'b'], ['A1', 'a1']] as const)
      tok[k] = (await request(app).post('/api/v1/auth/login').send({ email: `${e}@test.dev`, password: PASSWORD })).body.data.accessToken;
    const A1 = ids.subA1;
    await hist({ who: A1, assigned: 2, deadline: 10, completed: 8 });                         // a: assigned in M, done on time
    await hist({ who: A1, assigned: -10, deadline: 3, completed: 5 });                        // b: carried forward, done late in M
    await hist({ who: A1, assigned: -20, deadline: -5, completed: -3 });                      // c: finished before M → excluded
    await hist({ who: A1, assigned: 3, deadline: 12, started: 4 });                           // d: in progress, overdue at month end
    await hist({ who: A1, assigned: 5, deadline: 60, started: 6, events: [['BLOCKED', 7]] }); // e: blocked at month end
    await hist({ who: A1, assigned: 5, deadline: 60, started: 6, events: [['BLOCKED', 7], ['UNBLOCKED', 9]] }); // f: unblocked → in progress
    await hist({ who: A1, assigned: 40, deadline: 60 });                                      // g: assigned after M → excluded
    await hist({ who: A1, assigned: 6, deadline: 60, started: 35, completed: 36 });           // h: done after M → pending at M's end
  });
  afterAll(async () => { await pool.end(); });

  it('computes every metric from history exactly as documented', async () => {
    const r = (await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('admin'))).body.data;
    const a1 = r.people.find((p: { id: string }) => p.id === ids.subA1);
    expect(a1).toMatchObject({
      workload: 6, assigned: 5, carried: 1, completed: 2, on_time: 1, late: 1,
      open: 4, blocked: 1, in_progress: 2, pending: 1, overdue: 1,
      completion_rate: 33.3, on_time_rate: 50,
    });
    // a: 6 days, b: 15 days → mean 10.5 days = 252 h
    expect(a1.avg_completion_hours).toBe(252);
    expect(r.period).toMatchObject({ current: false, label: expect.stringContaining(String(M.year)) });
    expect(r.totals.workload).toBe(6);
    expect(r.teams).toEqual([expect.objectContaining({ id: ids.empA, workload: 6, completed: 2 })]);
    expect(r.trend).toHaveLength(12);
  });

  it('keeps history after someone is deactivated or removed', async () => {
    await pool.query(`update users set status = 'DEACTIVATED', deleted_at = now() where id = $1`, [ids.subA1]);
    const r = (await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('admin'))).body.data;
    expect(r.people.find((p: { id: string }) => p.id === ids.subA1)).toMatchObject({ workload: 6, deleted: true });
  });

  it('ranks only people with enough work, and never ranks by volume alone', async () => {
    const r = (await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('admin'))).body.data;
    expect(r.ranking).toEqual([expect.objectContaining({ rank: 1, id: ids.subA1, completion_rate: 33.3 })]);
    expect(r.minWorkloadForRanking).toBe(3);
  });

  it('employees see only their own team; sub-users have no access; future months are refused', async () => {
    const a = (await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('A'))).body.data;
    expect(a.people.map((p: { id: string }) => p.id)).toContain(ids.subA1);
    expect(a.people.every((p: { manager_id: string }) => p.manager_id === ids.empA)).toBe(true);
    const b = (await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('B'))).body.data;
    expect(b.people.map((p: { id: string }) => p.id)).not.toContain(ids.subA1);
    expect(b.totals.workload).toBe(0);
    expect((await request(app).get(`/api/v1/analytics/monthly?${monthQ}&userId=${ids.subA1}`).set(as('B'))).body.data.people).toEqual([]);
    expect((await request(app).get(`/api/v1/analytics/monthly?${monthQ}`).set(as('A1'))).status).toBe(403);
    expect((await request(app).get(`/api/v1/analytics/monthly?year=${now.getFullYear() + 1}&month=1`).set(as('admin'))).status).toBe(400);
  });

  it('CSV export: Excel-friendly, formula-safe, audited', async () => {
    await pool.query(`update employee_profiles set full_name = '=HYPERLINK("http://evil")' where user_id = $1`, [ids.subA1]);
    const r = await request(app).get(`/api/v1/analytics/monthly.csv?${monthQ}`).set(as('admin'));
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="OfficeFlow-performance-\d{4}-\d{2}\.csv"/);
    expect(r.text.charCodeAt(0)).toBe(0xfeff);
    expect(r.text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(r.text).toContain('Workload,Assigned in month,Carried forward,Completed');
    expect((await pool.query(`select count(*)::int as n from audit_logs where action = 'REPORT_EXPORTED'`)).rows[0].n).toBe(1);
  });

  it('PDF export is a real PDF', async () => {
    const r = await request(app).get(`/api/v1/analytics/monthly.pdf?${monthQ}`).set(as('admin')).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((r.body as Buffer).length).toBeGreaterThan(1500);
  });

  it('calendar shows starts, deadlines and completions in range, scoped to what the caller may see', async () => {
    const range = `from=${at(0).toISOString()}&to=${at(31).toISOString()}`;
    const admin = (await request(app).get(`/api/v1/calendar?${range}`).set(as('admin'))).body.data;
    expect(admin.length).toBe(6); // a, b(deadline+completion), d, e, f, h — not c or g
    expect((await request(app).get(`/api/v1/calendar?${range}`).set(as('A1'))).body.data.length).toBe(6);
    expect((await request(app).get(`/api/v1/calendar?${range}`).set(as('B'))).body.data.length).toBe(0);
    expect((await request(app).get(`/api/v1/calendar?from=${at(0).toISOString()}&to=${at(200).toISOString()}`).set(as('admin'))).status).toBe(400);
    const people = (await request(app).get('/api/v1/calendar/people').set(as('A'))).body.data.map((p: { id: string }) => p.id);
    expect(people).toEqual(expect.arrayContaining([ids.empA, ids.subA1]));
    expect(people).not.toContain(ids.subB1);
  });

  it('global search respects scope', async () => {
    const t = (await request(app).post('/api/v1/tasks').set(as('A')).send({ title: 'Calibrate rover sensors', startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + day).toISOString(), assigneeIds: [ids.subA1] })).body.data;
    expect((await request(app).get('/api/v1/search?q=a1').set(as('admin'))).body.data.people.map((p: { id: string }) => p.id)).toContain(ids.subA1);
    expect((await request(app).get('/api/v1/search?q=a1').set(as('B'))).body.data.people).toEqual([]);
    expect((await request(app).get('/api/v1/search?q=rover').set(as('A1'))).body.data.tasks[0].id).toBe(t.id);
    expect((await request(app).get('/api/v1/search?q=rover').set(as('B'))).body.data.tasks).toEqual([]);
    expect((await request(app).get(`/api/v1/search?q=OF-${t.task_number}`).set(as('A'))).body.data.tasks[0].id).toBe(t.id);
    expect((await request(app).get('/api/v1/search?q=a').set(as('A'))).status).toBe(400);
  });

  it('All Tasks can filter by creation month', async () => {
    const r = await request(app).get(`/api/v1/tasks?view=all&createdFrom=${at(0).toISOString()}&createdTo=${at(31).toISOString()}`).set(as('admin'));
    expect(r.body.meta.total).toBe(5); // a, d, e, f, h were created in M
  });
});
