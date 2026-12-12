import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) {
  process.env.DATABASE_URL = TEST_DB;
  process.env.DATABASE_SSL = 'false';
}
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

const d = TEST_DB ? describe : describe.skip;

d('auth (integration, real Postgres)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { issueActionToken } = await import('../src/modules/auth/actionTokens.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;

  const login = (email: string, password = PASSWORD) => request(app).post('/api/v1/auth/login').send({ email, password });
  const cookieOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('of_rt='))!.split(';')[0]!;
  const refresh = (cookie: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', cookie).set('X-OfficeFlow', '1');

  beforeAll(async () => { await resetDb(pool); });
  beforeEach(async () => { await resetDb(pool); ids = await seed(pool); });
  afterAll(async () => { await pool.end(); });

  it('logs in with correct credentials and returns an access token + httpOnly refresh cookie', async () => {
    const res = await login('ADMIN@test.dev');
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTypeOf('string');
    expect(res.headers['set-cookie']![0]).toMatch(/HttpOnly/);
  });

  it('mobile apps get the refresh token in a header and can refresh / sign out without cookies', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('X-OfficeFlow-Native', '1').send({ email: 'admin@test.dev', password: PASSWORD });
    expect(res.status).toBe(200);
    const rt = res.headers['x-refresh-token'] as string;
    expect(rt).toBeTruthy();
    expect((await login('admin@test.dev')).headers['x-refresh-token']).toBeUndefined(); // the website never sees it
    const ref = await request(app).post('/api/v1/auth/refresh').set({ 'X-OfficeFlow': '1', 'X-OfficeFlow-Native': '1', 'X-Refresh-Token': rt });
    expect(ref.status).toBe(200);
    const rt2 = ref.headers['x-refresh-token'] as string;
    expect(rt2).toBeTruthy();
    expect(rt2).not.toBe(rt);
    // Without the native header the token in a header is ignored.
    expect((await request(app).post('/api/v1/auth/refresh').set({ 'X-OfficeFlow': '1', 'X-Refresh-Token': rt2 })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/logout').set({ 'X-OfficeFlow': '1', 'X-OfficeFlow-Native': '1', 'X-Refresh-Token': rt2 })).status).toBe(204);
    expect((await request(app).post('/api/v1/auth/refresh').set({ 'X-OfficeFlow': '1', 'X-OfficeFlow-Native': '1', 'X-Refresh-Token': rt2 })).status).toBe(401);
  });

  it('rejects a wrong password with a generic message', async () => {
    const res = await login('admin@test.dev', 'nope');
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('Incorrect email or password');
    expect((await login('nobody@test.dev')).body.error.message).toBe('Incorrect email or password');
  });

  it('[spec 6] deactivated accounts cannot authenticate', async () => {
    const res = await login('gone@test.dev');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('[spec 6] deactivation takes effect immediately for an existing session', async () => {
    const token = (await login('a@test.dev')).body.data.accessToken;
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);
    await pool.query(`update users set status = 'DEACTIVATED' where id = $1`, [ids.empA]);
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
  });

  it('[spec 7] a forged role claim is rejected (signature check)', async () => {
    const token: string = (await login('a1@test.dev')).body.data.accessToken;
    const [h, p, s] = token.split('.');
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
    payload.role = 'SUPER_ADMIN';
    const forged = [h, Buffer.from(JSON.stringify(payload)).toString('base64url'), s].join('.');
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${forged}`)).status).toBe(401);
  });

  it('/me requires authentication and returns the caller only', async () => {
    expect((await request(app).get('/api/v1/me')).status).toBe(401);
    const token = (await login('a@test.dev')).body.data.accessToken;
    const me = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${token}`);
    expect(me.body.data).toMatchObject({ id: ids.empA, role: 'EMPLOYEE', team_size: 2 });
    expect(me.body.data.password_hash).toBeUndefined();
  });

  it('rotates refresh tokens and kills the family when an old one is replayed', async () => {
    const c1 = cookieOf(await login('a@test.dev'));
    const r1 = await refresh(c1);
    expect(r1.status).toBe(200);
    const c2 = cookieOf(r1);
    expect((await refresh(c1)).status).toBe(409); // immediate reuse = another tab, not theft
    await pool.query(`update refresh_tokens set rotated_at = now() - interval '1 minute' where rotated_at is not null`);
    expect((await refresh(c1)).status).toBe(401); // later replay of rotated token = theft
    expect((await refresh(c2)).status).toBe(401); // whole family revoked
  });

  it('refresh requires the anti-CSRF header', async () => {
    const c1 = cookieOf(await login('a@test.dev'));
    expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', c1)).status).toBe(403);
  });

  it('invited users must activate; the invitation is single use', async () => {
    expect((await login('new@test.dev')).body.error.code).toBe('NOT_ACTIVATED');
    const token = await issueActionToken(pool, ids.invited, 'INVITE');
    const info = await request(app).post('/api/v1/auth/invitations/inspect').send({ token });
    expect(info.body.data.email).toBe('new@test.dev');
    expect((await request(app).post('/api/v1/auth/invitations/accept').send({ token, password: 'short' })).status).toBe(400);
    const ok = await request(app).post('/api/v1/auth/invitations/accept').send({ token, password: 'BrandNewPass9' });
    expect(ok.status).toBe(200);
    expect((await login('new@test.dev', 'BrandNewPass9')).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/invitations/accept').send({ token, password: 'AnotherPass99' })).status).toBe(410);
  });

  it('forgot-password never reveals whether an account exists', async () => {
    const a = await request(app).post('/api/v1/auth/password/forgot').send({ email: 'a@test.dev' });
    const b = await request(app).post('/api/v1/auth/password/forgot').send({ email: 'ghost@test.dev' });
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
  });

  it('password reset changes the password and revokes existing sessions', async () => {
    const access = (await login('a@test.dev')).body.data.accessToken;
    const token = await issueActionToken(pool, ids.empA, 'PASSWORD_RESET');
    expect((await request(app).post('/api/v1/auth/password/reset').send({ token, password: 'ResetPass123' })).status).toBe(200);
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${access}`)).status).toBe(401);
    expect((await login('a@test.dev')).status).toBe(401);
    expect((await login('a@test.dev', 'ResetPass123')).status).toBe(200);
  });

  it('change password requires the current password and signs out other sessions', async () => {
    const other = (await login('a@test.dev')).body.data.accessToken;
    const mine = (await login('a@test.dev')).body.data.accessToken;
    const auth = { Authorization: `Bearer ${mine}` };
    expect((await request(app).post('/api/v1/auth/password/change').set(auth).send({ currentPassword: 'wrong', newPassword: 'Changed1234' })).status).toBe(400);
    const ok = await request(app).post('/api/v1/auth/password/change').set(auth).send({ currentPassword: PASSWORD, newPassword: 'Changed1234' });
    expect(ok.status).toBe(200);
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${other}`)).status).toBe(401);
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${ok.body.data.accessToken}`)).status).toBe(200);
  });

  it('logout-all revokes every session', async () => {
    const t = (await login('a@test.dev')).body.data.accessToken;
    expect((await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${t}`)).status).toBe(204);
    expect((await request(app).get('/api/v1/me').set('Authorization', `Bearer ${t}`)).status).toBe(401);
  });

  it('every login is written to the append-only audit log', async () => {
    await login('a@test.dev');
    const { rows } = await pool.query(`select action from audit_logs where actor_id = $1`, [ids.empA]);
    expect(rows.map((r) => r.action)).toContain('LOGIN');
    await expect(pool.query('update audit_logs set action = $1', ['X'])).rejects.toThrow(/append-only/);
  });
});
