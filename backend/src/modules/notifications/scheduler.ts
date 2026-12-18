/**
 * Deadline reminders and overdue alerts (spec §9, §16). Runs every few minutes; a transaction-level
 * advisory lock means only one server instance does the work at a time. Dedupe keys include the
 * deadline, so each reminder is sent once per deadline — and again if the deadline is moved.
 *
 * On Render's free tier the server sleeps when idle, so reminders go out when it next wakes
 * (an external uptime ping during office hours keeps this timely; see the deployment guide).
 */
import { withTransaction } from '../../db/pool.js';
import { logger } from '../../utils/logger.js';
import { Notifier } from './notifier.js';
import { runAttendanceChecks } from '../attendance/monitor.js';

const fmt = (d: Date) => d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export async function runReminders(): Promise<{ reminders: number; overdue: number }> {
  const n = new Notifier();
  const result = await withTransaction(async (c) => {
    const { rows: lock } = await c.query('select pg_try_advisory_xact_lock(727002) as ok');
    if (!lock[0].ok) return { reminders: 0, overdue: 0 };
    let reminders = 0;
    let overdue = 0;

    // 1. Deadline approaching: within each organization's reminder window, for people who want reminders.
    const { rows: due } = await c.query(
      `select a.id as aid, a.assignee_id, t.id as task_id, t.title, t.deadline_at
         from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null
         join users u on u.id = a.assignee_id and u.status = 'ACTIVE'
         join organization_settings os on os.organization_id = t.organization_id
         left join notification_preferences np on np.user_id = a.assignee_id
        where a.is_active and a.status <> 'COMPLETED' and coalesce(np.deadline_reminders, true)
          and t.deadline_at > now() and t.deadline_at <= now() + make_interval(hours => os.deadline_reminder_hours)`,
    );
    for (const r of due) {
      const id = await n.add(c, {
        userId: r.assignee_id, type: 'DEADLINE_REMINDER', taskId: r.task_id, dedupeKey: `due:${r.aid}:${new Date(r.deadline_at).getTime()}`,
        title: `Due soon: ${r.title}`, body: `This task is due ${fmt(new Date(r.deadline_at))}.`, email: true,
      });
      if (id) reminders++;
    }

    // 2. Overdue: tell the assignee and the task creator once per deadline.
    const { rows: late } = await c.query(
      `select a.id as aid, a.assignee_id, t.id as task_id, t.title, t.deadline_at, t.created_by, ap.full_name as assignee_name
         from task_assignments a join tasks t on t.id = a.task_id and t.deleted_at is null
         join users u on u.id = a.assignee_id and u.status = 'ACTIVE'
         join employee_profiles ap on ap.user_id = a.assignee_id
        where a.is_active and a.status <> 'COMPLETED' and t.deadline_at < now()
          and t.deadline_at > now() - interval '30 days'`, // don't flood people about very old work on first run
    );
    for (const r of late) {
      const key = `${r.aid}:${new Date(r.deadline_at).getTime()}`;
      const a = await n.add(c, {
        userId: r.assignee_id, type: 'TASK_OVERDUE', taskId: r.task_id, dedupeKey: `overdue:${key}`,
        title: `Overdue: ${r.title}`, body: `The deadline was ${fmt(new Date(r.deadline_at))}. Update your progress or flag a blocker.`, email: true,
      });
      if (r.created_by !== r.assignee_id)
        await n.add(c, {
          userId: r.created_by, type: 'TASK_OVERDUE', taskId: r.task_id, dedupeKey: `overdue-creator:${key}`,
          title: `Overdue: ${r.title}`, body: `${r.assignee_name} hasn't completed this task; it was due ${fmt(new Date(r.deadline_at))}.`, email: true,
        });
      if (a) overdue++;
    }
    return { reminders, overdue };
  });
  n.flush();
  return result;
}

let timer: NodeJS.Timeout | null = null;
let attendanceTimer: NodeJS.Timeout | null = null;
export function startReminderScheduler(intervalMs = 5 * 60_000) {
  const tick = () => runReminders().then((r) => (r.reminders || r.overdue) && logger.info(r, 'Reminders sent')).catch((err) => logger.error({ err }, 'Reminder run failed'));
  // Attendance needs finer timing: "location not updating" should be noticed within about a minute.
  const attendance = () => runAttendanceChecks().then((r) => (r.signalLost || r.autoClosed) && logger.info(r, 'Attendance checks')).catch((err) => logger.error({ err }, 'Attendance check failed'));
  timer ??= setInterval(tick, intervalMs);
  attendanceTimer ??= setInterval(attendance, 60_000);
  timer.unref(); attendanceTimer.unref();
  setTimeout(() => { tick(); attendance(); }, 10_000).unref(); // shortly after boot (e.g. when Render wakes the service)
}
export const stopReminderScheduler = () => {
  if (timer) clearInterval(timer);
  if (attendanceTimer) clearInterval(attendanceTimer);
  timer = null; attendanceTimer = null;
};
