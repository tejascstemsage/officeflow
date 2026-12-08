import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';
const d = TEST_DB ? describe : describe.skip;

d('audit log (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tok: Record<string, string> = {};
  const as = (w: string) => ({ Authorization: `Bearer ${tok[w]}` });

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin'], ['A', 'a']] as const)
      tok[k] = (await request(app).post('/api/v1/auth/login').send({ email: `${e}@test.dev`, password: PASSWORD })).body.data.accessToken;
  });
  afterAll(async () => { await pool.end(); });

  it('admins can read and filter the trail; changes carry before/after values and a readable label', async () => {
    await request(app).patch(`/api/v1/users/${ids.subA1}`).set(as('A')).send({ designation: 'Lead Intern' });
    const all = await request(app).get('/api/v1/audit-logs').set(as('admin'));
    expect(all.status).toBe(200);
    expect(all.body.data.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['LOGIN', 'USER_UPDATED']));
    const upd = (await request(app).get(`/api/v1/audit-logs?action=USER_UPDATED&actorId=${ids.empA}`).set(as('admin'))).body.data;
    expect(upd).toHaveLength(1);
    expect(upd[0]).toMatchObject({ actor_name: 'a', entity_label: 'a1' });
    expect(upd[0].previous_value.designation).toBe('Tester');
    expect(upd[0].new_value.designation).toBe('Lead Intern');
    const opts = (await request(app).get('/api/v1/audit-logs/options').set(as('admin'))).body.data;
    expect(opts.actions).toContain('USER_UPDATED');
  });

  it('is admin-only, read-only and append-only', async () => {
    expect((await request(app).get('/api/v1/audit-logs').set(as('A'))).status).toBe(403);
    expect((await request(app).delete('/api/v1/audit-logs').set(as('admin'))).status).toBe(404);
    await expect(pool.query('delete from audit_logs')).rejects.toThrow(/append-only/);
  });
});
