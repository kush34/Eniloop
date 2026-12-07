import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentRequest } from './agent-request.ts';

test('parses an optional no-PR flag without consuming file mentions', () => {
  assert.deepEqual(parseAgentRequest('Fix #42 and update @src/app.ts @nopr'), { number: '42', instructions: 'Fix and update @src/app.ts', noPr: true });
  assert.deepEqual(parseAgentRequest('@NOPR 42'), { number: '42', instructions: '', noPr: true });
  assert.deepEqual(parseAgentRequest('Check @nopr.md and @nopr/path'), { number: '', instructions: 'Check @nopr.md and @nopr/path', noPr: false });
  assert.deepEqual(parseAgentRequest('@nopr'), { number: '', instructions: '', noPr: true });
});
