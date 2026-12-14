import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createPromptInput, setPromptText } from './prompt-input.ts';

test('wrapped input grows, caps at six rows, scrolls, and resets on submit', async () => {
  const screen = await createTestRenderer({ width: 20, height: 15 });
  let submitted = '';
  const input = createPromptInput(screen.renderer, () => { submitted = input.plainText; setPromptText(input, ''); });
  screen.renderer.root.add(input); input.focus();
  try {
    await screen.renderOnce();
    await screen.mockInput.typeText('a'.repeat(65));
    await screen.renderOnce();
    assert.equal(input.height, 4);
    for (let i = 0; i < 30; i++) screen.mockInput.pressBackspace();
    await new Promise(resolve => setTimeout(resolve, 0));
    await screen.renderOnce();
    assert.equal(input.plainText.length, 35);
    assert.equal(input.height, 2);
    await screen.mockInput.typeText('a'.repeat(30));
    await screen.mockInput.typeText('b'.repeat(100));
    await screen.renderOnce();
    assert.equal(input.height, 6);
    assert.ok(input.scrollY > 0);
    screen.mockInput.pressEnter();
    await screen.renderOnce();
    assert.equal(submitted, 'a'.repeat(65) + 'b'.repeat(100));
    assert.equal(input.height, 1);
  } finally { await screen.dispose(); }
});

test('recalculates the input height when the terminal width changes', async () => {
  const screen = await createTestRenderer({ width: 40, height: 15 });
  const input = createPromptInput(screen.renderer, () => {});
  screen.renderer.root.add(input); input.focus();
  try {
    await screen.renderOnce();
    await screen.mockInput.typeText('x'.repeat(35));
    await screen.renderOnce();
    assert.equal(input.height, 1);
    screen.resize(20, 15);
    await screen.renderOnce();
    await Promise.resolve();
    await screen.renderOnce();
    assert.equal(input.height, 2);
  } finally { await screen.dispose(); }
});
