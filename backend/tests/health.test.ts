import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:1/unused';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';

vi.mock('../src/db/pool.js', () => ({ pool: { query: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) } }));

const { createApp } = await import('../src/app.js');

describe('foundation', () => {
  it('reports health with DB up', async () => {
    const res = await request(createApp()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
    expect(res.body.features).toEqual({ storage: false, email: false, whatsapp: false });
  });

  it('sets secure headers and hides express', async () => {
    const res = await request(createApp()).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('returns JSON 404 envelope for unknown routes', async () => {
    const res = await request(createApp()).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects disallowed CORS origins', async () => {
    const res = await request(createApp()).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
