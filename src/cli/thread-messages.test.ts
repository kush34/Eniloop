import assert from 'node:assert/strict';
import test from 'node:test';
import { ThreadMessages } from './thread-messages.ts';

test('messages are queued in order independently of approval input', () => {
  const messages = new ThreadMessages();
  messages.enqueue('a', 'yes');
  messages.enqueue('a', 'next');
  assert.equal(messages.take('b'), undefined);
  assert.equal(messages.take('a'), 'yes');
  assert.equal(messages.take('a'), 'next');
  assert.equal(messages.take('a'), undefined);
});

test('queue rejects commands and limits pending work', () => {
  const messages = new ThreadMessages();
  assert.throws(() => messages.enqueue('a', '/exit'));
  for (let i = 0; i < 10; i++) messages.enqueue('a', 'task');
  assert.throws(() => messages.enqueue('a', 'overflow'), /full/);
});
