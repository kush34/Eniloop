import assert from 'node:assert/strict';
import test from 'node:test';
import { canApplyRemoteCommand } from './remote-commands.ts';

test('remote input and cancellation target the current task or prompt', () => {
  const waiting = { busy: true, pending: () => {}, questionId: 'question-2', runId: 'run-2' };
  assert.equal(canApplyRemoteCommand({ type: 'input', text: 'yes', expected: 'question-1' }, waiting), false);
  assert.equal(canApplyRemoteCommand({ type: 'input', text: 'yes', expected: 'question-2' }, waiting), true);
  assert.equal(canApplyRemoteCommand({ type: 'message', text: 'yes' }, waiting), true);
  assert.equal(canApplyRemoteCommand({ type: 'message', text: '/exit' }, waiting), false);
  assert.equal(canApplyRemoteCommand({ type: 'input', text: '/exit', expected: 'question-2' }, waiting), false);
  assert.equal(canApplyRemoteCommand({ type: 'cancel', expected: 'run-1' }, waiting), false);
  assert.equal(canApplyRemoteCommand({ type: 'cancel', expected: 'run-2' }, waiting), true);
  assert.equal(canApplyRemoteCommand({ type: 'input', text: 'yes', expected: 'question-2' }, { busy: false }), false);
  assert.equal(canApplyRemoteCommand({ type: 'input', text: 'new task', expected: 'idle-1' }, { busy: false, idleId: 'idle-1' }), true);
  assert.equal(canApplyRemoteCommand({ type: 'input', text: 'stale task', expected: 'idle-1' }, { busy: false, idleId: 'idle-2' }), false);
});
