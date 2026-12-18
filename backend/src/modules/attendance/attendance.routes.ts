import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction, type Db } from '../../db/pool.js';
import { authenticate, type AuthUser } from '../../middleware/auth.js';
import { publish } from '../../services/realtime.js';
import { ah } from '../../utils/async.js';
import { badRequest, conflict, notFound } from '../../utils/http.js';
import { Notifier } from '../notifications/notifier.js';

/**
 * Attendance: punch in / punch out with location monitoring.
 *
 * - Punching in records the time and position; that position is the centre of the allowed range
 *   (Settings → attendance range, default 10 m).
 * - While punched in, the device sends its position every ~30 s (`/ping`).
 * - GPS is never exact (often 5–30 m indoors), so someone counts as "out of range" only when they are
 *   outside even after allowing for the reported accuracy, on two readings in a row. Then their lead and
 *   every admin get an in-app notification (never email). Coming back is noted too.
 * - If no position arrives for 10 minutes (app closed, location off), the same people are told once.
 * - Location is collected only while punched in, and is visible only to the person, their lead and admins.
 */
export const attendanceRouter = Router();
attendanceRouter.use(authenticate);

export const MAX_ACCURACY_TO_PUNCH_M = 100; // a fix worse than this is too vague to anchor the range
const OUTSIDE_STREAK_TO_ALERT = 2;
export const SIGNAL_LOST_MINUTES = 10;
export const AUTO_PUNCH_OUT_HOURS = 16;

const position = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000),
});

/** Distance in metres between two coordinates (haversine). */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Who is told about someone's attendance alerts: their lead (if any) and every active admin. */
export async function watchers(db: Db, userId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select m.id from users u join users m on m.id = u.manager_id
      where u.id = $1 and m.role = 'EMPLOYEE' and m.status = 'ACTIVE' and m.deleted_at is null
     union
     select a.id from users u join users a on a.organization_id = u.organization_id
      where u.id = $1 and a.role = 'SUPER_ADMIN' and a.status = 'ACTIVE' and a.deleted_at is null and a.id <> $1`,
    [userId],
  );
  return rows.map((r) => r.id);
}

const nameOf = async (db: Db, userId: string) =>
  (await db.query<{ full_name: string }>('select full_name from employee_profiles where user_id = $1', [userId])).rows[0]?.full_name ?? 'A team member';

const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
const timeIn = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export async function alertWatchers(db: Db, n: Notifier, userId: string, type: 'ATTENDANCE_OUT_OF_RANGE' | 'ATTENDANCE_BACK_IN_RANGE' | 'ATTENDANCE_SIGNAL_LOST', body: (name: string) => { title: string; body: string }, dedupe: string) {
  const name = await nameOf(db, userId);
  const msg = body(name);
  for (const w of await watchers(db, userId)) {
    await n.add(db, { userId: w, type, taskId: null, title: msg.title, body: msg.body, dedupeKey: `${dedupe}:${w}`, email: false });
  }
}

/** Which people the caller may see attendance for. Admin: everyone; lead: self + own team; member: self. */
function scopeSql(me: AuthUser, alias = 'u') {
  if (me.role === 'SUPER_ADMIN') return { sql: `${alias}.organization_id = $1`, args: [me.organizationId] };
  if (me.role === 'EMPLOYEE') return { sql: `${alias}.organization_id = $1 and (${alias}.id = $2 or ${alias}.manager_id = $2)`, args: [me.organizationId, me.id] };
  return { sql: `${alias}.organization_id = $1 and ${alias}.id = $2`, args: [me.organizationId, me.id] };
}

const sessionColumns = `s.id, s.user_id, s.work_date::text as work_date, s.punch_in_at, s.punch_out_at, s.out_reason, s.in_lat, s.in_lng, s.in_accuracy_m,
  s.radius_m, s.out_lat, s.out_lng, s.last_seen_at, s.last_lat, s.last_lng, s.last_accuracy_m, s.last_distance_m, s.outside, s.signal_lost, s.alerts,
  extract(epoch from (coalesce(s.punch_out_at, now()) - s.punch_in_at))::int as seconds`;

const tzOf = async (db: Db, orgId: string) =>
  (await db.query<{ timezone: string }>('select timezone from organization_settings where organization_id = $1', [orgId])).rows[0]?.timezone ?? 'Asia/Kolkata';

// ---------- My status ----------
attendanceRouter.get(
  '/me',
  ah(async (req, res) => {
    const me = req.user!;
    const tz = await tzOf(pool, me.organizationId);
    const [{ rows: open }, { rows: today }] = await Promise.all([
      pool.query(`select ${sessionColumns} from attendance_sessions s where s.user_id = $1 and s.punch_out_at is null`, [me.id]),
      pool.query(
        `select coalesce(sum(extract(epoch from (coalesce(punch_out_at, now()) - punch_in_at))), 0)::int as seconds
           from attendance_sessions where user_id = $1 and work_date = (now() at time zone $2)::date`,
        [me.id, tz],
      ),
    ]);
    res.json({ data: { session: open[0] ?? null, todaySeconds: today[0].seconds } });
  }),
);

// ---------- Punch in ----------
attendanceRouter.post(
  '/punch-in',
  ah(async (req, res) => {
    const me = req.user!;
    const p = position.parse(req.body);
    if (p.accuracy > MAX_ACCURACY_TO_PUNCH_M) {
      throw badRequest(`Your location is too imprecise right now (±${Math.round(p.accuracy)} m). Turn on precise location or move near a window, then try again.`);
    }
    const session = await withTransaction(async (c) => {
      const { rows: s } = await c.query('select timezone, attendance_radius_m from organization_settings where organization_id = $1', [me.organizationId]);
      const tz = s[0]?.timezone ?? 'Asia/Kolkata';
      const radius = s[0]?.attendance_radius_m ?? 10;
      try {
        const { rows } = await c.query(
          `insert into attendance_sessions (organization_id, user_id, work_date, in_lat, in_lng, in_accuracy_m, radius_m, last_lat, last_lng, last_accuracy_m)
           values ($1, $2, (now() at time zone $3)::date, $4, $5, $6, $7, $4, $5, $6) returning id`,
          [me.organizationId, me.id, tz, p.lat, p.lng, p.accuracy, radius],
        );
        return rows[0].id as string;
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict('You are already punched in');
        throw e;
      }
    });
    publish({ orgId: me.organizationId, topic: 'attendance' });
    const { rows } = await pool.query(`select ${sessionColumns} from attendance_sessions s where s.id = $1`, [session]);
    res.status(201).json({ data: rows[0] });
  }),
);

// ---------- Location update while punched in ----------
attendanceRouter.post(
  '/ping',
  ah(async (req, res) => {
    const me = req.user!;
    const p = position.parse(req.body);
    const n = new Notifier();
    const result = await withTransaction(async (c) => {
      const { rows } = await c.query(`select * from attendance_sessions where user_id = $1 and punch_out_at is null for update`, [me.id]);
      const s = rows[0];
      if (!s) return null;
      const d = distanceM(s.in_lat, s.in_lng, p.lat, p.lng);
      // Confidently outside: even the nearest point of the accuracy circle is beyond the range.
      const clearlyOutside = d - p.accuracy > s.radius_m;
      // Back inside (with a little margin so it doesn't flip back and forth at the edge).
      const inside = d <= s.radius_m + Math.min(p.accuracy, 25);
      let streak = clearlyOutside ? s.outside_streak + 1 : 0;
      let outside: boolean = s.outside;
      let alerts: number = s.alerts;
      const events: [string, number][] = [];

      if (s.signal_lost) events.push(['SIGNAL_RESTORED', d]);
      if (!s.outside && streak >= OUTSIDE_STREAK_TO_ALERT) {
        outside = true; alerts++;
        events.push(['EXIT', d]);
        await alertWatchers(c, n, me.id, 'ATTENDANCE_OUT_OF_RANGE', (name) => ({
          title: `${name} left the work location`,
          body: `About ${Math.round(d)} m from where they punched in (allowed ${s.radius_m} m) at ${timeIn(new Date())}. Map: ${mapLink(p.lat, p.lng)}`,
        }), `att-exit:${s.id}:${alerts}`);
      } else if (s.outside && inside) {
        outside = false; streak = 0;
        events.push(['RETURN', d]);
        await alertWatchers(c, n, me.id, 'ATTENDANCE_BACK_IN_RANGE', (name) => ({
          title: `${name} is back at the work location`,
          body: `Back within range at ${timeIn(new Date())}.`,
        }), `att-return:${s.id}:${alerts}`);
      }
      for (const [kind, dist] of events) {
        await c.query(`insert into attendance_events (session_id, kind, lat, lng, distance_m, accuracy_m) values ($1, $2, $3, $4, $5, $6)`, [s.id, kind, p.lat, p.lng, dist, p.accuracy]);
      }
      await c.query(
        `update attendance_sessions set last_seen_at = now(), last_lat = $2, last_lng = $3, last_accuracy_m = $4, last_distance_m = $5,
                outside = $6, outside_streak = $7, alerts = $8, signal_lost = false where id = $1`,
        [s.id, p.lat, p.lng, p.accuracy, d, outside, streak, alerts],
      );
      return { distance: Math.round(d), radius: s.radius_m as number, outside, accuracy: Math.round(p.accuracy), changed: events.length > 0 };
    });
    n.flush();
    if (!result) throw notFound('You are not punched in');
    if (result.changed) publish({ orgId: me.organizationId, topic: 'attendance' });
    res.json({ data: result });
  }),
);

// ---------- Punch out ----------
attendanceRouter.post(
  '/punch-out',
  ah(async (req, res) => {
    const me = req.user!;
    const p = position.partial().parse(req.body ?? {});
    const { rows } = await pool.query(
      `update attendance_sessions set punch_out_at = now(), out_lat = $2, out_lng = $3, out_reason = 'MANUAL'
        where user_id = $1 and punch_out_at is null returning id`,
      [me.id, p.lat ?? null, p.lng ?? null],
    );
    if (!rows[0]) throw notFound('You are not punched in');
    publish({ orgId: me.organizationId, topic: 'attendance' });
    const { rows: s } = await pool.query(`select ${sessionColumns} from attendance_sessions s where s.id = $1`, [rows[0].id]);
    res.json({ data: s[0] });
  }),
);

// ---------- Live board: who is in right now, and today's hours (leads & admins see their people) ----------
attendanceRouter.get(
  '/today',
  ah(async (req, res) => {
    const me = req.user!;
    const tz = await tzOf(pool, me.organizationId);
    const sc = scopeSql(me);
    const { rows } = await pool.query(
      `select u.id as user_id, p.full_name, p.designation, p.employment_type, u.role,
              (select row_to_json(x) from (select ${sessionColumns} from attendance_sessions s where s.user_id = u.id and s.punch_out_at is null) x) as open_session,
              (select min(punch_in_at) from attendance_sessions s where s.user_id = u.id and s.work_date = (now() at time zone $${sc.args.length + 1})::date) as first_in,
              (select coalesce(sum(extract(epoch from (coalesce(punch_out_at, now()) - punch_in_at))), 0)::int from attendance_sessions s
                where s.user_id = u.id and s.work_date = (now() at time zone $${sc.args.length + 1})::date) as today_seconds,
              (select coalesce(sum(alerts), 0)::int from attendance_sessions s where s.user_id = u.id and s.work_date = (now() at time zone $${sc.args.length + 1})::date) as today_alerts
         from users u join employee_profiles p on p.user_id = u.id
        where ${sc.sql} and u.deleted_at is null and u.status = 'ACTIVE'
        order by (u.id = $${sc.args.length + 2}) desc, p.full_name`,
      [...sc.args, tz, me.id],
    );
    res.json({ data: rows });
  }),
);

// ---------- Report: hours worked per person per day ----------
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
attendanceRouter.get(
  '/report',
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({ from: ymd, to: ymd, userId: z.string().uuid().optional(), format: z.enum(['json', 'csv']).default('json') }).parse(req.query);
    if (q.from > q.to) throw badRequest('"From" must be before "To"');
    if ((Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 > 92) throw badRequest('Choose a range of up to 3 months');
    const sc = scopeSql(me);
    const args: unknown[] = [...sc.args, q.from, q.to];
    let extra = '';
    if (q.userId) { args.push(q.userId); extra = ` and u.id = $${args.length}`; }
    const { rows } = await pool.query(
      `select u.id as user_id, p.full_name, p.employee_code, p.employment_type, s.work_date::text as work_date,
              count(*)::int as sessions, min(s.punch_in_at) as first_in,
              max(coalesce(s.punch_out_at, now())) as last_out, bool_or(s.punch_out_at is null) as still_in,
              sum(extract(epoch from (coalesce(s.punch_out_at, now()) - s.punch_in_at)))::int as seconds,
              sum(s.alerts)::int as alerts, bool_or(s.out_reason = 'AUTO') as auto_closed
         from attendance_sessions s join users u on u.id = s.user_id join employee_profiles p on p.user_id = u.id
        where ${sc.sql} and s.work_date between $${sc.args.length + 1} and $${sc.args.length + 2}${extra}
        group by u.id, p.full_name, p.employee_code, p.employment_type, s.work_date
        order by s.work_date desc, p.full_name`,
      args,
    );
    if (q.format === 'csv') {
      const tz = await tzOf(pool, me.organizationId);
      const t = (d: string | Date) => new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: tz });
      const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const lines = [['Date', 'Name', 'Employee ID', 'Type', 'First in', 'Last out', 'Hours', 'Sessions', 'Out-of-range alerts', 'Note'].join(',')];
      for (const r of rows) lines.push([r.work_date, r.full_name, r.employee_code, r.employment_type, t(r.first_in), r.still_in ? 'Still in' : t(r.last_out),
        (r.seconds / 3600).toFixed(2), r.sessions, r.alerts, r.auto_closed ? 'Auto punched out' : ''].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="attendance_${q.from}_to_${q.to}.csv"`);
      res.send('\uFEFF' + lines.join('\n'));
      return;
    }
    res.json({ data: rows });
  }),
);

// ---------- One person's sessions for a day, with alerts ----------
attendanceRouter.get(
  '/sessions',
  ah(async (req, res) => {
    const me = req.user!;
    const q = z.object({ userId: z.string().uuid(), date: ymd }).parse(req.query);
    const sc = scopeSql(me);
    const { rows: ok } = await pool.query(`select 1 from users u where ${sc.sql} and u.id = $${sc.args.length + 1}`, [...sc.args, q.userId]);
    if (!ok[0]) throw notFound('Person not found');
    const { rows } = await pool.query(
      `select ${sessionColumns},
              coalesce((select json_agg(e order by e.at) from (select kind, at, lat, lng, distance_m, accuracy_m from attendance_events where session_id = s.id) e), '[]') as events
         from attendance_sessions s where s.user_id = $1 and s.work_date = $2 order by s.punch_in_at`,
      [q.userId, q.date],
    );
    res.json({ data: rows });
  }),
);
