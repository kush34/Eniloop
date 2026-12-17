import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { forwardTelemetry, telemetryUuid } from './posthog-telemetry.ts';

test('forwards a redacted exception with stable identity and no query string', async () => {
  const createdAt = new Date('2026-12-17T00:00:00Z');
  let captured: { error: unknown; options: Record<string, unknown> } | undefined;
  const client = { captureExceptionImmediate: async (error: unknown, options?: Record<string, unknown>) => { captured = { error, options: options ?? {} }; } };
  await forwardTelemetry({ id: '42', createdAt, kind: 'server-error', message: 'Bearer secret-token', stack: 'at https://example.test/path?token=secret', route: '/home?token=secret', userAgent: 'private agent' }, client);
  assert.equal((captured!.error as Error).message, 'Bearer [redacted]');
  assert.doesNotMatch((captured!.error as Error).stack!, /secret/);
  assert.equal(captured!.options.uuid, telemetryUuid('42', createdAt));
  assert.notEqual(telemetryUuid('43', createdAt), telemetryUuid('42', createdAt));
  const properties = captured!.options.properties as Record<string, unknown>;
  assert.equal(properties.eniloop_route, '/home');
  assert.equal(properties.eniloop_recorded_at, createdAt.toISOString());
  assert.equal('userAgent' in properties, false);
});

test('propagates capture errors so callers can keep local telemetry', async () => {
  await assert.rejects(forwardTelemetry({ kind: 'cli-error', message: 'failure' }, { captureExceptionImmediate: async () => { throw new Error('offline'); } }), /offline/);
});

test('uses the PostHog SDK to submit an exception event', async () => {
  const { PostHog } = await import('posthog-node');
  const requests: { url: string; body: unknown }[] = [];
  const client = new PostHog('phc_test', { host: 'https://us.i.posthog.com', fetchRetryCount: 0, enableExceptionAutocapture: false, disableCompression: true, fetch: async (url, options) => {
    if (options.body && typeof options.body === 'string') requests.push({ url, body: JSON.parse(options.body) });
    return { status: 200, text: async () => '{"results":{}}', json: async () => ({ results: {} }) };
  } });
  try {
    await forwardTelemetry({ kind: 'react-error', message: 'Example crash', stack: 'Error: Example crash\n    at example (/app/page.js:10:5)' }, client);
    const request = requests.find(item => item.url.includes('/i/v1/analytics/events'));
    assert.ok(request, 'expected a capture request');
    const body = (request.body as { batch: { event: string; properties: Record<string, unknown> }[] }).batch[0];
    assert.equal(body.event, '$exception');
    assert.ok(Array.isArray(body.properties.$exception_list));
    assert.equal(body.properties.eniloop_kind, 'react-error');
  } finally { await client.shutdown(1000); }
});
