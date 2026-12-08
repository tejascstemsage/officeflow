import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { authenticate, requireRole, type AuthUser } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { ah } from '../../utils/async.js';
import { badRequest } from '../../utils/http.js';
import { add, monthlyTrend, scope } from '../dashboard/stats.js';
import { MIN_WORKLOAD_FOR_RANKING, monthlyPeople, rank, sum } from './monthly.js';
import { toCsv, toPdf } from './report.js';

export const analyticsRouter = Router();
analyticsRouter.use(authenticate, requireRole('SUPER_ADMIN', 'EMPLOYEE'));

const now = new Date();
const q = z.object({
  year: z.coerce.number().int().min(2020).max(2100).default(now.getFullYear()),
  month: z.coerce.number().int().min(1).max(12).default(now.getMonth() + 1),
  role: z.enum(['EMPLOYEE', 'SUB_USER']).optional(),
  userId: z.string().uuid().optional(),
});
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Admin: whole organization. Employee: only their own team (enforced here, not by the client). */
async function build(me: AuthUser, input: z.infer<typeof q>) {
  const { period, people } = await monthlyPeople(pool, {
    orgId: me.organizationId, year: input.year, month: input.month, role: me.role === 'EMPLOYEE' ? undefined : input.role, userId: input.userId,
    managerId: me.role === 'EMPLOYEE' ? me.id : undefined,
  });
  if (new Date(period.start) > new Date()) throw badRequest('That month has not started yet');
  const totals = sum(people);
  // Team productivity: each employee's direct team, rolled up.
  const teams = me.role === 'SUPER_ADMIN'
    ? people.filter((p) => p.role === 'EMPLOYEE').map((e) => {
        const members = people.filter((m) => m.manager_id === e.id);
        return { id: e.id, full_name: e.full_name, members: members.length, ...sum(members) };
      }).filter((t) => t.workload > 0)
    : [];
  const trendScope = scope(me.organizationId);
  if (me.role === 'EMPLOYEE') add(trendScope, 'au.manager_id = ?', me.id);
  if (input.userId) add(trendScope, 'a.assignee_id = ?', input.userId);
  const trend = await monthlyTrend(pool, trendScope, 12, new Date(Date.UTC(input.year, input.month - 1, 15)));
  return { period: { ...period, label: `${MONTHS[input.month - 1]} ${input.year}`, year: input.year, month: input.month }, totals, people, teams, ranking: rank(people), minWorkloadForRanking: MIN_WORKLOAD_FOR_RANKING, trend };
}

analyticsRouter.get('/monthly', ah(async (req, res) => { res.json({ data: await build(req.user!, q.parse(req.query)) }); }));

analyticsRouter.get(
  '/monthly.csv',
  ah(async (req, res) => {
    const me = req.user!;
    const r = await build(me, q.parse(req.query));
    const org = (await pool.query('select name from organizations where id = $1', [me.organizationId])).rows[0].name as string;
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'REPORT_EXPORTED', entityType: 'report', entityId: `monthly-${r.period.year}-${r.period.month}`, next: { format: 'csv' }, ip: req.ip });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="OfficeFlow-performance-${r.period.year}-${String(r.period.month).padStart(2, '0')}.csv"`);
    res.send(toCsv(r.people.filter((p) => p.workload > 0), `${org} — Performance ${r.period.label}${r.period.current ? ' (month in progress)' : ''}`));
  }),
);

analyticsRouter.get(
  '/monthly.pdf',
  ah(async (req, res) => {
    const me = req.user!;
    const r = await build(me, q.parse(req.query));
    const org = (await pool.query('select name from organizations where id = $1', [me.organizationId])).rows[0].name as string;
    const pdf = await toPdf({ org, periodLabel: r.period.label, current: r.period.current, totals: r.totals, people: r.people, ranking: r.ranking });
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'REPORT_EXPORTED', entityType: 'report', entityId: `monthly-${r.period.year}-${r.period.month}`, next: { format: 'pdf' }, ip: req.ip });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="OfficeFlow-performance-${r.period.year}-${String(r.period.month).padStart(2, '0')}.pdf"`);
    res.send(pdf);
  }),
);
