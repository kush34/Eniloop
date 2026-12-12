import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppCommand } from './whatsapp-commands.ts';

test('recognizes commands and preserves model names', () => {
  assert.deepEqual(parseWhatsAppCommand('/issues'), { kind: 'issues' });
  assert.deepEqual(parseWhatsAppCommand('/execution'), { kind: 'execution' });
  assert.deepEqual(parseWhatsAppCommand('/model org/model@fast'), { kind: 'model', model: 'org/model@fast' });
});

test('parses issue requests, qualified repositories and auto-merge', () => {
  assert.deepEqual(parseWhatsAppCommand('#123 fix the login #noPR'), { kind: 'run', issue: 123, prompt: 'fix the login', autoMerge: true });
  assert.deepEqual(parseWhatsAppCommand('owner/repo#42 investigate'), { kind: 'run', issue: 42, repository: 'owner/repo', prompt: 'investigate', autoMerge: false });
});

test('accepts direct tasks while rejecting ambiguous issue references', () => {
  assert.deepEqual(parseWhatsAppCommand('Improve the login screen'), { kind: 'run', issue: null, prompt: 'Improve the login screen', autoMerge: false });
  assert.deepEqual(parseWhatsAppCommand('/not-a-command'), { kind: 'unknown' });
  assert.deepEqual(parseWhatsAppCommand('#12 and #13'), { kind: 'unknown' });
  assert.deepEqual(parseWhatsAppCommand('#0 test'), { kind: 'unknown' });
});
