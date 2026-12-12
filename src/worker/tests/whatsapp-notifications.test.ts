import test from 'node:test';
import assert from 'node:assert/strict';
import { processWhatsAppNotification } from '../whatsapp/notifications.ts';
import { fakeDb } from './test-support.ts';

test('sends a template with run details and records successful delivery', async () => {
  const keys = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_NOTIFICATION_TEMPLATE', 'WHATSAPP_API_VERSION', 'BASE_URL'] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: 'token', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_NOTIFICATION_TEMPLATE: 'run_update', WHATSAPP_API_VERSION: 'v23.0', BASE_URL: 'https://app.test' });
  let completed = false;
  const pool = fakeDb(sql => {
    if (sql.includes('WITH item AS')) return { rows: [{ id: '1', phone: '15551234567', status: 'stopped', run_id: '42', repository: 'owner/repo', repository_id: '2', issue_number: 123, title: 'Fix login', linked: true }] };
    if (sql.includes('completed_at=now()')) completed = true;
    return { rowCount: 1 };
  });
  try {
    const request: typeof fetch = async (url, options) => {
      assert.equal(url, 'https://graph.facebook.com/v23.0/123/messages');
      const body = JSON.parse(String(options?.body));
      assert.deepEqual(body.template.components[0].parameters.map((item: { text: string }) => item.text), ['cancelled', 'owner/repo#123', 'Fix login', 'https://app.test/?tab=executions&run=42&repo=2']);
      return Response.json({ messages: [{ id: 'wamid.1' }] });
    };
    assert.equal(await processWhatsAppNotification(pool, request), true);
    assert.equal(completed, true);
  } finally { for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});
