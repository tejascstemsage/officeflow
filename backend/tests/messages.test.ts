import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

const d = TEST_DB ? describe : describe.skip;

d('direct messages', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const signIn = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken as string;
  const send = (from: string, to: string, body: unknown) => request(app).post(`/api/v1/messages/with/${to}`).set(as(from)).send({ body });
  const unread = async (who: string) => (await request(app).get('/api/v1/messages/unread-count').set(as(who))).body.data.unread as number;

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin@test.dev'], ['A', 'a@test.dev'], ['B', 'b@test.dev'], ['A1', 'a1@test.dev']] as const) tokens[k] = await signIn(e);
  });
  afterAll(async () => { await pool.end(); });

  it('anyone can message anyone active in the organization — across roles and teams', async () => {
    const contacts = (await request(app).get('/api/v1/messages/contacts').set(as('A1'))).body.data as { id: string }[];
    expect(contacts.map((c) => c.id)).toEqual(expect.arrayContaining([ids.admin, ids.empA, ids.empB]));
    expect(contacts.map((c) => c.id)).not.toContain(ids.subA1); // not yourself
    expect((await send('A1', ids.admin, 'Projector in lab 2 is fixed')).status).toBe(201);
    expect((await send('admin', ids.empB, 'Hi')).status).toBe(201);
  });

  it('a conversation shows both sides in order, tracks unread and read receipts', async () => {
    await send('A', ids.empB, '  Kit count is 24  ');
    await send('A', ids.empB, 'Can you confirm?');
    expect(await unread('B')).toBe(2);
    expect(await unread('A')).toBe(0); // your own messages are never unread

    const list = (await request(app).get('/api/v1/messages/conversations').set(as('B'))).body.data;
    expect(list[0]).toMatchObject({ user_id: ids.empA, unread: 2, last_body: 'Can you confirm?', last_from_me: false });

    const thread = (await request(app).get(`/api/v1/messages/with/${ids.empA}`).set(as('B'))).body.data;
    expect(thread.messages.map((m: { body: string }) => m.body)).toEqual(['Kit count is 24', 'Can you confirm?']);

    await request(app).post(`/api/v1/messages/with/${ids.empA}/read`).set(as('B'));
    expect(await unread('B')).toBe(0);
    const mine = (await request(app).get(`/api/v1/messages/with/${ids.empB}`).set(as('A'))).body.data;
    expect(new Date(mine.otherReadAt).getTime()).toBeGreaterThanOrEqual(new Date(mine.messages[1].created_at).getTime());

    await send('B', ids.empA, 'Confirmed');
    expect(await unread('A')).toBe(1);
  });

  it('messages are never emailed and create no notifications', async () => {
    await send('A', ids.empB, 'Quick one');
    const n = await pool.query(`select count(*)::int as n from notifications`);
    const mail = await pool.query(`select count(*)::int as n from notification_delivery_logs`);
    expect(n.rows[0].n).toBe(0);
    expect(mail.rows[0].n).toBe(0);
  });

  it('chats are private: only the two people can read them, admins included', async () => {
    await send('A', ids.empB, 'Private');
    const c = (await pool.query('select id from conversations')).rows[0].id;
    // There is no way to name someone else's conversation: you only ever load "your chat with X".
    const adminView = (await request(app).get(`/api/v1/messages/with/${ids.empA}`).set(as('admin'))).body.data;
    expect(adminView.messages).toEqual([]);
    expect((await request(app).get('/api/v1/messages/conversations').set(as('A1'))).body.data).toEqual([]);
    expect(c).toBeTruthy();
  });

  it('validates input and the other person', async () => {
    expect((await send('A', ids.empB, '   ')).status).toBe(400);
    expect((await send('A', ids.empB, 'x'.repeat(2001))).status).toBe(400);
    expect((await send('A', ids.empA, 'me')).status).toBe(404); // yourself
    expect((await send('A', '00000000-0000-0000-0000-000000000000', 'hi')).status).toBe(404);
    expect((await send('A', 'nope', 'hi')).status).toBe(404);
    await pool.query(`update users set status = 'DEACTIVATED' where id = $1`, [ids.empB]);
    expect((await send('A', ids.empB, 'hi')).status).toBe(403);
  });

  it('you can delete only your own messages; paging loads older ones', async () => {
    const m = (await send('A', ids.empB, 'oops')).body.data;
    expect((await request(app).delete(`/api/v1/messages/${m.id}`).set(as('B'))).status).toBe(404);
    expect((await request(app).delete(`/api/v1/messages/${m.id}`).set(as('A'))).status).toBe(204);
    for (let i = 0; i < 5; i++) await send('A', ids.empB, `m${i}`);
    const page1 = (await request(app).get(`/api/v1/messages/with/${ids.empA}?limit=3`).set(as('B'))).body.data;
    expect(page1.messages.map((x: { body: string }) => x.body)).toEqual(['m2', 'm3', 'm4']);
    expect(page1.hasMore).toBe(true);
    const page2 = (await request(app).get(`/api/v1/messages/with/${ids.empA}?limit=3&before=${encodeURIComponent(page1.messages[0].created_at)}`).set(as('B'))).body.data;
    expect(page2.messages.map((x: { body: string }) => x.body)).toEqual(['m0', 'm1']);
    expect(page2.hasMore).toBe(false);
  });

  it('deleting a member removes their chats', async () => {
    await send('A1', ids.empB, 'bye');
    expect((await request(app).delete(`/api/v1/users/${ids.subA1}`).set(as('admin'))).status).toBe(204);
    expect((await pool.query('select count(*)::int as n from messages')).rows[0].n).toBe(0);
    expect((await request(app).get('/api/v1/messages/conversations').set(as('B'))).body.data).toEqual([]);
  });
});
