import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';

process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:1/unused';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123';
const { allowedNewUser, canManageUser, canViewUser } = await import('../src/policy/access.js');
const { readOnly } = await import('../src/middleware/auth.js');

const ORG = 'org-1';
const admin = { id: 'admin', organizationId: ORG, role: 'SUPER_ADMIN' as const, managerId: null, email: '' };
const empA = { id: 'A', organizationId: ORG, role: 'EMPLOYEE' as const, managerId: 'admin', email: '' };
const subA1 = { id: 'A1', organizationId: ORG, role: 'SUB_USER' as const, managerId: 'A', email: '' };
const t = (id: string, role: 'SUPER_ADMIN' | 'EMPLOYEE' | 'SUB_USER', manager_id: string | null, org = ORG) => ({ id, role, manager_id, organization_id: org });

describe('hierarchy policy', () => {
  it('[spec 1] Employee A cannot see or manage Employee B or B\'s team', () => {
    expect(canViewUser(empA, t('B', 'EMPLOYEE', 'admin'))).toBe(false);
    expect(canViewUser(empA, t('B1', 'SUB_USER', 'B'))).toBe(false);
    expect(canManageUser(empA, t('B1', 'SUB_USER', 'B'))).toBe(false);
  });
  it('Employee A can see and manage only their own sub-users', () => {
    expect(canViewUser(empA, t('A1', 'SUB_USER', 'A'))).toBe(true);
    expect(canManageUser(empA, t('A1', 'SUB_USER', 'A'))).toBe(true);
  });
  it('[spec 2] a sub-user sees only themselves', () => {
    expect(canViewUser(subA1, t('A1', 'SUB_USER', 'A'))).toBe(true);
    expect(canViewUser(subA1, t('A2', 'SUB_USER', 'A'))).toBe(false);
    expect(canManageUser(subA1, t('A2', 'SUB_USER', 'A'))).toBe(false);
  });
  it('[spec 4] employees cannot create users outside their own hierarchy', () => {
    expect(allowedNewUser(empA, 'SUB_USER', 'A')).toBe(true);
    expect(allowedNewUser(empA, 'SUB_USER', 'B')).toBe(false);
    expect(allowedNewUser(empA, 'EMPLOYEE', 'A')).toBe(false);
    expect(allowedNewUser(subA1, 'SUB_USER', 'A1')).toBe(false);
  });
  it('[spec 7] nobody can create or manage an admin, or manage themselves via the management path', () => {
    expect(allowedNewUser(admin, 'SUPER_ADMIN', null)).toBe(false);
    expect(allowedNewUser(empA, 'SUPER_ADMIN', null)).toBe(false);
    expect(canManageUser(admin, t('admin', 'SUPER_ADMIN', null))).toBe(false);
    expect(canManageUser(empA, t('A', 'EMPLOYEE', 'admin'))).toBe(false);
  });
  it('cross-organization access is always denied, even for the admin', () => {
    expect(canViewUser(admin, t('X', 'EMPLOYEE', 'x', 'org-2'))).toBe(false);
    expect(canManageUser(admin, t('X', 'EMPLOYEE', 'x', 'org-2'))).toBe(false);
  });
});

describe('[spec 3] read-only inspection router', () => {
  const app = express();
  app.use(readOnly);
  app.all('*', (_req, res) => { res.json({ ok: true }); });
  it('allows reads', async () => { expect((await request(app).get('/x')).status).toBe(200); });
  it.each(['post', 'put', 'patch', 'delete'] as const)('refuses %s', async (m) => {
    const res = await request(app)[m]('/x');
    expect(res.status).toBe(405);
    expect(res.body.error.code).toBe('READ_ONLY');
  });
});
