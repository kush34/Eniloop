import assert from 'node:assert/strict';
import { test } from 'node:test';
import { animateLogo, drawLogo, logoFrame, logoSize } from './launch-animation.ts';

test('logo frames reveal the original path and finish with both loops', () => {
  const empty = logoFrame(0).join(''), half = logoFrame(0.5).join(''), full = logoFrame(1).join('');
  const dots = (value: string) => [...value].filter(character => character !== ' ').length;
  assert.equal(dots(empty), 0);
  assert.ok(dots(half) > 0 && dots(full) > dots(half));
  const frame = logoFrame(1), bits = [[0, 3], [1, 4], [2, 5], [6, 7]];
  const filled = (svgX: number, svgY: number) => {
    const x = Math.floor((svgX - 190) * 72 / 644), y = Math.floor((svgY - 330) * 40 / 364);
    const char = frame[Math.floor(y / 4)][Math.floor(x / 2)];
    return char !== ' ' && !!((char.codePointAt(0)! - 0x2800) & (1 << bits[y % 4][x % 2]));
  };
  assert.equal(frame[0].length, 36);
  assert.equal(filled(372, 512), false);
  assert.equal(filled(652, 512), false);
  assert.equal(filled(512, 512), true);
  assert.equal(filled(372, 372), true);
  assert.equal(filled(652, 652), true);
  assert.equal(filled(400, 400), true);
  assert.equal(filled(400, 475), false);
});

test('compact logo keeps the two loops', () => {
  const frame = drawLogo(1);
  assert.equal(frame.length, logoSize.rows);
  assert.ok(frame.every(line => line.length === logoSize.columns));
  assert.ok(frame.join('').trim().length > 0);
  assert.equal(drawLogo(0).join('').trim(), '');
});

test('logo draws gradually in place and stops at the full logo', () => {
  const frames: string[][] = [];
  let tick = () => {}, cleared = 0;
  const timers = { set: ((fn: () => void) => { tick = fn; return 1; }) as unknown as typeof setInterval, clear: (() => { cleared++; }) as unknown as typeof clearInterval };
  animateLogo(lines => frames.push(lines), { env: {}, durationMs: 400, intervalMs: 100, timers });
  assert.equal(frames.length, 1);
  while (frames.length < 5) tick();
  assert.deepEqual(frames.at(-1), drawLogo(1));
  assert.equal(cleared, 1);
  assert.notDeepEqual(frames[2], frames.at(-1));
});

test('logo appears fully drawn when motion is disabled', () => {
  for (const env of [{ NO_MOTION: '1' }, { REDUCE_MOTION: '1' }, { TERM: 'dumb' }, { CI: '1' }]) {
    const frames: string[][] = [];
    animateLogo(lines => frames.push(lines), { env });
    assert.deepEqual(frames, [drawLogo(1)]);
  }
});
