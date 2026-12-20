import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { forwardTelemetry } from './posthog-telemetry.ts';

test('forwards a redacted exception without a person profile or query string', async () => {
  let captured: { error: unknown; options: Record<string, unknown> } | undefined;
  const client = { captureExceptionImmediate: async (error: unknown, options?: Record<string, unknown>) => { captured = { error, options: options ?? {} }; } };
  await forwardTelemetry({ kind: 'server-error', message: 'Bearer secret-token', stack: 'at https://example.test/path?token=secret', route: '/home?token=secret', userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0 private-tail' }, client);
  assert.equal((captured!.error as Error).message, 'Bearer [redacted]');
  assert.doesNotMatch((captured!.error as Error).stack!, /secret/);
  assert.deepEqual(captured!.options.options, { process_person_profile: false });
  const properties = captured!.options.properties as Record<string, unknown>;
  assert.equal(properties.eniloop_route, '/home');
  assert.equal(properties.eniloop_kind, 'server-error');
  assert.equal(properties.eniloop_browser, 'Firefox');
  assert.equal(properties.eniloop_browser_version, '144.0');
  assert.equal(properties.eniloop_os, 'Linux');
  assert.doesNotMatch(JSON.stringify(properties), /private-tail/);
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
