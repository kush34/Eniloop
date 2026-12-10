import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readWebhookBody, shouldProcessWebhookAction, verifyWebhook } from '../github/webhook.ts';

test('comment create and edit events are processed, but unrelated actions are ignored', () => {
  assert.equal(shouldProcessWebhookAction('issue_comment', 'created'), true);
  assert.equal(shouldProcessWebhookAction('issue_comment', 'edited'), true);
  assert.equal(shouldProcessWebhookAction('pull_request_review_comment', 'edited'), true);
  assert.equal(shouldProcessWebhookAction('issue_comment', 'deleted'), false);
  assert.equal(shouldProcessWebhookAction('issues', 'edited'), false);
  assert.equal(shouldProcessWebhookAction('issues', 'opened'), true);
});

test('webhooks require a signature of the exact payload', () => {
  const raw = Buffer.from('{"event":"opened"}');
  const signature = `sha256=${createHmac('sha256', 'secret').update(raw).digest('hex')}`;
  assert.equal(verifyWebhook(raw, signature, 'secret'), true);
  assert.equal(verifyWebhook(Buffer.from('{}'), signature, 'secret'), false);
  assert.equal(verifyWebhook(raw, signature, ''), false);
  assert.equal(verifyWebhook(raw, 'invalid', 'secret'), false);
});

test('webhook body limits apply to streamed requests', async () => {
  const request = new Request('https://example.test', { method: 'POST', body: 'abcdef' });
  await assert.rejects(readWebhookBody(request, 4), /too large/);
});
