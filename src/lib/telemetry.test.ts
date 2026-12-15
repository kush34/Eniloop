import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { telemetryEvent } from './telemetry.ts';

test('telemetry accepts reports and drops unknown fields', () => {
  const event = telemetryEvent({
    kind: 'unhandled-rejection',
    message: '  Error in input stream  ',
    stack: 'at readStream',
    route: '/?tab=home',
    source: 'chunk.js',
    userAgent: 'Mozilla/5.0',
    digest: '123',
    cookie: 'secret',
  });
  assert.deepEqual(event, {
    kind: 'unhandled-rejection',
    message: 'Error in input stream',
    stack: 'at readStream',
    route: '/?tab=home',
    source: 'chunk.js',
    userAgent: 'Mozilla/5.0',
    digest: '123',
  });
});

test('telemetry accepts cli reports and rejects malformed ones', () => {
  assert.equal(telemetryEvent({ kind: 'cli-error', message: 'spawn failed' })?.kind, 'cli-error');
  assert.equal(telemetryEvent({ kind: 'server-error', message: 'render failed' })?.kind, 'server-error');
  assert.equal(telemetryEvent(null), undefined);
  assert.equal(telemetryEvent([]), undefined);
  assert.equal(telemetryEvent({ kind: 'window-error' }), undefined);
  assert.equal(telemetryEvent({ kind: 'other', message: 'x' }), undefined);
});

test('telemetry truncates long fields', () => {
  const event = telemetryEvent({ kind: 'react-error', message: 'x'.repeat(3000), stack: 'y'.repeat(9000) });
  assert.equal(event?.message.length, 2000);
  assert.equal(event?.stack?.length, 8000);
});
