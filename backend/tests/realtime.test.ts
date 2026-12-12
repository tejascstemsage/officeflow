import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const TEST_DB = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
if (TEST_DB) { process.env.DATABASE_URL = TEST_DB; process.env.DATABASE_SSL = 'false'; }
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

const d = TEST_DB ? describe : describe.skip;

d('live updates (server-sent events)', async () => {
  const { createApp } = await import('../src/app.js');
  const { pool } = await import('../src/db/pool.js');
  const { seed, resetDb, PASSWORD } = await import('./helpers.js');
  let server: Server; let base = ''; let ids: Awaited<ReturnType<typeof seed>>;
  const tok: Record<string, string> = {};

  const login = async (email: string) => {
    const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OfficeFlow': '1' }, body: JSON.stringify({ email, password: PASSWORD }) });
    return ((await r.json()) as { data: { accessToken: string } }).data.accessToken;
  };
  /** Opens a stream and resolves with the topics received until `until` returns true. */
  const listen = async (token: string) => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/v1/events`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
    const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = '';
    const topics: string[] = [];
    const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value);
      for (const m of buf.matchAll(/event: change\ndata: (.*)\n/g)) topics.push(JSON.parse(m[1]!).topic); buf = buf.slice(buf.lastIndexOf('\n\n') + 2); } } catch { /* aborted */ } })();
    await new Promise((r) => setTimeout(r, 100));
    return { res, topics, close: () => { ctrl.abort(); return pump; } };
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    await resetDb(pool); ids = await seed(pool);
    server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    tok.admin = await login('admin@test.dev'); tok.A = await login('a@test.dev'); tok.B = await login('b@test.dev');
  });
  afterAll(async () => { server.close(); await pool.end(); });

  it('requires sign-in and streams without compression', async () => {
    expect((await fetch(`${base}/api/v1/events`)).status).toBe(401);
    const s = await listen(tok.A!);
    expect(s.res.headers.get('content-type')).toContain('text/event-stream');
    expect(s.res.headers.get('content-encoding')).toBeNull();
    await s.close();
  });

  it('a change by one person reaches everyone in the organization; notifications reach only the recipient', async () => {
    const a = await listen(tok.A!); const b = await listen(tok.B!);
    const now = Date.now();
    const r = await fetch(`${base}/api/v1/tasks`, {
      method: 'POST', headers: { Authorization: `Bearer ${tok.admin}`, 'Content-Type': 'application/json', 'X-OfficeFlow': '1' },
      body: JSON.stringify({ title: 'Live', description: 'Realtime check', instructions: null, category: null, taskType: null, priority: 'LOW', estimatedMinutes: null,
        startAt: new Date(now).toISOString(), startTimeSet: false, deadlineAt: new Date(now + 86_400_000).toISOString(), deadlineTimeSet: false, assigneeIds: [ids.empA], driveLinks: [] }),
    });
    expect(r.status).toBe(201);
    await wait(200);
    expect(a.topics).toEqual(expect.arrayContaining(['tasks', 'notifications']));
    expect(b.topics).toContain('tasks');
    expect(b.topics).not.toContain('notifications');
    await a.close(); await b.close();
  });

  it('failed requests announce nothing', async () => {
    const a = await listen(tok.A!);
    await fetch(`${base}/api/v1/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${tok.admin}`, 'Content-Type': 'application/json', 'X-OfficeFlow': '1' }, body: '{}' });
    await wait(150);
    expect(a.topics).toEqual([]);
    await a.close();
  });
});
