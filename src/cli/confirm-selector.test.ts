import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createConfirmSelector, moveConfirmChoice, type ConfirmChoice } from './confirm-selector.ts';

test('confirmation highlights Yes by default and follows left and right arrows', async () => {
  const screen = await createTestRenderer({ width: 60, height: 8 });
  const selector = createConfirmSelector(screen.renderer);
  screen.renderer.root.add(selector.panel);
  let choice: ConfirmChoice | undefined = 'yes';
  selector.update(choice);
  screen.renderer.keyInput.on('keypress', key => { choice = moveConfirmChoice(key, choice); selector.update(choice); });
  const background = (label: string) => screen.captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes(label))?.bg.toInts().slice(0, 3);
  try {
    await screen.renderOnce();
    assert.deepEqual(background('Yes'), [108, 178, 245]);
    screen.mockInput.pressArrow('right'); await screen.renderOnce();
    assert.equal(choice, 'no');
    assert.deepEqual(background('No'), [108, 178, 245]);
    screen.mockInput.pressArrow('left'); await screen.renderOnce();
    assert.equal(choice, 'yes');
    assert.deepEqual(background('Yes'), [108, 178, 245]);
  } finally { await screen.dispose(); }
});
