import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { approvalChoiceForKey, remoteApprovalCommand } from './approval-choice.ts';

test('approval choices respond to unmodified up and down arrows', () => {
  const key = { key: 'ArrowUp', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(approvalChoiceForKey(key), 'yes');
  assert.equal(approvalChoiceForKey({ ...key, key: 'ArrowDown' }), 'no');
  assert.equal(approvalChoiceForKey({ ...key, ctrlKey: true }), undefined);
  assert.equal(approvalChoiceForKey({ ...key, key: 'Enter' }), undefined);
});

test('CLI approval answers target the exact pending question', () => {
  const pending = { id: 'session', questionId: 'question-2', confirm: true };
  assert.deepEqual(remoteApprovalCommand(pending, 'yes'), { type: 'input', session: 'session', text: 'yes', expected: 'question-2' });
  assert.equal(remoteApprovalCommand({ ...pending, questionId: undefined }, 'yes'), undefined);
  assert.equal(remoteApprovalCommand({ ...pending, confirm: false }, 'no'), undefined);
});
