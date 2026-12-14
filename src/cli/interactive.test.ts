import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextMode } from './modes.ts';

test('mode cycling returns to supervised', () => {
  assert.equal(nextMode('supervised'), 'auto');
  assert.equal(nextMode('auto'), 'plan');
  assert.equal(nextMode('plan'), 'supervised');
});
