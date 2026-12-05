import { NextResponse, type NextRequest } from 'next/server';
import pg from 'pg';
import { readWebhookBody, verifyWebhook } from '../../../../../milestone/webhook.mjs';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function POST(request: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 1024 * 1024); } catch { return new NextResponse('Payload too large.', { status: 413 }); }
  if (!verifyWebhook(raw, request.headers.get('x-hub-signature-256'), secret)) return new NextResponse('Invalid signature.', { status: 401 });
  if (request.headers.get('x-github-event') !== 'issues') return new NextResponse(null, { status: 202 });
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return new NextResponse('Invalid JSON.', { status: 400 }); }
  if (payload.action !== 'opened') return new NextResponse(null, { status: 202 });
  const repoId = payload.repository?.id, name = payload.repository?.full_name, installation = payload.installation?.id, number = payload.issue?.number;
  const delivery = request.headers.get('x-github-delivery');
  if (!delivery || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(delivery) || ![repoId, installation, number].every(value => Number.isSafeInteger(value) && value > 0) || typeof name !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name)) return new NextResponse('Invalid event.', { status: 400 });
  try {
    await pool.query('INSERT INTO github_deliveries (delivery_id, payload) VALUES ($1,$2::jsonb) ON CONFLICT (delivery_id) DO NOTHING', [delivery, JSON.stringify({ repoId, name, installation, number })]);
    return new NextResponse(null, { status: 202 });
  } catch (error) {
    console.error('GitHub webhook could not persist delivery:', error instanceof Error ? error.message : 'unknown error');
    return new NextResponse('Unable to persist delivery.', { status: 503 });
  }
}
