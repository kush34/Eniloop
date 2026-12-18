import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createPromptInput, setPromptText } from './prompt-input.ts';
import { handleEscape } from './escape-key.ts';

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

test('slash menu filters commands and supports arrow selection and escape', async () => {
  const { BoxRenderable, TextRenderable } = await import('@opentui/core');
  const { createCommandMenu } = await import('./command-menu.ts');
  const screen = await createTestRenderer({ width: 60, height: 20 });
  const layout = new BoxRenderable(screen.renderer, { width: '100%', height: '100%', flexDirection: 'column' });
  const status = new TextRenderable(screen.renderer, { content: 'status', height: 1 });
  let submitted = '';
  const input = createPromptInput(screen.renderer, () => { if (!menu.accept()) submitted = input.plainText; });
  layout.add(status); layout.add(input); screen.renderer.root.add(layout);
  const menu = createCommandMenu(screen.renderer, layout, status, input);
  let cancellations = 0;
  screen.renderer.keyInput.on('keypress', key => handleEscape(key, undefined, () => { cancellations++; return true; }));
  input.focus();
  try {
    await screen.renderOnce();
    await screen.mockInput.typeText('/');
    await screen.renderOnce();
    assert.equal(menu.isOpen(), true);
    const firstSelection = screen.captureSpans().lines.flatMap(line => line.spans).find(span => span.text.includes('❯ /new'));
    assert.deepEqual(firstSelection?.fg.toInts().slice(0, 3), [108, 178, 245]);
    screen.mockInput.pressArrow('down');
    screen.mockInput.pressEnter();
    await screen.renderOnce();
    assert.equal(input.plainText, '/sessions');
    assert.equal(menu.isOpen(), false);
    assert.equal(submitted, '');
    screen.mockInput.pressEnter();
    assert.equal(submitted, '/sessions');
    setPromptText(input, '/mo');
    await screen.renderOnce();
    assert.equal(menu.isOpen(), true);
    screen.mockInput.pressArrow('down');
    screen.mockInput.pressEnter();
    assert.equal(input.plainText, '/mode');
    setPromptText(input, '/');
    await screen.renderOnce();
    screen.mockInput.pressEscape();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(menu.isOpen(), false);
    assert.equal(cancellations, 0);
    screen.mockInput.pressEscape();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(cancellations, 1);
  } finally { await screen.dispose(); }
});

test('escape closes a selector before cancelling a task', () => {
  let prevented = false, closed = false, cancelled = false;
  handleEscape({ name: 'escape', defaultPrevented: false, preventDefault: () => { prevented = true; } }, () => { closed = true; }, () => { cancelled = true; return true; });
  assert.equal(prevented, true);
  assert.equal(closed, true);
  assert.equal(cancelled, false);
});
