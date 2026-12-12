import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWhatsApp } from './whatsapp-api.ts';

test('sends a message to the configured Meta business number', async () => {
  let sent: RequestInit | undefined;
  const request: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://graph.facebook.com/v23.0/123/messages');
    sent = init;
    return Response.json({ messages: [{ id: 'wamid.1' }] });
  };
  assert.equal(await sendWhatsApp({ apiVersion: 'v23.0', phoneNumberId: '123', accessToken: 'token' }, '15551234567', { type: 'text', text: { body: 'Hello' } }, request), 'wamid.1');
  assert.deepEqual(JSON.parse(String(sent?.body)), { messaging_product: 'whatsapp', recipient_type: 'individual', to: '15551234567', type: 'text', text: { body: 'Hello' } });
});

test('does not leak Meta response details and rejects invalid recipients', async () => {
  const config = { apiVersion: 'v23.0', phoneNumberId: '123', accessToken: 'token' };
  const message = { type: 'text' as const, text: { body: 'Hello' } };
  await assert.rejects(sendWhatsApp(config, 'bad', message), /Invalid WhatsApp/);
  await assert.rejects(sendWhatsApp(config, '15551234567', message, async () => new Response('secret', { status: 400 })), /HTTP 400/);
});
