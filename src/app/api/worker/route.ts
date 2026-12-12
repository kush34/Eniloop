import pg from 'pg';
import { tick } from '../../../worker/runtime/worker.ts';
import { equal } from '../../../lib/github';
import { after } from 'next/server';
import { processWhatsAppInbox } from '../../../lib/whatsapp-bot';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

// Invoked by Vercel Cron, which sends CRON_SECRET as a bearer token.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !equal(request.headers.get('authorization'), `Bearer ${secret}`)) return new Response('Unauthorized', { status: 401 });
  if (process.env.WHATSAPP_APP_SECRET) await processWhatsAppInbox(task => after(task));
  if (process.env.WORKER_MODE === 'external') return Response.json({ ok: true, worker: 'external' });
  await tick(pool);
  return Response.json({ ok: true });
}
