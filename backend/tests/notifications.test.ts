import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';
// Pretend email + WhatsApp are configured; the actual senders are mocked below.
Object.assign(process.env, {
  EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.test', SMTP_USER: 'u', SMTP_PASS: 'p', EMAIL_FROM: 'OfficeFlow <no-reply@test.dev>',
  WHATSAPP_ACCESS_TOKEN: 'wa-token', WHATSAPP_PHONE_NUMBER_ID: '123',
});

const deliverMail = vi.fn(async (_m: { to: string; subject: string; html: string }) => ({ ok: true as const, id: 'msg-1' }));
const sendWhatsAppTemplate = vi.fn(async (_to: string, _t: string, _p: string[]) => ({ ok: true as const, id: 'wa-1' }));
vi.mock('../src/services/mailer.js', async (orig) => ({ ...(await orig<typeof import('../src/services/mailer.js')>()), deliverMail: (m: never) => deliverMail(m) }));
vi.mock('../src/services/whatsapp.js', async (orig) => ({ ...(await orig<typeof import('../src/services/whatsapp.js')>()), sendWhatsAppTemplate: (a: string, b: string, c: string[]) => sendWhatsAppTemplate(a, b, c) }));

const d = TEST_DB ? describe : describe.skip;

d('notifications (integration)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { processOutbox, MAX_ATTEMPTS } = await import('../src/modules/notifications/outbox.js');
  const { runReminders } = await import('../src/modules/notifications/scheduler.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tok: Record<string, string> = {};
  const as = (w: string) => ({ Authorization: `Bearer ${tok[w]}` });
  const hour = 3_600_000;
  const assign = (who: string, assignee: string, o: Record<string, unknown> = {}) =>
    request(app).post('/api/v1/tasks').set(as(who)).send({ title: 'Kit check', startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 72 * hour).toISOString(), assigneeIds: [assignee], ...o });
  const deliveries = async (channel = 'EMAIL') =>
    (await pool.query(`select d.* from notification_delivery_logs d where d.channel = $1 order by d.created_at`, [channel])).rows;

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    await pool.query(`insert into organization_settings(organization_id, whatsapp_enabled) values ($1, false)`, [ids.org]);
    await pool.query(`update employee_profiles set whatsapp_number = '+919800000001'`);
    for (const [k, e] of [['admin', 'admin'], ['A', 'a'], ['B', 'b'], ['A1', 'a1']] as const)
      tok[k] = (await request(app).post('/api/v1/auth/login').send({ email: `${e}@test.dev`, password: PASSWORD })).body.data.accessToken;
    deliverMail.mockClear(); sendWhatsAppTemplate.mockClear();
    deliverMail.mockImplementation(async () => ({ ok: true, id: 'msg-1' }));
    sendWhatsAppTemplate.mockImplementation(async () => ({ ok: true, id: 'wa-1' }));
  });
  afterAll(async () => { await pool.end(); });

  it('assigning queues an email in the same transaction; the worker sends it once', async () => {
    await assign('A', ids.subA1, { title: 'Prepare <b>kits</b>' });
    const [q] = await deliveries();
    expect(q).toMatchObject({ status: 'QUEUED', recipient: 'a1@test.dev' });
    expect(await processOutbox()).toMatchObject({ sent: 1 });
    expect(deliverMail).toHaveBeenCalledTimes(1);
    const mail = deliverMail.mock.calls[0]![0];
    expect(mail.subject).toBe('New task: Prepare <b>kits</b>');
    expect(mail.html).toContain('Prepare &lt;b&gt;kits&lt;/b&gt;'); // escaped in HTML
    expect((await deliveries())[0]).toMatchObject({ status: 'SENT', provider_message_id: 'msg-1', attempts: 1 });
    expect(await processOutbox()).toMatchObject({ sent: 0 });
    expect(deliverMail).toHaveBeenCalledTimes(1);
  });

  it('a failed task change sends nothing (notification rolls back with it)', async () => {
    expect((await assign('A', ids.subB1)).status).toBe(403);
    expect((await pool.query('select count(*)::int as n from notifications')).rows[0].n).toBe(0);
    expect(await deliveries()).toHaveLength(0);
  });

  it('retries with backoff, then fails after the limit; an admin can retry it', async () => {
    deliverMail.mockImplementation(async () => ({ ok: false, error: 'SMTP timeout' }) as never);
    await assign('A', ids.subA1);
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      await pool.query(`update notification_delivery_logs set next_attempt_at = now() where status = 'QUEUED'`);
      await processOutbox();
      const [row] = await deliveries();
      expect(row.attempts).toBe(i);
      expect(row.status).toBe(i < MAX_ATTEMPTS ? 'QUEUED' : 'FAILED');
      if (i === 1) expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now() + 30_000);
    }
    expect((await deliveries())[0].last_error).toBe('SMTP timeout');
    const id = (await deliveries())[0].id;
    expect((await request(app).post(`/api/v1/notifications/deliveries/${id}/retry`).set(as('A'))).status).toBe(403);
    expect((await request(app).post(`/api/v1/notifications/deliveries/${id}/retry`).set(as('admin'))).status).toBe(200);
    deliverMail.mockImplementation(async () => ({ ok: true, id: 'msg-2' }));
    await processOutbox();
    expect((await deliveries())[0]).toMatchObject({ status: 'SENT', attempts: 1 });
  });

  it('two workers running at once never send the same email twice', async () => {
    for (let i = 0; i < 6; i++) await assign('A', ids.subA1, { title: `Task ${i}` });
    await Promise.all([processOutbox(), processOutbox(), processOutbox()]);
    expect(deliverMail).toHaveBeenCalledTimes(6);
    expect(new Set(deliverMail.mock.calls.map((c) => c[0].subject)).size).toBe(6);
  });

  it('respects preferences: email off is skipped with a reason; in-app off hides the bell item but still emails', async () => {
    await request(app).put('/api/v1/settings/notifications').set(as('A1')).send({ email: false });
    await assign('A', ids.subA1);
    expect((await deliveries())[0]).toMatchObject({ status: 'SKIPPED', skip_reason: 'Recipient turned off email notifications' });
    await request(app).put('/api/v1/settings/notifications').set(as('A1')).send({ email: true, inApp: false });
    await assign('A', ids.subA1, { title: 'Second' });
    expect((await deliveries()).at(-1)!.status).toBe('QUEUED');
    expect((await request(app).get('/api/v1/notifications/unread-count').set(as('A1'))).body.data.unread).toBe(1); // only the first
  });

  it('the organization switch turns email off for everyone', async () => {
    expect((await request(app).put('/api/v1/settings/organization').set(as('A')).send({ emailEnabled: false })).status).toBe(403);
    await request(app).put('/api/v1/settings/organization').set(as('admin')).send({ emailEnabled: false });
    await assign('A', ids.subA1);
    expect((await deliveries())[0]).toMatchObject({ status: 'SKIPPED', skip_reason: 'Email notifications are turned off for the organization' });
  });

  it('WhatsApp needs org enablement AND the person\'s consent; permanent errors fail immediately', async () => {
    await assign('A', ids.subA1);
    expect((await deliveries('WHATSAPP'))[0]).toMatchObject({ status: 'SKIPPED', skip_reason: 'WhatsApp is turned off for the organization' });
    await request(app).put('/api/v1/settings/organization').set(as('admin')).send({ whatsappEnabled: true });
    await assign('A', ids.subA1, { title: 'Two' });
    expect((await deliveries('WHATSAPP')).at(-1)!.skip_reason).toBe('Recipient has not consented to WhatsApp messages');
    await request(app).put('/api/v1/settings/notifications').set(as('A1')).send({ whatsapp: true });
    await assign('A', ids.subA1, { title: 'Three' });
    expect((await deliveries('WHATSAPP')).at(-1)!.status).toBe('QUEUED');
    sendWhatsAppTemplate.mockImplementation(async () => ({ ok: false, error: 'Template not approved', permanent: true }) as never);
    await processOutbox();
    expect(sendWhatsAppTemplate).toHaveBeenCalledWith('+919800000001', 'officeflow_task_assigned', ['New task: Three', expect.any(String)]);
    expect((await deliveries('WHATSAPP')).at(-1)).toMatchObject({ status: 'FAILED', attempts: 1, last_error: 'Template not approved' });
  });

  it('personal tasks (assigned to yourself) are never emailed and do not notify you about your own actions', async () => {
    const own = (await assign('A1', ids.subA1)).body.data;
    expect(own.id).toBeTruthy();
    const aid = own.assignments[0].id;
    await request(app).post(`/api/v1/assignments/${aid}/progress`).set(as('A1')).send({ progress: 50 });
    await request(app).post(`/api/v1/assignments/${aid}/complete`).set(as('A1')).send({});
    const notes = await pool.query(`select type from notifications where task_id = $1`, [own.id]);
    expect(notes.rows).toEqual([]);
    expect(await deliveries()).toEqual([]);

    // Reminders/overdue for a personal task: in the app only, never emailed.
    const soon = (await assign('A', ids.empA, { deadlineAt: new Date(Date.now() + 2 * hour).toISOString() })).body.data;
    expect((await runReminders()).reminders).toBe(1);
    const r = await pool.query(`select type from notifications where task_id = $1`, [soon.id]);
    expect(r.rows.map((x) => x.type)).toEqual(['DEADLINE_REMINDER']);
    expect(await deliveries()).toEqual([]);
    expect(await deliveries('WHATSAPP')).toEqual([]);
  });

  it('a task for yourself and others: the others get the email; you only hear about what they do', async () => {
    const t = (await request(app).post('/api/v1/tasks').set(as('A')).send({ title: 'Lab setup', startAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 72 * hour).toISOString(), assigneeIds: [ids.empA, ids.subA1] })).body.data;
    const toA = await pool.query(`select type from notifications where task_id = $1 and user_id = $2`, [t.id, ids.empA]);
    expect(toA.rows).toEqual([]);
    expect((await deliveries()).map((d) => d.recipient)).toEqual(['a1@test.dev']);
    const a1 = t.assignments.find((x: { assignee_id: string }) => x.assignee_id === ids.subA1).id;
    await request(app).post(`/api/v1/assignments/${a1}/complete`).set(as('A1')).send({});
    const after = await pool.query(`select type from notifications where task_id = $1 and user_id = $2`, [t.id, ids.empA]);
    expect(after.rows.map((x) => x.type)).toContain('TASK_COMPLETED');
  });

  it('deadline reminders and overdue alerts are sent once per deadline, and again if the deadline moves', async () => {
    const soon = (await assign('A', ids.subA1, { deadlineAt: new Date(Date.now() + 2 * hour).toISOString() })).body.data;
    const late = (await assign('A', ids.subA1, { title: 'Late one' })).body.data;
    await pool.query(`update tasks set start_at = $2, deadline_at = $3 where id = $1`, [late.id, new Date(Date.now() - 48 * hour), new Date(Date.now() - 2 * hour)]);
    expect(await runReminders()).toEqual({ reminders: 1, overdue: 1 });
    expect(await runReminders()).toEqual({ reminders: 0, overdue: 0 });
    const types = (await pool.query(`select user_id, type from notifications where type in ('DEADLINE_REMINDER','TASK_OVERDUE') order by type`)).rows;
    expect(types).toEqual(expect.arrayContaining([{ user_id: ids.subA1, type: 'DEADLINE_REMINDER' }, { user_id: ids.subA1, type: 'TASK_OVERDUE' }, { user_id: ids.empA, type: 'TASK_OVERDUE' }]));
    await request(app).patch(`/api/v1/tasks/${soon.id}`).set(as('A')).send({ deadlineAt: new Date(Date.now() + 3 * hour).toISOString() });
    expect((await runReminders()).reminders).toBe(1);
    await request(app).put('/api/v1/settings/notifications').set(as('A1')).send({ deadlineReminders: false });
    await request(app).patch(`/api/v1/tasks/${soon.id}`).set(as('A')).send({ deadlineAt: new Date(Date.now() + 4 * hour).toISOString() });
    expect((await runReminders()).reminders).toBe(0);
  });

  it('completed tasks get no reminders', async () => {
    const t = (await assign('A', ids.subA1)).body.data;
    await pool.query(`update tasks set start_at = $2, deadline_at = $3 where id = $1`, [t.id, new Date(Date.now() - 48 * hour), new Date(Date.now() - hour)]);
    await request(app).post(`/api/v1/assignments/${t.assignments[0].id}/complete`).set(as('A1'));
    expect(await runReminders()).toEqual({ reminders: 0, overdue: 0 });
  });

  it('inbox: people only see and change their own notifications', async () => {
    await assign('A', ids.subA1);
    const list = await request(app).get('/api/v1/notifications').set(as('A1'));
    expect(list.body.meta).toMatchObject({ total: 1, unread: 1 });
    const nid = list.body.data[0].id;
    expect(list.body.data[0].task_available).toBe(true);
    expect((await request(app).post(`/api/v1/notifications/${nid}/read`).set(as('A'))).status).toBe(404);
    expect((await request(app).get('/api/v1/notifications').set(as('A'))).body.meta.total).toBe(0);
    expect((await request(app).post(`/api/v1/notifications/${nid}/read`).set(as('A1'))).body.data.read_at).not.toBeNull();
    expect((await request(app).get('/api/v1/notifications/unread-count').set(as('A1'))).body.data.unread).toBe(0);
    await assign('A', ids.subA1, { title: 'Task x' }); await assign('A', ids.subA1, { title: 'Task y' });
    expect((await request(app).post('/api/v1/notifications/read-all').set(as('A1'))).body.data.updated).toBe(2);
    expect((await request(app).get('/api/v1/notifications?filter=unread').set(as('A1'))).body.meta.total).toBe(0);
  });

  it('delivery log is admin-only and summarises the last 30 days', async () => {
    await assign('A', ids.subA1);
    await processOutbox();
    expect((await request(app).get('/api/v1/notifications/deliveries').set(as('A'))).status).toBe(403);
    const r = await request(app).get('/api/v1/notifications/deliveries?channel=EMAIL').set(as('admin'));
    expect(r.body.data[0]).toMatchObject({ status: 'SENT', recipient_name: 'a1', channel: 'EMAIL' });
    expect(r.body.meta.last30Days.SENT).toBe(1);
  });
});
