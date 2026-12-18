import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createSessionSelector } from './session-selector.ts';

test('session selector marks the current session and opens another with arrow keys', async () => {
  const screen = await createTestRenderer({ width: 90, height: 24 });
  let selected = '';
  const { panel, focus } = createSessionSelector(screen.renderer, [
    { id: 'one', title: 'First task', busy: false, activity: 'Done' },
    { id: 'two', title: 'Second task', busy: true, activity: 'Running', parentId: 'one' },
    { id: 'machine:remote', displayId: 'remote', title: 'Remote task · laptop', busy: true, activity: 'Thinking' },
  ], 'one', id => { selected = id; });
  screen.renderer.root.add(panel); focus();
  try {
    await screen.renderOnce();
    const frame = screen.captureCharFrame();
    assert.match(frame, /❯ 1\. ○ First task ✓/);
    assert.match(frame, /2\. ● Second task/);
    assert.match(frame, /parent one/);
    assert.match(frame, /Remote task · laptop .*remote · Thinking/);
    screen.mockInput.pressArrow('down'); await screen.renderOnce();
    assert.match(screen.captureCharFrame(), /❯ 2\. ● Second task/);
    screen.mockInput.pressEnter();
    assert.equal(selected, 'two');
    screen.mockInput.pressKey('3');
    assert.equal(selected, 'machine:remote');
  } finally { await screen.dispose(); }
});
