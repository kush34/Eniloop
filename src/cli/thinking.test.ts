import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motionReduced, thinkingFrame } from './thinking.ts';

const tones = (position?: number) => thinkingFrame(position).map(row => row.map(cell => cell.tone).join(',')).join('|');

test('thinking frames keep the logo shape while the light moves along it', () => {
  const chars = (position?: number) => thinkingFrame(position).map(row => row.map(cell => cell.char).join('')).join('|');
  assert.equal(chars(0), chars(3));
  assert.notEqual(tones(0), tones(1));
  assert.notEqual(tones(1), tones(3));
  assert.ok(thinkingFrame(2).flat().some(cell => cell.tone === 'head'));
});

test('thinking frame loops and has no light when static', () => {
  assert.equal(tones(0), tones(8));
  assert.ok(thinkingFrame(undefined).flat().every(cell => cell.tone === 'base'));
});

test('motion is reduced for CI, NO_MOTION, REDUCE_MOTION and dumb terminals', () => {
  assert.equal(motionReduced({}), false);
  for (const env of [{ CI: '1' }, { NO_MOTION: '1' }, { REDUCE_MOTION: '1' }, { TERM: 'dumb' }]) assert.equal(motionReduced(env), true);
});
