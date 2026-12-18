import { Router } from 'express';
import { z } from 'zod';
import { features } from '../../config/env.js';
import { pool } from '../../db/pool.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { audit } from '../../services/audit.js';
import { ah } from '../../utils/async.js';

export const settingsRouter = Router();
settingsRouter.use(authenticate);

const prefCols = 'in_app, email, whatsapp, progress_updates, deadline_reminders';

/** The caller's own notification preferences, plus what is actually available to them. */
settingsRouter.get(
  '/notifications',
  ah(async (req, res) => {
    const me = req.user!;
    await pool.query('insert into notification_preferences(user_id) values ($1) on conflict do nothing', [me.id]);
    const { rows } = await pool.query(
      `select ${prefCols.split(', ').map((c) => 'np.' + c).join(', ')}, p.whatsapp_number, p.whatsapp_opt_in,
              os.email_enabled as org_email, os.whatsapp_enabled as org_whatsapp, os.deadline_reminder_hours
         from notification_preferences np join users u on u.id = np.user_id
         left join employee_profiles p on p.user_id = u.id left join organization_settings os on os.organization_id = u.organization_id
        where np.user_id = $1`,
      [me.id],
    );
    const r = rows[0];
    res.json({
      data: {
        ...r,
        available: {
          email: features.email && r.org_email !== false,
          whatsapp: features.whatsapp && r.org_whatsapp === true && Boolean(r.whatsapp_number),
        },
      },
    });
  }),
);

settingsRouter.put(
  '/notifications',
  ah(async (req, res) => {
    const me = req.user!;
    const body = z.object({
      inApp: z.boolean(), email: z.boolean(), whatsapp: z.boolean(), progressUpdates: z.boolean(), deadlineReminders: z.boolean(),
    }).partial().parse(req.body);
    const map = { inApp: 'in_app', email: 'email', whatsapp: 'whatsapp', progressUpdates: 'progress_updates', deadlineReminders: 'deadline_reminders' } as const;
    const sets: string[] = [];
    const vals: unknown[] = [me.id];
    for (const [k, col] of Object.entries(map)) if (k in body) { vals.push(body[k as keyof typeof body]); sets.push(`${col} = $${vals.length}`); }
    await pool.query('insert into notification_preferences(user_id) values ($1) on conflict do nothing', [me.id]);
    if (sets.length) await pool.query(`update notification_preferences set ${sets.join(', ')} where user_id = $1`, vals);
    // WhatsApp consent lives on the profile; turning WhatsApp on here is the person's own opt-in.
    if ('whatsapp' in body) await pool.query('update employee_profiles set whatsapp_opt_in = $2 where user_id = $1', [me.id, body.whatsapp]);
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'NOTIFICATION_PREFS_UPDATED', entityType: 'user', entityId: me.id, next: body, ip: req.ip });
    res.json({ data: { ok: true } });
  }),
);

// ---------- Organization settings (admin) ----------
settingsRouter.get(
  '/organization',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const org = req.user!.organizationId;
    await pool.query('insert into organization_settings(organization_id) values ($1) on conflict do nothing', [org]);
    const { rows } = await pool.query(
      `select o.name, o.logo_url, s.timezone, s.email_enabled, s.whatsapp_enabled, s.deadline_reminder_hours, s.max_upload_mb, s.attendance_radius_m
         from organizations o join organization_settings s on s.organization_id = o.id where o.id = $1`,
      [org],
    );
    res.json({ data: { ...rows[0], configured: features } });
  }),
);

settingsRouter.put(
  '/organization',
  requireRole('SUPER_ADMIN'),
  ah(async (req, res) => {
    const me = req.user!;
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      emailEnabled: z.boolean(),
      whatsappEnabled: z.boolean(),
      deadlineReminderHours: z.coerce.number().int().min(1).max(168),
      maxUploadMb: z.coerce.number().int().min(1).max(50),
      attendanceRadiusM: z.coerce.number().int().min(10).max(1000),
    }).partial().parse(req.body);
    await pool.query('insert into organization_settings(organization_id) values ($1) on conflict do nothing', [me.organizationId]);
    const { rows: before } = await pool.query(`select o.name, s.* from organizations o join organization_settings s on s.organization_id = o.id where o.id = $1`, [me.organizationId]);
    if (body.name) await pool.query('update organizations set name = $2 where id = $1', [me.organizationId, body.name]);
    const map = { emailEnabled: 'email_enabled', whatsappEnabled: 'whatsapp_enabled', deadlineReminderHours: 'deadline_reminder_hours', maxUploadMb: 'max_upload_mb', attendanceRadiusM: 'attendance_radius_m' } as const;
    const sets: string[] = [];
    const vals: unknown[] = [me.organizationId];
    for (const [k, col] of Object.entries(map)) if (k in body) { vals.push(body[k as keyof typeof body]); sets.push(`${col} = $${vals.length}`); }
    if (sets.length) await pool.query(`update organization_settings set ${sets.join(', ')} where organization_id = $1`, vals);
    await audit(pool, { organizationId: me.organizationId, actorId: me.id, action: 'ORG_SETTINGS_UPDATED', entityType: 'organization', entityId: me.organizationId, previous: before[0], next: body, ip: req.ip });
    res.json({ data: { ok: true } });
  }),
);
