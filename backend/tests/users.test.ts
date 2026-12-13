import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

const d = TEST_DB ? describe : describe.skip;

d('people management (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tokens: Record<string, string> = {};

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const signIn = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken as string;
  const person = (o: Record<string, unknown> = {}) => ({
    fullName: 'Riya Patil', employeeCode: `E-${Math.random().toString(36).slice(2, 8)}`, designation: 'Trainer',
    email: `e${Math.random().toString(36).slice(2, 8)}@test.dev`,
    whatsappNumber: '+91 98765 43210', joiningDate: '2026-11-01', role: 'SUB_USER', ...o,
  });

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin@test.dev'], ['A', 'a@test.dev'], ['B', 'b@test.dev'], ['A1', 'a1@test.dev']] as const) tokens[k] = await signIn(e);
  });
  afterAll(async () => { await pool.end(); });

  it('admin sees the whole directory (excluding the admin account itself)', async () => {
    const res = await request(app).get('/api/v1/users?pageSize=50').set(as('admin'));
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(6);
    expect(res.body.data.every((u: { role: string }) => u.role !== 'SUPER_ADMIN')).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/password_hash|token_version/);
  });

  it('[spec 1] an employee only ever sees their own team, even when asking for another', async () => {
    const res = await request(app).get(`/api/v1/users?managerId=${ids.empB}`).set(as('A'));
    const people = res.body.data.map((u: { id: string }) => u.id).sort();
    expect(people).toEqual([ids.subA1, ids.invited].sort());
  });

  it('[spec 1/2] cross-team profiles are invisible (404) and untouchable', async () => {
    expect((await request(app).get(`/api/v1/users/${ids.subB1}`).set(as('A'))).status).toBe(404);
    expect((await request(app).patch(`/api/v1/users/${ids.subB1}`).set(as('A')).send({ designation: 'Hacked' })).status).toBe(404);
    expect((await request(app).post(`/api/v1/users/${ids.subB1}/deactivate`).set(as('A'))).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${ids.empA}`).set(as('A1'))).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${ids.subA1}`).set(as('A1'))).status).toBe(200);
    expect((await request(app).get('/api/v1/users').set(as('A1'))).status).toBe(403);
  });

  it('[spec 4] employees create sub-users only under themselves', async () => {
    const ok = await request(app).post('/api/v1/users').set(as('A')).send(person({ managerId: ids.empB }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.user.manager_id).toBe(ids.empA); // client-supplied managerId ignored
    expect(ok.body.data.user.status).toBe('INVITED');
    expect(ok.body.data.inviteUrl).toMatch(/\/activate\?token=/); // email disabled in tests → link returned
    expect((await request(app).post('/api/v1/users').set(as('A')).send(person({ role: 'EMPLOYEE' }))).status).toBe(403);
    expect((await request(app).post('/api/v1/users').set(as('A1')).send(person())).status).toBe(403);
  });

  it('[spec 7] nobody can create an admin or promote via update', async () => {
    expect((await request(app).post('/api/v1/users').set(as('admin')).send(person({ role: 'SUPER_ADMIN' }))).status).toBe(400);
    const res = await request(app).patch(`/api/v1/users/${ids.subA1}`).set(as('A')).send({ role: 'SUPER_ADMIN', designation: 'Lead' });
    expect(res.status).toBe(200);
    expect((await pool.query('select role from users where id = $1', [ids.subA1])).rows[0].role).toBe('SUB_USER');
  });

  it('admin creates employees and sub-users under an active employee', async () => {
    const emp = await request(app).post('/api/v1/users').set(as('admin')).send(person({ role: 'EMPLOYEE' }));
    expect(emp.status).toBe(201);
    expect(emp.body.data.user.manager_id).toBe(ids.admin);
    expect((await request(app).post('/api/v1/users').set(as('admin')).send(person({ managerId: ids.subA1 }))).status).toBe(400);
    expect((await request(app).post('/api/v1/users').set(as('admin')).send(person({ managerId: ids.empB }))).status).toBe(201);
  });

  it('duplicate employee IDs and emails give clear 409 messages', async () => {
    const p = person();
    expect((await request(app).post('/api/v1/users').set(as('A')).send(p)).status).toBe(201);
    const dup = await request(app).post('/api/v1/users').set(as('A')).send({ ...person(), employeeCode: p.employeeCode.toLowerCase() });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toBe('That employee ID is already in use');
    expect((await request(app).post('/api/v1/users').set(as('A')).send({ ...person(), email: p.email })).body.error.message).toBe('That email is already in use');
  });

  it('validates input with field-level messages', async () => {
    const res = await request(app).post('/api/v1/users').set(as('A')).send(person({ whatsappNumber: '123', fullName: '' }));
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.details.fieldErrors)).toEqual(expect.arrayContaining(['whatsappNumber', 'fullName']));
  });

  it('only admins move team members between employees', async () => {
    expect((await request(app).patch(`/api/v1/users/${ids.subA1}`).set(as('A')).send({ managerId: ids.empB })).status).toBe(403);
    expect((await request(app).patch(`/api/v1/users/${ids.subA1}`).set(as('admin')).send({ managerId: ids.empB })).status).toBe(200);
    expect((await request(app).get(`/api/v1/users/${ids.subA1}`).set(as('A'))).status).toBe(404);
  });

  it('[spec 6] deactivation blocks leaders with active teams, and is instant for the person', async () => {
    expect((await request(app).post(`/api/v1/users/${ids.empA}/deactivate`).set(as('admin'))).status).toBe(409);
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/deactivate`).set(as('A'))).body.data.status).toBe('DEACTIVATED');
    expect((await request(app).get('/api/v1/me').set(as('A1'))).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/login').send({ email: 'a1@test.dev', password: PASSWORD })).status).toBe(403);
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/activate`).set(as('A'))).body.data.status).toBe('ACTIVE');
    expect((await request(app).post(`/api/v1/users/${ids.invited}/activate`).set(as('A'))).body.data.status).toBe('INVITED');
  });

  it('nobody can deactivate or delete themselves through management routes', async () => {
    expect((await request(app).post(`/api/v1/users/${ids.admin}/deactivate`).set(as('admin'))).status).toBe(403);
    expect((await request(app).post(`/api/v1/users/${ids.empA}/deactivate`).set(as('A'))).status).toBe(403);
  });

  it('invites can be resent; reset links only go to active accounts', async () => {
    const r = await request(app).post(`/api/v1/users/${ids.invited}/resend-invite`).set(as('A'));
    expect(r.body.data.inviteUrl).toMatch(/activate/);
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/resend-invite`).set(as('A'))).status).toBe(409);
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/send-password-reset`).set(as('A'))).body.data.resetUrl).toMatch(/reset-password/);
  });

  it('interns and consultants can be converted to employees by the admin', async () => {
    await pool.query(`update employee_profiles set employment_type = 'INTERN' where user_id = $1`, [ids.subA1]);
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/convert`).set(as('A')).send({})).status).toBe(403);
    // employment type only: stays in the same team
    let r = await request(app).post(`/api/v1/users/${ids.subA1}/convert`).set(as('admin')).send({ employmentType: 'FULL_TIME', designation: 'Robotics Trainer' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ employment_type: 'FULL_TIME', designation: 'Robotics Trainer', role: 'SUB_USER', manager_id: ids.empA });
    expect((await request(app).post(`/api/v1/users/${ids.subA1}/convert`).set(as('admin')).send({})).status).toBe(400); // already an employee

    // consultant in a team → promoted to Employee (leaves the team, reports to admin)
    await pool.query(`update employee_profiles set employment_type = 'CONSULTANT' where user_id = $1`, [ids.subA1]);
    r = await request(app).post(`/api/v1/users/${ids.subA1}/convert`).set(as('admin')).send({ makeEmployee: true });
    expect(r.body.data, JSON.stringify(r.body)).toMatchObject({ employment_type: 'FULL_TIME', role: 'EMPLOYEE', manager_id: ids.admin });
    const log = (await pool.query(`select previous_value, new_value from audit_logs where action = 'USER_CONVERTED' order by created_at desc limit 1`)).rows[0];
    expect(log.previous_value).toMatchObject({ employment_type: 'CONSULTANT', role: 'SUB_USER' });
    expect(log.new_value).toMatchObject({ role: 'EMPLOYEE' });
  });

  it('consultant is an employment type', async () => {
    const r = await request(app).post('/api/v1/users').set(as('admin')).send(person({ email: 'c@test.dev', employeeCode: 'c1', employmentType: 'CONSULTANT', role: 'EMPLOYEE' }));
    expect(r.status).toBe(201);
    expect(r.body.data.user?.employment_type ?? r.body.data.employment_type).toBe('CONSULTANT');
  });

  it('delete removes the person and their data permanently, so the same email and ID can be added again', async () => {
    const t = (await request(app).post('/api/v1/tasks').set(as('A')).send({ title: 'Kit audit', startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeIds: [ids.subA1] })).body.data;
    expect((await request(app).delete(`/api/v1/users/${ids.subA1}`).set(as('A'))).status).toBe(403);
    expect((await request(app).delete(`/api/v1/users/${ids.empA}`).set(as('admin'))).status).toBe(409); // still has a team
    expect((await request(app).delete(`/api/v1/users/${ids.subA1}`).set(as('admin'))).status).toBe(204);
    for (const [sql, n] of [
      ['select count(*)::int as n from users where id = $1', 0],
      ['select count(*)::int as n from employee_profiles where user_id = $1', 0],
      ['select count(*)::int as n from notifications where user_id = $1', 0],
      ['select count(*)::int as n from task_assignments where assignee_id = $1', 0],
    ] as const) expect((await pool.query(sql, [ids.subA1])).rows[0].n).toBe(n);
    expect((await pool.query('select count(*)::int as n from tasks where id = $1', [t.id])).rows[0].n).toBe(0); // its only assignee is gone
    const log = (await pool.query(`select previous_value from audit_logs where action = 'USER_DELETED'`)).rows[0];
    expect(log.previous_value.full_name).toBe('a1');
    const again = await request(app).post('/api/v1/users').set(as('A')).send(person({ email: 'a1@test.dev', employeeCode: 'a1' }));
    expect(again.status).toBe(201);
  });

  it('deleting a leader also removes the tasks they created', async () => {
    await pool.query(`update users set manager_id = $1 where id = $2`, [ids.empB, ids.subA1]);
    await pool.query(`delete from users where id = $1`, [ids.invited]);
    const t = (await request(app).post('/api/v1/tasks').set(as('admin')).send({ title: 'Lead task', startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeIds: [ids.empA, ids.empB] })).body.data;
    expect((await request(app).delete(`/api/v1/users/${ids.empA}`).set(as('admin'))).status).toBe(204);
    const left = (await pool.query('select assignee_id from task_assignments where task_id = $1', [t.id])).rows.map((r) => r.assignee_id);
    expect(left).toEqual([ids.empB]); // shared task survives for the other assignee
  });

  it('search finds people by name, ID and designation, and escapes wildcards', async () => {
    await pool.query("update employee_profiles set designation = 'Robotics Lead' where user_id = $1", [ids.empB]);
    expect((await request(app).get('/api/v1/users?search=robot').set(as('admin'))).body.data.map((u: { id: string }) => u.id)).toEqual([ids.empB]);
    expect((await request(app).get('/api/v1/users?search=50%25_').set(as('admin'))).body.meta.total).toBe(0);
  });

  it('every change is audited with before/after values', async () => {
    await request(app).patch(`/api/v1/users/${ids.subA1}`).set(as('A')).send({ designation: 'Senior Trainer' });
    const { rows } = await pool.query(`select previous_value, new_value from audit_logs where action = 'USER_UPDATED'`);
    expect(rows[0].previous_value.designation).toBe('Tester');
    expect(rows[0].new_value.designation).toBe('Senior Trainer');
  });


  it('avatar upload is refused cleanly when storage is not configured', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const res = await request(app).post(`/api/v1/users/${ids.empA}/avatar`).set(as('A')).attach('file', png, 'me.png');
    expect(res.status).toBe(503);
    const bad = await request(app).post(`/api/v1/users/${ids.empA}/avatar`).set(as('A')).attach('file', Buffer.from('<svg/>'), 'x.png');
    expect([400, 503]).toContain(bad.status);
  });
});
