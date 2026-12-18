/**
 * Attendance background checks (run every minute with the reminder scheduler):
 *  - no location from a punched-in device for SIGNAL_LOST_MINUTES → tell their lead and admins once
 *  - sessions left open for AUTO_PUNCH_OUT_HOURS → punch out automatically at the last known time
 */
import { withTransaction } from '../../db/pool.js';
import { publish } from '../../services/realtime.js';
import { Notifier } from '../notifications/notifier.js';
import { AUTO_PUNCH_OUT_HOURS, SIGNAL_LOST_MINUTES, alertWatchers } from './attendance.routes.js';

export async function runAttendanceChecks(): Promise<{ signalLost: number; autoClosed: number }> {
  const n = new Notifier();
  const orgs = new Set<string>();
  const result = await withTransaction(async (c) => {
    const { rows: lock } = await c.query('select pg_try_advisory_xact_lock(727003) as ok');
    if (!lock[0].ok) return { signalLost: 0, autoClosed: 0 };

    const { rows: closed } = await c.query(
      `update attendance_sessions set punch_out_at = greatest(last_seen_at, punch_in_at), out_reason = 'AUTO', out_lat = last_lat, out_lng = last_lng
        where punch_out_at is null and punch_in_at < now() - make_interval(hours => $1) returning organization_id`,
      [AUTO_PUNCH_OUT_HOURS],
    );
    closed.forEach((r) => orgs.add(r.organization_id));

    const { rows: quiet } = await c.query(
      `update attendance_sessions set signal_lost = true
        where punch_out_at is null and not signal_lost and last_seen_at < now() - make_interval(mins => $1)
        returning id, user_id, organization_id, last_seen_at, last_lat, last_lng`,
      [SIGNAL_LOST_MINUTES],
    );
    for (const s of quiet) {
      orgs.add(s.organization_id);
      await c.query(`insert into attendance_events (session_id, kind, at, lat, lng) values ($1, 'SIGNAL_LOST', now(), $2, $3)`, [s.id, s.last_lat, s.last_lng]);
      await alertWatchers(c, n, s.user_id, 'ATTENDANCE_SIGNAL_LOST', (name) => ({
        title: `${name}'s location isn't updating`,
        body: `They're punched in, but no location has arrived for ${SIGNAL_LOST_MINUTES}+ minutes (app closed, phone off or location turned off).`,
      }), `att-lost:${s.id}:${new Date(s.last_seen_at).getTime()}`);
    }
    return { signalLost: quiet.length, autoClosed: closed.length };
  });
  n.flush();
  orgs.forEach((orgId) => publish({ orgId, topic: 'attendance' }));
  return result;
}
