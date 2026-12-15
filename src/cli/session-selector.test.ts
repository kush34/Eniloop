import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createSessionSelector } from './session-selector.ts';

test('session selector highlights the current session and opens another with arrow keys', async () => {
  const screen = await createTestRenderer({ width: 80, height: 20 });
  let selected = '';
  const { panel, menu } = createSessionSelector(screen.renderer, [
    { id: 'one', title: 'First task', busy: false, activity: 'Done' },
    { id: 'two', title: 'Second task', busy: true, activity: 'Running', parentId: 'one' },
    { id: 'machine:remote', displayId: 'remote', title: 'Remote task · laptop', busy: true, activity: 'Thinking' },
  ], 'one', id => { selected = id; });
  screen.renderer.root.add(panel); menu.focus();
  try {
    await screen.renderOnce();
    const frame = screen.captureCharFrame();
    assert.match(frame, /First task.*\(current\)/);
    assert.match(frame, /● Second task/);
    assert.match(frame, /parent one/);
    assert.match(frame, /Remote task · laptop · remote/);
    const selectedRow = screen.captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes('First task'));
    assert.deepEqual(selectedRow?.bg.toInts().slice(0, 3), [49, 65, 85]);
    screen.mockInput.pressArrow('down');
    screen.mockInput.pressEnter();
    assert.equal(selected, 'two');
  } finally { await screen.dispose(); }
});
