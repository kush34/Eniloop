import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { formatRunLogs } from './run-logs.ts';

test('formats every event with its timestamp, kind, attempt, and full message', () => {
  assert.equal(formatRunLogs([
    { created_at: '2026-12-05T12:00:00.000Z', kind: 'progress', attempt: 2, message: 'Checked files\nFound an issue' },
    { created_at: '2026-12-05T12:01:00.000Z', kind: 'error', attempt: 2, message: 'Build failed' },
  ]), [
    '2026-12-05T12:00:00.000Z [progress] Attempt 2\nChecked files\nFound an issue',
    '2026-12-05T12:01:00.000Z [error] Attempt 2\nBuild failed',
  ].join('\n\n'));
});
