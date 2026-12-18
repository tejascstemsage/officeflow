import { publish } from '../../services/realtime.js';
/**
 * Central notification service (spec §16).
 * 1. The in-app notification is written in the SAME transaction as the change that caused it.
 * 2. Email / WhatsApp deliveries are queued in notification_delivery_logs (the outbox) in that
 *    transaction too — or recorded as SKIPPED with the reason — and a background worker sends them
 *    with retries. Nothing is sent for a change that rolled back, and nothing is sent twice:
 *    (user, dedupe_key) and (notification, channel) are unique.
 */
import { features } from '../../config/env.js';
import type { Db } from '../../db/pool.js';
import { WHATSAPP_TEMPLATES } from '../../services/whatsapp.js';
import { kickOutbox } from './outbox.js';

export type NoteType =
  | 'TASK_ASSIGNED' | 'TASK_REASSIGNED' | 'TASK_BLOCKED' | 'TASK_UNBLOCKED' | 'TASK_COMPLETED' | 'TASK_UPDATED'
  | 'TASK_DELETED' | 'TASK_PROGRESS' | 'DEADLINE_REMINDER' | 'TASK_OVERDUE'
  | 'ATTENDANCE_OUT_OF_RANGE' | 'ATTENDANCE_BACK_IN_RANGE' | 'ATTENDANCE_SIGNAL_LOST';

export interface Note {
  userId: string;
  type: NoteType;
  title: string;
  body: string;
  taskId: string | null;
  dedupeKey?: string;
  /** Send an email too. A string gives a fuller email text than the in-app body. */
  email?: boolean | string | { heading: string; intro: string };
  /** Set internally for personal (self-assigned) tasks: in-app only. */
  personal?: boolean;
}

interface Recipient {
  email: string; status: string; in_app: boolean | null; pref_email: boolean | null; pref_whatsapp: boolean | null;
  whatsapp_number: string | null; whatsapp_opt_in: boolean | null; org_email: boolean | null; org_whatsapp: boolean | null;
}

export class Notifier {
  private queued = 0;

  private recipients = new Set<string>();

  async add(db: Db, n: Note): Promise<string | undefined> {
    this.recipients.add(n.userId);
    const { rows: r } = await db.query<Recipient>(
      `select u.email, u.status, np.in_app, np.email as pref_email, np.whatsapp as pref_whatsapp,
              p.whatsapp_number, p.whatsapp_opt_in, os.email_enabled as org_email, os.whatsapp_enabled as org_whatsapp
         from users u left join notification_preferences np on np.user_id = u.id
         left join employee_profiles p on p.user_id = u.id
         left join organization_settings os on os.organization_id = u.organization_id
        where u.id = $1`,
      [n.userId],
    );
    const who = r[0];
    if (!who) return undefined;

    // Personal tasks: things you assigned to yourself never use email/WhatsApp and never notify you
    // about your own actions. They live on your own dashboard; deadline reminders and overdue alerts
    // still appear in the app (bell), but are not emailed.
    if (n.taskId) {
      const { rows: t } = await db.query<{ mine: boolean; self_assigned: boolean; only_me: boolean }>(
        `select t.created_by = $2 as mine,
                exists (select 1 from task_assignments a where a.task_id = t.id and a.assignee_id = $2) as self_assigned,
                not exists (select 1 from task_assignments a where a.task_id = t.id and a.assignee_id <> $2) as only_me
           from tasks t where t.id = $1`,
        [n.taskId, n.userId],
      );
      const k = t[0];
      if (k?.mine && k.self_assigned) {
        const ownAction = ['TASK_ASSIGNED', 'TASK_REASSIGNED', 'TASK_UPDATED', 'TASK_DELETED'].includes(n.type);
        const ownProgress = ['TASK_PROGRESS', 'TASK_COMPLETED', 'TASK_BLOCKED', 'TASK_UNBLOCKED'].includes(n.type) && k.only_me;
        if (ownAction || ownProgress) return undefined;
        n = { ...n, email: false, personal: true };
      }
    }

    const { rows } = await db.query(
      `insert into notifications(user_id, type, title, body, task_id, dedupe_key, show_in_app, email_body)
       values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (user_id, dedupe_key) do nothing returning id`,
      [n.userId, n.type, n.title, n.body, n.taskId, n.dedupeKey ?? null, who.in_app ?? true, typeof n.email === 'string' ? n.email : typeof n.email === 'object' ? n.email.intro : null],
    );
    const id = rows[0]?.id as string | undefined;
    if (!id) return undefined; // duplicate (dedupe key already used) → no second delivery either

    if (n.email) {
      const skip =
        who.status !== 'ACTIVE' ? 'Account is not active'
        : who.org_email === false ? 'Email notifications are turned off for the organization'
        : who.pref_email === false ? 'Recipient turned off email notifications'
        : !features.email ? 'Email is not configured on the server'
        : null;
      await this.enqueue(db, id, 'EMAIL', who.email, skip);
    }
    if (WHATSAPP_TEMPLATES[n.type] && !n.personal) {
      const skip =
        !features.whatsapp ? 'WhatsApp is not configured on the server'
        : who.org_whatsapp !== true ? 'WhatsApp is turned off for the organization'
        : !who.whatsapp_opt_in ? 'Recipient has not consented to WhatsApp messages'
        : who.pref_whatsapp === false ? 'Recipient turned off WhatsApp notifications'
        : !who.whatsapp_number ? 'No WhatsApp number on file'
        : who.status !== 'ACTIVE' ? 'Account is not active'
        : null;
      // Only log WhatsApp skips when the feature is actually set up, to keep the log meaningful.
      if (!skip || features.whatsapp) await this.enqueue(db, id, 'WHATSAPP', who.whatsapp_number ?? '-', skip);
    }
    return id;
  }

  private async enqueue(db: Db, notificationId: string, channel: 'EMAIL' | 'WHATSAPP', recipient: string, skip: string | null) {
    await db.query(
      `insert into notification_delivery_logs(notification_id, channel, recipient, status, skip_reason)
       values ($1,$2,$3,$4,$5) on conflict (notification_id, channel) do nothing`,
      [notificationId, channel, recipient, skip ? 'SKIPPED' : 'QUEUED', skip],
    );
    if (!skip) this.queued++;
  }

  /** Call after the transaction commits: wakes the outbox worker so delivery is near-instant. */
  flush() {
    if (this.queued) kickOutbox();
    this.queued = 0;
    // New in-app notifications: refresh the bell on the recipients' open screens right away.
    if (this.recipients.size) publish({ userIds: [...this.recipients], topic: 'notifications' });
    this.recipients.clear();
  }
}
