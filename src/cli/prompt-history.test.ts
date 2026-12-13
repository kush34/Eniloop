import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PromptHistory } from './prompt-history.ts';

test('browses earlier prompts and restores an unfinished draft', () => {
  const history = new PromptHistory();
  assert.equal(history.previous('draft'), 'draft');
  history.add('first'); history.add('second');
  assert.equal(history.previous('unfinished'), 'second');
  assert.equal(history.previous('second'), 'first');
  assert.equal(history.previous('first'), 'first');
  assert.equal(history.next('first'), 'second');
  assert.equal(history.next('second'), 'unfinished');
  assert.equal(history.next('edited'), 'edited');
});

test('submitting a recalled prompt resets browsing to the newest entry', () => {
  const history = new PromptHistory();
  history.add('first'); history.add('second');
  assert.equal(history.previous(''), 'second');
  history.add('second revised');
  assert.equal(history.previous('new draft'), 'second revised');
  assert.equal(history.next('second revised'), 'new draft');
});
