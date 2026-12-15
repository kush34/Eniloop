import assert from 'node:assert/strict';
import test from 'node:test';
import { remoteChildMode, remoteParentActive, updateRemoteParents, validRemoteDelegation } from './remote-delegation.ts';

const parent = { session_id: '1234abcd', parent_id: '42', status: 'inspecting', mode: 'auto' as const };
test('remote children stay supervised and fail closed if the parent changes or disappears', () => {
  assert.equal(remoteChildMode('auto', 'web:42', parent), 'supervised');
  assert.equal(remoteChildMode('auto', 'web:42', { ...parent, mode: 'plan' }), 'plan');
  assert.equal(remoteChildMode('auto', 'web:42', undefined), 'plan');
  assert.equal(remoteChildMode('auto', 'web:42', { ...parent, status: 'stopped' }), 'plan');
  assert.equal(remoteParentActive('web:43', parent), false);
});
test('a stopped parent or lost connection cancels its running child', () => {
  const controller = new AbortController();
  const sessions = [{ id: '1234abcd', parentId: 'web:42', busy: true, controller }];
  updateRemoteParents(sessions, [parent]);
  assert.equal(controller.signal.aborted, false);
  updateRemoteParents(sessions, []);
  assert.equal(controller.signal.aborted, true);
});
test('delegation requires an active matching parent and cannot run slash commands', () => {
  const command = { type: 'delegate' as const, session: '1234abcd', parentRunId: '42', text: 'Inspect' };
  assert.equal(validRemoteDelegation(command, parent), true);
  assert.equal(validRemoteDelegation({ ...command, text: '/exit' }, parent), false);
  assert.equal(validRemoteDelegation({ ...command, parentRunId: '43' }, parent), false);
  assert.equal(validRemoteDelegation(command, { ...parent, status: 'stopped' }), false);
});
