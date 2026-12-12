import { after, type NextRequest } from 'next/server';
import pg from 'pg';
import { equal } from '../../../../lib/github';
import { processWhatsAppInbox } from '../../../../lib/whatsapp-bot';
import { verifyWhatsAppWebhook, whatsAppMessages } from '../../../../lib/whatsapp-webhook';
import { readWebhookBody } from '../../../../worker/github/webhook.ts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function GET(request: NextRequest) {
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  const query = request.nextUrl.searchParams;
  if (!token || query.get('hub.mode') !== 'subscribe' || !equal(query.get('hub.verify_token'), token)) return new Response('Forbidden', { status: 403 });
  return new Response(query.get('hub.challenge') || '', { status: 200 });
}

export async function POST(request: NextRequest) {
  const secret = process.env.WHATSAPP_APP_SECRET, phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!secret || !phoneId) return new Response('WhatsApp is not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 262144); } catch { return new Response('Payload too large.', { status: 413 }); }
  if (!verifyWhatsAppWebhook(raw, request.headers.get('x-hub-signature-256'), secret)) return new Response('Invalid signature.', { status: 401 });
  let payload: unknown;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return new Response('Invalid JSON.', { status: 400 }); }
  const messages = whatsAppMessages(payload, phoneId);
  try {
    for (const message of messages) await pool.query('INSERT INTO whatsapp_inbox (message_id, phone, body) VALUES ($1,$2,$3) ON CONFLICT (message_id) DO NOTHING', [message.id, message.from, message.text]);
  } catch { return new Response('Unable to queue message.', { status: 503 }); }
  if (messages.length) after(async () => {
    for (let i = 0; i < messages.length; i++) await processWhatsAppInbox(task => after(task));
  });
  return new Response('OK');
}
