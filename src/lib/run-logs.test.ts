import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { formatRunLogs, visibleRunEvents } from './run-logs.ts';

test('formats every event with its timestamp, kind, attempt, and full message', () => {
  assert.equal(formatRunLogs([
    { created_at: '2026-12-05T12:00:00.000Z', kind: 'progress', attempt: 2, message: 'Checked files\nFound an issue' },
    { created_at: '2026-12-05T12:01:00.000Z', kind: 'error', attempt: 2, message: 'Build failed' },
  ]), [
    '2026-12-05T12:00:00.000Z [progress] Attempt 2\nChecked files\nFound an issue',
    '2026-12-05T12:01:00.000Z [error] Attempt 2\nBuild failed',
  ].join('\n\n'));
});


test('only includes agent debug records when developer mode is enabled', () => {
  const events = [
    { created_at: '2026-12-05T12:00:00.000Z', kind: 'agent_trace', attempt: 1, message: 'Debug details' },
    { created_at: '2026-12-05T12:01:00.000Z', kind: 'agent_diagnostic', attempt: 1, message: 'Diagnostic' },
  ];
  assert.deepEqual(visibleRunEvents(events, false), [events[1]]);
  assert.deepEqual(visibleRunEvents(events, true), events);
});
