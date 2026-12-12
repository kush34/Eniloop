import { randomUUID } from 'node:crypto';
import type { Db } from '../runtime/shared.ts';

type Notification = { id: string; phone: string; status: string; run_id: string; repository: string; repository_id: string | null; issue_number: number | null; title: string | null; linked: boolean };

/** Deliver durable run updates through an approved Meta template, including outside the 24-hour window. */
export async function processWhatsAppNotification(pool: Db, request: typeof fetch = fetch): Promise<boolean> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN, phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const template = process.env.WHATSAPP_NOTIFICATION_TEMPLATE, version = process.env.WHATSAPP_API_VERSION || 'v23.0', base = process.env.BASE_URL;
  if (!token || !phoneId || !template || !base) return false;
  if (!/^\d+$/.test(phoneId) || !/^v\d{1,2}\.0$/.test(version) || !/^[a-z0-9_]+$/.test(template)) throw new Error('Invalid WhatsApp notification configuration.');
  const origin = new URL(base);
  if (origin.origin !== base || (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname)))) throw new Error('Invalid BASE_URL.');
  const lease = randomUUID();
  const claimed = await pool.query<Notification>(`WITH item AS (
    SELECT id FROM whatsapp_notifications WHERE completed_at IS NULL AND available_at <= now() AND (lease_until IS NULL OR lease_until < now()) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
  ), claimed AS (
    UPDATE whatsapp_notifications SET lease_token=$1, lease_until=now()+interval '2 minutes', attempts=attempts+1 FROM item WHERE whatsapp_notifications.id=item.id RETURNING whatsapp_notifications.*
  ) SELECT claimed.id::text, claimed.phone, claimed.status, claimed.run_id::text, r.repository, r.issue_number, r.issue_snapshot->>'title' AS title, r.issue_snapshot->>'_eniloo_repository_id' AS repository_id,
    EXISTS (SELECT 1 FROM whatsapp_links WHERE github_user_id=r.requester AND phone=claimed.phone) AS linked
    FROM claimed JOIN runs r ON r.id=claimed.run_id`, [lease]);
  const item = claimed.rows[0]; if (!item) return false;
  try {
    if (!item.linked) {
      await pool.query('UPDATE whatsapp_notifications SET completed_at=now(), lease_until=NULL, lease_token=NULL WHERE id=$1 AND lease_token=$2', [item.id, lease]);
      return true;
    }
    if (!/^[1-9]\d{4,14}$/.test(item.phone)) throw new Error('Invalid notification recipient.');
    const state = item.status === 'completed' ? 'completed' : item.status === 'stopped' ? 'cancelled' : 'failed';
    const issue = `${item.repository}${item.issue_number ? `#${item.issue_number}` : ''}`;
    const title = (item.title || 'Run').replace(/\s+/g, ' ').slice(0, 500);
    const link = `${base}/?tab=executions&run=${item.run_id}${item.repository_id && /^[1-9]\d{0,15}$/.test(item.repository_id) ? `&repo=${item.repository_id}` : ''}`;
    const response = await request(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ messaging_product: 'whatsapp', to: item.phone, type: 'template', template: { name: template, language: { code: process.env.WHATSAPP_NOTIFICATION_LANGUAGE || 'en_US' }, components: [{ type: 'body', parameters: [state, issue, title, link].map(text => ({ type: 'text', text })) }] } }),
    });
    if (!response.ok) throw new Error(`Meta returned HTTP ${response.status}.`);
    const body: unknown = await response.json();
    if (!(body && typeof body === 'object' && 'messages' in body && Array.isArray(body.messages) && body.messages[0]?.id)) throw new Error('Meta returned an invalid receipt.');
    await pool.query('UPDATE whatsapp_notifications SET completed_at=now(), lease_until=NULL, lease_token=NULL WHERE id=$1 AND lease_token=$2', [item.id, lease]);
  } catch (error) {
    await pool.query("UPDATE whatsapp_notifications SET lease_until=NULL, lease_token=NULL, available_at=now()+LEAST(interval '1 hour', interval '1 minute' * power(2, LEAST(attempts, 6))), last_error=$3 WHERE id=$1 AND lease_token=$2", [item.id, lease, error instanceof Error ? error.message.slice(0, 300) : 'Delivery failed']);
  }
  return true;
}
