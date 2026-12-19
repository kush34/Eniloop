import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { appShortcut } from './app-shortcuts.ts';

const event = (key: string, overrides: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false, ...overrides });
test('maps shortcuts and preserves unrelated or modified keys', () => {
  assert.equal(appShortcut(event('k')), 'search');
  assert.equal(appShortcut(event('n')), 'new-project');
  assert.equal(appShortcut(event('n', { altKey: true })), 'new-project');
  assert.equal(appShortcut(event('N', { altKey: true, shiftKey: true })), 'new-thread');
  assert.equal(appShortcut({ ...event('n', { altKey: true }), getModifierState: key => key === 'AltGraph' }), null);
  assert.equal(appShortcut(event('M', { shiftKey: true })), 'model');
  assert.equal(appShortcut(event('N', { shiftKey: true })), 'new-thread');
  assert.equal(appShortcut(event('1')), null);
  for (const input of [event('0'), event('m'), event('k', { altKey: true }), event('n', { repeat: true }), event('1', { isComposing: true }), event('k', { metaKey: true })]) assert.equal(appShortcut(input), null);
});
