import { NextResponse, type NextRequest } from 'next/server';
import { after } from 'next/server';
import pg from 'pg';
import { readWebhookBody, verifyWebhook } from '../../../../../milestone/webhook.ts';
import { scheduleWorkerTick } from '../../../../../milestone/worker.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured.', { status: 503 });
  let raw: Buffer;
  try { raw = await readWebhookBody(request, 1024 * 1024); } catch { return new NextResponse('Payload too large.', { status: 413 }); }
  if (!verifyWebhook(raw, request.headers.get('x-hub-signature-256'), secret)) return new NextResponse('Invalid signature.', { status: 401 });
  const event = request.headers.get('x-github-event');
  const inline = event === 'pull_request_review_comment';
  if (event !== 'issues' && event !== 'issue_comment' && !inline) return new NextResponse(null, { status: 202 });
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return new NextResponse('Invalid JSON.', { status: 400 }); }
  if ((event === 'issues' && payload.action !== 'opened') || (event !== 'issues' && payload.action !== 'created')) return new NextResponse(null, { status: 202 });
  const repoId = payload.repository?.id, name = payload.repository?.full_name, installation = payload.installation?.id, number = inline ? payload.pull_request?.number : payload.issue?.number;
  const delivery = request.headers.get('x-github-delivery');
  if (!delivery || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(delivery) || ![repoId, installation, number].every(value => Number.isSafeInteger(value) && value > 0) || typeof name !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(name)) return new NextResponse('Invalid event.', { status: 400 });
  try {
    let accepted: object = { repoId, name, installation, number };
    if (event !== 'issues') {
      const comment = payload.comment, sender = payload.sender;
      if (!Number.isSafeInteger(comment?.id) || comment.id < 1 || typeof comment.body !== 'string' || comment.body.length > 65536 ||
          !Number.isSafeInteger(sender?.id) || sender.id < 1 || typeof sender.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(sender.login) || sender.type !== 'User') return new NextResponse(null, { status: 202 });
      accepted = { kind: 'comment', repoId, name, installation, number, commentId: comment.id, body: comment.body, senderId: sender.id, senderLogin: sender.login, pullRequest: inline || !!payload.issue?.pull_request, ...(inline ? { inline: true, path: comment.path, line: comment.line ?? comment.original_line, hunk: typeof comment.diff_hunk === 'string' ? comment.diff_hunk.slice(-4000) : undefined } : {}) };
    }
    await pool.query('INSERT INTO github_deliveries (delivery_id, payload) VALUES ($1,$2::jsonb) ON CONFLICT (delivery_id) DO NOTHING', [delivery, JSON.stringify(accepted)]);
    scheduleWorkerTick(pool, after);
    return new NextResponse(null, { status: 202 });
  } catch (error) {
    console.error('GitHub webhook could not persist delivery:', error instanceof Error ? error.message : 'unknown error');
    return new NextResponse('Unable to persist delivery.', { status: 503 });
  }
}
