import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { isAgentModeShortcut, nextAgentMode } from './agent-mode.ts';

test('Shift+Tab cycles the agent modes without intercepting other shortcuts', () => {
  assert.deepEqual([nextAgentMode('auto'), nextAgentMode('plan'), nextAgentMode('supervised')], ['plan', 'supervised', 'auto']);
  const event = { key: 'Tab', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false };
  assert.equal(isAgentModeShortcut(event), true);
  assert.equal(isAgentModeShortcut({ ...event, shiftKey: false }), false);
  assert.equal(isAgentModeShortcut({ ...event, ctrlKey: true }), false);
});
