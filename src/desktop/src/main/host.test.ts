import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage } from '@superlinked/sie-sdk';
import { commandResult, entriesFromHistory, friendlyError } from './host.ts';

test('rebuilds messages and shell command cards from saved history', () => {
  const history: ChatMessage[] = [
    { role: 'user', content: 'List files' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'shell', arguments: '{"command":"ls"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: JSON.stringify({ exitCode: 0, stdout: 'README.md\n', stderr: '' }) },
    { role: 'assistant', content: 'Done: README.md.' },
  ];
  const entries = entriesFromHistory(history, { 0: { timestamp: 1000 }, 3: { timestamp: 2000, durationMs: 1500 } });
  assert.deepEqual(entries, [
    { id: 'h0', kind: 'message', role: 'user', text: 'List files', timestamp: 1000 },
    { id: 'h1', kind: 'command', command: 'ls', status: 'done', exitCode: 0, stdout: 'README.md\n', stderr: '' },
    { id: 'h2', kind: 'message', role: 'assistant', text: 'Done: README.md.', timestamp: 2000, durationMs: 1500 },
  ]);
});

test('describes denied, skipped, and failed commands without inventing an exit code', () => {
  assert.deepEqual(commandResult('Command denied by user.'), { status: 'denied' });
  assert.deepEqual(commandResult('Command skipped because the session switched to plan mode.'), { status: 'skipped' });
  assert.deepEqual(commandResult('Tool error: Command timed out after 120 seconds.'), { status: 'error', stderr: 'Command timed out after 120 seconds.' });
  assert.deepEqual(commandResult('{"exitCode":2,"stdout":"","stderr":"boom"}'), { status: 'done', exitCode: 2, stdout: '', stderr: 'boom' });
});

test('keeps desktop error copy free of CLI sign-in instructions', () => {
  assert.equal(
    friendlyError(new Error('GitHub authorization expired or was revoked. Run eniloop login again.')),
    'GitHub authorization expired or was revoked. Sign in again.',
  );
  assert.equal(
    friendlyError(new Error('CLI sign-in failed: Unable to complete CLI sign-in.')),
    'Sign-in failed: Unable to complete sign-in. Try again shortly.',
  );
});

test('explains unreachable app failures instead of showing raw fetch errors', () => {
  const refused = new TypeError('fetch failed');
  (refused as TypeError & { cause: { code: string } }).cause = { code: 'ECONNREFUSED' };
  assert.equal(friendlyError(refused), 'Could not reach the Eniloop app. Check your connection and try again.');
  assert.equal(friendlyError(new DOMException('The operation timed out.', 'TimeoutError')), 'Could not reach the Eniloop app. Check your connection and try again.');
  assert.equal(friendlyError(new Error('Some other failure.')), 'Some other failure.');
});
