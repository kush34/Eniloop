import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyWebhook(raw, signature, secret) {
  if (!secret || typeof signature !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function readWebhookBody(request, limit) {
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > limit) throw new Error('Payload too large.');
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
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
