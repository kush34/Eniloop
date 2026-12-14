import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logoFrame, playLaunchAnimation } from './launch-animation.ts';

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

test('launch draws a short sequence and restores the terminal', async () => {
  const writes: string[] = [], waits: number[] = [];
  const output = { isTTY: true, columns: 80, rows: 24, write: (text: string) => { writes.push(text); return true; } };
  assert.equal(await playLaunchAnimation({ output, env: {}, wait: async ms => { waits.push(ms); } }), true);
  assert.equal(waits.length, 12);
  assert.equal(waits.reduce((a, b) => a + b, 0), 480);
  assert.equal(writes.filter(text => text.includes('ENILOOP')).length, 12);
  assert.equal(writes.at(-1), '\x1b[?25h\x1b[?1049l');
});

test('launch skips animation when motion is disabled or terminal is unsuitable', async () => {
  const writes: string[] = [];
  const output = { isTTY: true, columns: 80, rows: 24, write: (text: string) => { writes.push(text); return true; } };
  for (const env of [{ NO_MOTION: '1' }, { REDUCE_MOTION: '1' }, { TERM: 'dumb' }]) assert.equal(await playLaunchAnimation({ output, env }), true);
  assert.equal(await playLaunchAnimation({ output: { ...output, isTTY: false }, env: {} }), true);
  assert.equal(await playLaunchAnimation({ output: { ...output, columns: 20 }, env: {} }), true);
  assert.deepEqual(writes, []);
});

test('launch restores the terminal if animation fails', async () => {
  const writes: string[] = [];
  const output = { isTTY: true, columns: 80, rows: 24, write: (text: string) => { writes.push(text); return true; } };
  await assert.rejects(playLaunchAnimation({ output, env: {}, wait: async () => { throw new Error('failed'); } }), /failed/);
  assert.equal(writes.at(-1), '\x1b[?25h\x1b[?1049l');
});
