import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyWhatsAppWebhook, whatsAppMessages } from './whatsapp-webhook.ts';

test('authenticates the raw webhook body', () => {
  const body = Buffer.from('{"test":1}');
  const signature = `sha256=${createHmac('sha256', 'secret').update(body).digest('hex')}`;
  assert.equal(verifyWhatsAppWebhook(body, signature, 'secret'), true);
  assert.equal(verifyWhatsAppWebhook(Buffer.from('{"test":2}'), signature, 'secret'), false);
  assert.equal(verifyWhatsAppWebhook(body, signature, ''), false);
});

test('extracts text messages only from the configured phone number', () => {
  const payload = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    metadata: { phone_number_id: '123' }, messages: [
      { id: 'wamid.1', from: '15551234567', type: 'text', text: { body: '/issues' } },
      { id: 'wamid.2', from: '15551234567', type: 'image' },
      { id: 'wamid.3', from: 'invalid', type: 'text', text: { body: '/issues' } },
      { id: 'wamid.4', from: '15551234567', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: '/select-issue owner/repo#42', title: 'Fix it' } } },
      { id: 'wamid.5', from: '15551234567', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: '/disconnect' } } },
      { id: 'wamid.7', from: '15551234567', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: '/model-page 9' } } },
      { id: 'wamid.6', from: '15551234567', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: `/select-model ${'a'.repeat(64)}` } } },
    ]
  } }] }] };
  assert.deepEqual(whatsAppMessages(payload, '123'), [{ id: 'wamid.1', from: '15551234567', text: '/issues' }, { id: 'wamid.4', from: '15551234567', text: '/select-issue owner/repo#42' }, { id: 'wamid.7', from: '15551234567', text: '/model-page 9' }, { id: 'wamid.6', from: '15551234567', text: `/select-model ${'a'.repeat(64)}` }]);
  assert.deepEqual(whatsAppMessages(payload, '456'), []);
});
