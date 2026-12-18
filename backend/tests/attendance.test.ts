import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

const d = TEST_DB ? describe : describe.skip;
const BASE = { lat: 18.5204, lng: 73.8567 };
/** A position `m` metres north of the base point. */
const north = (m: number, accuracy = 5) => ({ lat: BASE.lat + m / 111_320, lng: BASE.lng, accuracy });

d('attendance: punch in/out and location monitoring', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  const { runAttendanceChecks } = await import('../src/modules/attendance/monitor.js');
  const { distanceM } = await import('../src/modules/attendance/attendance.routes.js');
  const app = createApp();
  let ids: Awaited<ReturnType<typeof seed>>;
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const signIn = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken as string;
  const call = (who: string, path: string, body?: object) => request(app).post(`/api/v1/attendance/${path}`).set(as(who)).send(body ?? {});
  const notes = async (type?: string) => (await pool.query(`select user_id, type, title from notifications ${type ? 'where type = $1' : ''} order by created_at`, type ? [type] : [])).rows;

  beforeEach(async () => {
    await resetDb(pool);
    ids = await seed(pool);
    for (const [k, e] of [['admin', 'admin@test.dev'], ['A', 'a@test.dev'], ['B', 'b@test.dev'], ['A1', 'a1@test.dev']] as const) tokens[k] = await signIn(e);
  });
  afterAll(async () => { await pool.end(); });

  it('distance maths is right', () => {
    const m = distanceM(BASE.lat, BASE.lng, north(100).lat, north(100).lng);
    expect(m).toBeGreaterThan(99); expect(m).toBeLessThan(101);
  });

  it('punch in needs a precise enough fix and only once at a time; punch out closes the session', async () => {
    expect((await call('A1', 'punch-in', north(0, 250))).status).toBe(400);
    const r = await call('A1', 'punch-in', north(0, 8));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ radius_m: 10, outside: false });
    expect((await call('A1', 'punch-in', north(0))).status).toBe(409);
    const me = (await request(app).get('/api/v1/attendance/me').set(as('A1'))).body.data;
    expect(me.session.id).toBe(r.body.data.id);
    const out = await call('A1', 'punch-out', north(0));
    expect(out.status).toBe(200);
    expect(out.body.data.punch_out_at).toBeTruthy();
    expect((await call('A1', 'punch-out')).status).toBe(404);
    expect((await call('A1', 'ping', north(0))).status).toBe(404);
  });

  it('leaving the range alerts the lead and every admin (in-app only, never email); coming back is noted', async () => {
    await call('A1', 'punch-in', north(0));
    // GPS jitter inside the accuracy circle never alerts
    await call('A1', 'ping', north(14, 10));
    await call('A1', 'ping', north(18, 12));
    expect(await notes()).toEqual([]);
    // one clear reading outside is not enough…
    let p = (await call('A1', 'ping', north(60))).body.data;
    expect(p).toMatchObject({ outside: false, radius: 10 });
    expect(await notes()).toEqual([]);
    // …two in a row is
    p = (await call('A1', 'ping', north(65))).body.data;
    expect(p.outside).toBe(true);
    const exit = await notes('ATTENDANCE_OUT_OF_RANGE');
    expect(exit.map((n) => n.user_id).sort()).toEqual([ids.admin, ids.empA].sort()); // lead + admin, not the person, not other leads
    expect(exit[0].title).toBe('a1 left the work location');
    // staying out doesn't repeat the alert
    await call('A1', 'ping', north(80)); await call('A1', 'ping', north(90));
    expect(await notes('ATTENDANCE_OUT_OF_RANGE')).toHaveLength(2);
    // back inside
    p = (await call('A1', 'ping', north(3))).body.data;
    expect(p.outside).toBe(false);
    expect(await notes('ATTENDANCE_BACK_IN_RANGE')).toHaveLength(2);
    // leaving again alerts again
    await call('A1', 'ping', north(70)); await call('A1', 'ping', north(70));
    expect(await notes('ATTENDANCE_OUT_OF_RANGE')).toHaveLength(4);
    const mail = await pool.query(`select count(*)::int as n from notification_delivery_logs`);
    expect(mail.rows[0].n).toBe(0);
    const sess = (await request(app).get(`/api/v1/attendance/sessions?userId=${ids.subA1}&date=${(await pool.query(`select work_date::text from attendance_sessions`)).rows[0].work_date}`).set(as('A'))).body.data;
    expect(sess[0].events.map((e: { kind: string }) => e.kind)).toEqual(['EXIT', 'RETURN', 'EXIT']);
    expect(sess[0].alerts).toBe(2);
  });

  it('an employee (lead) leaving alerts only the admins', async () => {
    await call('A', 'punch-in', north(0));
    await call('A', 'ping', north(100)); await call('A', 'ping', north(100));
    expect((await notes('ATTENDANCE_OUT_OF_RANGE')).map((n) => n.user_id)).toEqual([ids.admin]);
  });

  it('no location for 10 minutes alerts once; very long sessions are punched out automatically', async () => {
    await call('A1', 'punch-in', north(0));
    await pool.query(`update attendance_sessions set last_seen_at = now() - interval '11 minutes'`);
    expect((await runAttendanceChecks()).signalLost).toBe(1);
    expect((await runAttendanceChecks()).signalLost).toBe(0);
    expect(await notes('ATTENDANCE_SIGNAL_LOST')).toHaveLength(2);
    await call('A1', 'ping', north(1)); // signal back
    expect((await pool.query(`select signal_lost from attendance_sessions`)).rows[0].signal_lost).toBe(false);

    await pool.query(`update attendance_sessions set punch_in_at = now() - interval '17 hours', last_seen_at = now() - interval '9 hours'`);
    expect((await runAttendanceChecks()).autoClosed).toBe(1);
    const s = (await pool.query(`select out_reason, extract(epoch from punch_out_at - punch_in_at)::int as secs from attendance_sessions`)).rows[0];
    expect(s.out_reason).toBe('AUTO');
    expect(s.secs).toBe(8 * 3600); // counted only up to the last known location
  });

  it('hours per day add up across sessions; leads see their team, members only themselves, admins everyone', async () => {
    const day = (await pool.query(`select (now() at time zone 'Asia/Kolkata')::date::text as d`)).rows[0].d;
    for (const who of ['A1', 'B']) { await call(who, 'punch-in', north(0)); await call(who, 'punch-out'); }
    await pool.query(`update attendance_sessions set punch_in_at = punch_out_at - interval '3 hours'`);
    await call('A1', 'punch-in', north(0)); await call('A1', 'punch-out');
    await pool.query(`update attendance_sessions set punch_in_at = punch_out_at - interval '90 minutes' where punch_in_at > now() - interval '1 hour'`);

    const rep = async (who: string) => (await request(app).get(`/api/v1/attendance/report?from=${day}&to=${day}`).set(as(who))).body.data as { user_id: string; seconds: number; sessions: number }[];
    const admin = await rep('admin');
    expect(admin.find((r) => r.user_id === ids.subA1)).toMatchObject({ sessions: 2, seconds: 4.5 * 3600 });
    expect(admin.map((r) => r.user_id)).toContain(ids.empB);
    expect((await rep('A')).map((r) => r.user_id)).toEqual([ids.subA1]); // A's team, not B
    expect((await rep('A1')).map((r) => r.user_id)).toEqual([ids.subA1]);
    expect((await request(app).get(`/api/v1/attendance/sessions?userId=${ids.empB}&date=${day}`).set(as('A'))).status).toBe(404);

    const csv = await request(app).get(`/api/v1/attendance/report?from=${day}&to=${day}&format=csv`).set(as('admin'));
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('4.50');

    const board = (await request(app).get('/api/v1/attendance/today').set(as('A'))).body.data as { user_id: string; today_seconds: number }[];
    expect(board[0].user_id).toBe(ids.empA); // yourself first
    expect(board.find((r) => r.user_id === ids.subA1)?.today_seconds).toBe(4.5 * 3600);
  });

  it('range is an admin setting (10 m to 1 km)', async () => {
    expect((await request(app).put('/api/v1/settings/organization').set(as('admin')).send({ attendanceRadiusM: 5 })).status).toBe(400);
    expect((await request(app).put('/api/v1/settings/organization').set(as('admin')).send({ attendanceRadiusM: 50 })).status).toBe(200);
    expect((await call('A1', 'punch-in', north(0))).body.data.radius_m).toBe(50);
  });
});
