/**
 * Optional WhatsApp Business Cloud API. Business-initiated messages must use templates that
 * Meta has approved, and Meta charges per delivered template message — so this is off unless
 * WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set AND the organization enables it AND
 * the recipient has opted in. Without configuration nothing is ever sent and nothing else breaks.
 */
import { env, features } from '../config/env.js';

const GRAPH = 'https://graph.facebook.com/v21.0';

/** Template names (create and get these approved in Meta Business Manager, each with 2 body variables: {{1}} title, {{2}} detail). */
export const WHATSAPP_TEMPLATES: Record<string, string> = {
  TASK_ASSIGNED: 'officeflow_task_assigned',
  DEADLINE_REMINDER: 'officeflow_deadline_reminder',
  TASK_OVERDUE: 'officeflow_task_overdue',
  TASK_BLOCKED: 'officeflow_task_blocked',
  TASK_COMPLETED: 'officeflow_task_completed',
};

export type WaResult = { ok: true; id?: string } | { ok: false; error: string; permanent?: boolean };

export async function sendWhatsAppTemplate(to: string, template: string, params: string[]): Promise<WaResult> {
  if (!features.whatsapp) return { ok: false, error: 'WhatsApp is not configured', permanent: true };
  try {
    const res = await fetch(`${GRAPH}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: template,
          language: { code: env.WHATSAPP_TEMPLATE_LANG },
          components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: text.slice(0, 900) })) }],
        },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string; code?: number } };
    if (!res.ok) {
      // 4xx other than rate limits won't fix themselves (bad number, unapproved template, no consent window).
      const permanent = res.status >= 400 && res.status < 500 && res.status !== 429;
      return { ok: false, error: `WhatsApp ${res.status}: ${body.error?.message ?? 'request failed'}`.slice(0, 300), permanent };
    }
    return { ok: true, id: body.messages?.[0]?.id };
  } catch (err) {
    return { ok: false, error: (err as Error).message.slice(0, 300) };
  }
}
