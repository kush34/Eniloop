import { createHmac, timingSafeEqual } from 'node:crypto';

export function shouldProcessWebhookAction(event: string, action: string): boolean {
  if (event === 'issues') return action === 'opened';
  return (event === 'issue_comment' || event === 'pull_request_review_comment') &&
    (action === 'created' || action === 'edited');
}

export function verifyWebhook(raw: Buffer, signature: string | null, secret: string): boolean {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function readWebhookBody(request: Request, limit: number): Promise<Buffer> {
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > limit) throw new Error('Payload too large.');
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error('Payload too large.'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
