import { env } from '../../config/env.js';
import type { Db } from '../../db/pool.js';
import { actionEmail, sendMail } from '../../services/mailer.js';
import { issueActionToken } from '../auth/actionTokens.js';

/**
 * Issues an invitation and emails it. When email isn't configured or fails, the link is returned
 * so the person creating the account can pass it on securely — no temporary password is ever made.
 */
export async function sendInvite(db: Db, u: { id: string; email: string; fullName: string; orgName: string; invitedBy: string }) {
  const token = await issueActionToken(db, u.id, 'INVITE');
  const url = `${env.APP_URL}/activate?token=${token}`;
  const sent = await sendMail({
    to: u.email,
    subject: `You're invited to ${u.orgName} on OfficeFlow`,
    ...actionEmail({
      heading: `Welcome to ${u.orgName}`,
      intro: `Hi ${u.fullName}, ${u.invitedBy} has created your OfficeFlow account. Set your password to start receiving and updating your tasks.`,
      cta: 'Activate my account',
      url,
      footer: 'This invitation expires in 48 hours and can be used once.',
    }),
  });
  return { emailSent: sent, inviteUrl: sent ? undefined : url };
}

export async function sendResetLink(db: Db, u: { id: string; email: string; fullName: string; requestedBy: string }) {
  const token = await issueActionToken(db, u.id, 'PASSWORD_RESET');
  const url = `${env.APP_URL}/reset-password?token=${token}`;
  const sent = await sendMail({
    to: u.email,
    subject: 'Reset your OfficeFlow password',
    ...actionEmail({
      heading: 'Set a new password',
      intro: `Hi ${u.fullName}, ${u.requestedBy} has sent you a link to set a new OfficeFlow password.`,
      cta: 'Choose a new password',
      url,
      footer: 'This link expires in 1 hour and can be used once.',
    }),
  });
  return { emailSent: sent, resetUrl: sent ? undefined : url };
}
