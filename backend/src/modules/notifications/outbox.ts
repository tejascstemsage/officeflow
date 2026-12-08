/**
 * Outbox worker: delivers QUEUED email / WhatsApp notifications with retries.
 * Claiming uses a lease (next_attempt_at pushed forward + attempts incremented, committed before
 * sending) with SKIP LOCKED, so several server instances never send the same message twice.
 * Retry schedule: 1, 2, 4, 8 minutes, then FAILED after 5 attempts. Permanent errors fail at once.
 */
import { env } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { actionEmail, deliverMail } from '../../services/mailer.js';
import { sendWhatsAppTemplate, WHATSAPP_TEMPLATES } from '../../services/whatsapp.js';
import { logger } from '../../utils/logger.js';

export const MAX_ATTEMPTS = 5;
const LEASE_MINUTES = 5;

interface Job {
  id: string; channel: 'EMAIL' | 'WHATSAPP'; recipient: string; attempts: number;
  type: string; title: string; body: string; email_body: string | null; task_id: string | null; org_name: string;
}

export async function processOutbox(limit = 20): Promise<{ sent: number; failed: number; retried: number }> {
  const { rows: jobs } = await pool.query<Job>(
    `with claimed as (
       select d.id from notification_delivery_logs d
        where d.status = 'QUEUED' and d.next_attempt_at <= now()
        order by d.next_attempt_at limit $1 for update skip locked)
     update notification_delivery_logs d set attempts = d.attempts + 1, next_attempt_at = now() + make_interval(mins => ${LEASE_MINUTES})
       from claimed where d.id = claimed.id
     returning d.id, d.channel, d.recipient, d.attempts,
       (select n.type from notifications n where n.id = d.notification_id),
       (select n.title from notifications n where n.id = d.notification_id),
       (select n.body from notifications n where n.id = d.notification_id),
       (select n.email_body from notifications n where n.id = d.notification_id),
       (select n.task_id from notifications n where n.id = d.notification_id),
       (select o.name from notifications n join users u on u.id = n.user_id join organizations o on o.id = u.organization_id where n.id = d.notification_id) as org_name`,
    [limit],
  );
  const out = { sent: 0, failed: 0, retried: 0 };
  for (const j of jobs) {
    const url = j.task_id ? `${env.APP_URL}/tasks/${j.task_id}` : `${env.APP_URL}/notifications`;
    const r =
      j.channel === 'EMAIL'
        ? await deliverMail({
            to: j.recipient,
            subject: j.title,
            ...actionEmail({
              heading: j.title, intro: j.email_body ?? j.body, cta: j.task_id ? 'Open task' : 'Open OfficeFlow', url,
              footer: `You're receiving this from ${j.org_name} on OfficeFlow. Change what you receive under Settings → Notifications.`,
            }),
          })
        : await sendWhatsAppTemplate(j.recipient, WHATSAPP_TEMPLATES[j.type] ?? 'officeflow_generic', [j.title, j.body]);

    if (r.ok) {
      await pool.query(`update notification_delivery_logs set status = 'SENT', provider_message_id = $2, last_error = null where id = $1`, [j.id, r.id ?? null]);
      out.sent++;
      continue;
    }
    const permanent = ('permanent' in r && r.permanent) || ('disabled' in r && r.disabled);
    if (permanent || j.attempts >= MAX_ATTEMPTS) {
      await pool.query(`update notification_delivery_logs set status = 'FAILED', last_error = $2 where id = $1`, [j.id, r.error]);
      out.failed++;
      logger.warn({ id: j.id, channel: j.channel, err: r.error }, 'Notification delivery failed permanently');
    } else {
      const backoff = 2 ** (j.attempts - 1); // 1, 2, 4, 8 minutes
      await pool.query(
        `update notification_delivery_logs set last_error = $2, next_attempt_at = now() + make_interval(mins => $3) where id = $1`,
        [j.id, r.error, backoff],
      );
      out.retried++;
    }
  }
  return out;
}

let timer: NodeJS.Timeout | null = null;
let running = false;
let again = false;

/** Process now (debounced). Safe to call often — e.g. after every commit that queued something. */
export function kickOutbox() {
  if (env.NODE_ENV === 'test') return; // tests call processOutbox() explicitly
  if (running) { again = true; return; }
  running = true;
  setImmediate(async () => {
    try { await processOutbox(); } catch (err) { logger.error({ err }, 'Outbox run failed'); }
    running = false;
    if (again) { again = false; kickOutbox(); }
  });
}

export function startOutboxWorker(intervalMs = 30_000) {
  timer ??= setInterval(kickOutbox, intervalMs);
  timer.unref();
  kickOutbox();
}
export const stopOutboxWorker = () => { if (timer) clearInterval(timer); timer = null; };
