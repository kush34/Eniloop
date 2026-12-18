import { BoxRenderable, RGBA, StyledText, TextRenderable, type CliRenderer, type TextChunk } from '@opentui/core';
import { logoGrid } from './launch-animation.ts';
import { theme } from './theme.ts';

export const thinkingLogo = { columns: 10, rows: 2, radius: 34 } as const;
const loop = 8, trail = 2.6, head = 0.9;
const tones = { base: RGBA.fromHex('#3a424e'), trail: RGBA.fromHex(theme.accent), head: RGBA.fromHex('#d6ebff') };
export type Tone = keyof typeof tones;
const base = logoGrid(0, loop, thinkingLogo.columns, thinkingLogo.rows, thinkingLogo.radius);

/** Dots of the logo path between two positions, wrapping around the end of the loop. */
function arc(from: number, to: number) {
  const grids = from < 0 ? [[0, to], [loop + from, loop]] : [[from, to]];
  return grids.map(([a, b]) => logoGrid(a, b, thinkingLogo.columns, thinkingLogo.rows, thinkingLogo.radius));
}

/** The whole logo, dim, with a light running along its path: bright head, softer trail behind it. */
export function thinkingFrame(position: number | undefined): { char: string; tone: Tone }[][] {
  const at = position === undefined ? undefined : ((position % loop) + loop) % loop;
  const trailBits = at === undefined ? [] : arc(at - trail, at), headBits = at === undefined ? [] : arc(at - head, at);
  return base.map((row, y) => row.map((cell, x) => {
    const lit = (grids: number[][][]) => grids.reduce((bits, grid) => bits | grid[y][x], 0);
    const trailing = lit(trailBits), heading = lit(headBits);
    const bits = cell | trailing;
    return { char: bits ? String.fromCodePoint(0x2800 + bits) : ' ', tone: heading ? 'head' : trailing ? 'trail' : 'base' } as const;
  }));
}

const chunk = (text: string, fg: RGBA, attributes = 0): TextChunk => ({ __isChunk: true, text, fg, attributes });
export const styledFrame = (position: number | undefined) => new StyledText(thinkingFrame(position).flatMap((row, index) => [
  ...(index ? [chunk('\n', tones.base)] : []),
  ...row.map(cell => chunk(cell.char, tones[cell.tone]))
]));

type Motion = { env?: Record<string, string | undefined> };
export const motionReduced = (env: Record<string, string | undefined> = process.env) => !!(env.CI || env.NO_MOTION || env.REDUCE_MOTION || env.TERM === 'dumb');

/** Row above the prompt shown while a task is running. `update(undefined)` hides it. */
export function createThinking(renderer: CliRenderer, { env = process.env }: Motion = {}) {
  const panel = new BoxRenderable(renderer, { width: '100%', height: 0, flexShrink: 0, flexDirection: 'row', marginTop: 0, visible: false });
  const logo = new TextRenderable(renderer, { width: thinkingLogo.columns + 2, height: thinkingLogo.rows, flexShrink: 0, content: styledFrame(undefined) });
  const text = new BoxRenderable(renderer, { flexGrow: 1, flexDirection: 'column' });
  const label = new TextRenderable(renderer, { width: '100%', height: 1, fg: theme.text, content: '' });
  const detail = new TextRenderable(renderer, { width: '100%', height: 1, fg: theme.dim, content: '' });
  text.add(label); text.add(detail); panel.add(logo); panel.add(text);
  const still = motionReduced(env);
  let state: { label: string; since: number } | undefined, timer: ReturnType<typeof setInterval> | undefined, tick = 0;
  const draw = () => {
    if (!state) return;
    logo.content = styledFrame(still ? undefined : tick * 0.14);
    label.content = state.label;
    detail.content = `${Math.max(0, Math.floor((performance.now() - state.since) / 1000))}s · esc to interrupt`;
  };
  const stop = () => { if (timer) clearInterval(timer); timer = undefined; };
  return {
    panel,
    update(next?: { label: string; since: number }) {
      state = next;
      panel.visible = !!next; panel.height = next ? thinkingLogo.rows : 0; panel.marginTop = next ? 1 : 0;
      if (!next) { stop(); return; }
      draw();
      timer ??= setInterval(() => { tick++; draw(); }, still ? 1000 : 80);
    },
    stop,
  };
}
