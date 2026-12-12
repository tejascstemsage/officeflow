import nodemailer, { type Transporter } from 'nodemailer';
import { env, features } from '../config/env.js';
import { logger } from '../utils/logger.js';

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

let smtp: Transporter | null = null;

export type MailResult = { ok: true; id?: string } | { ok: false; error: string; disabled?: boolean; permanent?: boolean };

/** Sends one email and reports exactly what happened (used by the outbox for delivery logs and retries). */
export async function deliverMail(m: Mail): Promise<MailResult> {
  if (!features.email) return { ok: false, error: 'Email is not configured on the server', disabled: true };
  try {
    if (env.EMAIL_PROVIDER === 'smtp') {
      smtp ??= nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS?.replace(/\s+/g, '') },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 20_000,
      });
      const info = await smtp.sendMail({ from: env.EMAIL_FROM, to: m.to, subject: m.subject, html: m.html, text: m.text });
      return { ok: true, id: info.messageId };
    }
    const isResend = env.EMAIL_PROVIDER === 'resend';
    const res = await fetch(isResend ? 'https://api.resend.com/emails' : 'https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: isResend
        ? { Authorization: `Bearer ${env.EMAIL_API_KEY}`, 'Content-Type': 'application/json' }
        : { 'api-key': env.EMAIL_API_KEY!, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        isResend
          ? { from: env.EMAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text }
          : { sender: parseFrom(env.EMAIL_FROM!), to: [{ email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text },
      ),
    });
    if (!res.ok) {
      const permanent = [400, 401, 403, 422].includes(res.status);
      return { ok: false, error: `${env.EMAIL_PROVIDER} responded ${res.status}: ${(await res.text()).slice(0, 200)}`, permanent };
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string; messageId?: string };
    return { ok: true, id: body.id ?? body.messageId };
  } catch (err) {
    const e = err as Error & { code?: string; responseCode?: number };
    const permanent = e.code === 'EAUTH' || e.responseCode === 535;
    const msg = permanent
      ? `SMTP authentication failed (${e.responseCode ?? e.code}): check SMTP_USER and use a valid Gmail App Password`
      : e.message.slice(0, 300);
    return { ok: false, error: msg, permanent };
  }
}

/** Fire-and-check helper for account emails (invites, resets). Returns false (never throws). */
export async function sendMail(m: Mail): Promise<boolean> {
  if (!features.email) {
    // Dev convenience: show the message in the console so links can be clicked locally.
    if (env.NODE_ENV === 'development') logger.info({ to: m.to, subject: m.subject, text: m.text }, 'Email disabled — message logged instead');
    return false;
  }
  const r = await deliverMail(m);
  if (!r.ok) logger.error({ err: r.error, to: m.to }, 'Email send failed');
  return r.ok;
}

function parseFrom(from: string) {
  const m = from.match(/^(.*)<(.+)>$/);
  return m ? { name: m[1]!.trim().replace(/^"|"$/g, ''), email: m[2]!.trim() } : { email: from };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Minimal branded template; every interpolated value is HTML-escaped. */
export function actionEmail(o: { heading: string; intro: string; cta: string; url: string; footer: string }): Pick<Mail, 'html' | 'text'> {
  return {
    text: `${o.heading}\n\n${o.intro}\n\n${o.cta}: ${o.url}\n\n${o.footer}`,
    html: `<div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#0f172a">
  <h2 style="margin:0 0 12px;font-size:20px">${esc(o.heading)}</h2>
  <p style="line-height:1.6;color:#334155">${esc(o.intro)}</p>
  <p style="margin:28px 0"><a href="${esc(o.url)}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(o.cta)}</a></p>
  <p style="font-size:12px;color:#64748b;line-height:1.5">${esc(o.footer)}<br>If the button doesn't work, paste this link into your browser:<br>${esc(o.url)}</p>
</div>`,
  };
}
