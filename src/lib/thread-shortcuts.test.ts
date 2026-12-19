import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { shortcutThreads, threadShortcutIndex } from './thread-shortcuts.ts';

test('numbers only visible threads in their displayed group order', () => {
  const items = [{ id: 'settled', group: 'settled' as const }, { id: 'work', group: 'working' as const }, { id: 'attention', group: 'attention' as const }, { id: 'snoozed', group: 'snoozed' as const }];
  const folds = { working: true, snoozed: false, settled: true };
  assert.deepEqual(shortcutThreads(items, folds, false, false).map(item => item.id), ['attention', 'work', 'settled']);
  assert.deepEqual(shortcutThreads(items, folds, true, false).map(item => item.id), ['attention', 'work', 'snoozed', 'settled']);
  assert.deepEqual(shortcutThreads(items, folds, false, true), []);
  assert.equal(shortcutThreads(Array.from({ length: 12 }, (_, id) => ({ id, group: 'attention' as const })), folds, false, false).length, 9);
});
test('only unmodified Control plus a numbered key selects a thread', () => {
  const event = { key: '1', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false };
  assert.equal(threadShortcutIndex(event), 0);
  assert.equal(threadShortcutIndex({ ...event, key: '9' }), 8);
  assert.equal(threadShortcutIndex({ ...event, shiftKey: true }), null);
  assert.equal(threadShortcutIndex({ ...event, key: '0' }), null);
});
