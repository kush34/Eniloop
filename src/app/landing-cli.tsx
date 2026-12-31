'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { logoGrid } from '../cli/launch-animation.ts';
import styles from './landing-cli.module.css';

// Replays a scripted session that mirrors the real CLI layout (src/cli/interactive.ts):
// logo header, transcript with YOU / ENILOOP blocks, thinking row, ruled prompt, context and status lines.

const model = 'DeepSeek V4.1 Flash 1017';
const prompt = 'Fix #482: add cursor pagination to /v1/events';
const reply = [
  'Read `src/api/events.ts` and `src/api/pagination.ts`.',
  'Added opaque cursor helpers and wired them into `/v1/events`.',
  'Covered tie-breaking on `(created_at, id)` in `events.test.ts`.',
  '`npm test` 38 passed · `tsc --noEmit` clean',
  'Opened draft PR **#517** · `eniloop/482-cursor-pagination`',
];
const activities = ['Thinking…', 'Running command…', 'Running command…', 'Thinking…'];

type Phase = 'boot' | 'typing' | 'thinking' | 'replying' | 'done';
type State = { phase: Phase; logo: number; typed: number; tick: number; lines: number; seconds: number };
const start: State = { phase: 'boot', logo: 0, typed: 0, tick: 0, lines: 0, seconds: 0 };
const finished: State = { phase: 'done', logo: 1, typed: prompt.length, tick: 0, lines: reply.length, seconds: 14 };

// The thinking indicator: the whole logo dim, with a light running along its path.
const loop = 8;
const thinking = { columns: 10, rows: 2, radius: 34 };
const base = logoGrid(0, loop, thinking.columns, thinking.rows, thinking.radius);
const arc = (from: number, to: number) => (from < 0 ? [[0, to], [loop + from, loop]] : [[from, to]])
  .map(([a, b]) => logoGrid(a, b, thinking.columns, thinking.rows, thinking.radius));
function thinkingRows(position: number) {
  const at = ((position % loop) + loop) % loop;
  const trail = arc(at - 2.6, at), head = arc(at - 0.9, at);
  const lit = (grids: number[][][], y: number, x: number) => grids.reduce((bits, grid) => bits | grid[y][x], 0);
  return base.map((row, y) => row.map((cell, x) => ({ base: cell, trail: lit(trail, y, x), head: lit(head, y, x) })));
}

// Braille dot bits by [row][column] inside one cell, as in src/cli/launch-animation.ts.
const dotBits = [[0, 3], [1, 4], [2, 5], [6, 7]];

/**
 * The logo as drawn dots. The CLI prints braille characters, but browsers fall back to mismatched fonts for
 * them, so the page draws the same dot pattern as SVG to look identical everywhere.
 */
function Dots({ grid, pitch, className, tone }: { grid: number[][]; pitch: number; className?: string; tone?: (y: number, x: number, bit: number) => string | undefined }) {
  const dots: ReactNode[] = [];
  grid.forEach((row, y) => row.forEach((cell, x) => dotBits.forEach((bits, dy) => bits.forEach((bit, dx) => {
    const cls = tone?.(y, x, 1 << bit);
    if (cell & (1 << bit) || cls) dots.push(<circle key={`${y}-${x}-${bit}`} className={cls} cx={(x * 2 + dx + 0.5) * pitch} cy={(y * 4 + dy + 0.5) * pitch} r={pitch * 0.36}/>);
  }))));
  return <svg className={className} width={grid[0].length * 2 * pitch} height={grid.length * 4 * pitch} aria-hidden="true">{dots}</svg>;
}

function Inline({ text }: { text: string }) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, index) => part.startsWith('`')
    ? <code key={index}>{part.slice(1, -1)}</code>
    : part.startsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : <Fragment key={index}>{part}</Fragment>);
}

function useSession() {
  const [state, setState] = useState<State>(start);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setState(finished); return; }
    let timer: ReturnType<typeof setTimeout> | undefined, running = false, step = 0;
    // One frame every 60ms; each phase advances its own counter.
    const advance = () => {
      step++;
      setState(prev => {
        switch (prev.phase) {
          case 'boot': return prev.logo >= 1 ? (step > 40 ? { ...prev, phase: 'typing' } : prev) : { ...prev, logo: Math.min(1, prev.logo + 0.04) };
          case 'typing': return prev.typed >= prompt.length ? { ...prev, phase: 'thinking', tick: 0 } : { ...prev, typed: prev.typed + 1 };
          case 'thinking': return prev.tick >= 70 ? { ...prev, phase: 'replying', tick: 0 } : { ...prev, tick: prev.tick + 1, seconds: Math.floor(prev.tick * 0.06 * 2) };
          case 'replying': return prev.lines >= reply.length ? { ...prev, phase: 'done', tick: 0 } : prev.tick >= 12 ? { ...prev, lines: prev.lines + 1, tick: 0 } : { ...prev, tick: prev.tick + 1 };
          default: return prev.tick >= 110 ? (step = 0, start) : { ...prev, tick: prev.tick + 1 };
        }
      });
      timer = setTimeout(advance, 60);
    };
    // Only animate while the terminal is on screen.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !running) { running = true; advance(); }
      else if (!entry.isIntersecting && running) { running = false; if (timer) clearTimeout(timer); }
    }, { threshold: 0.25 });
    if (root.current) observer.observe(root.current);
    return () => { observer.disconnect(); if (timer) clearTimeout(timer); };
  }, []);
  return { state, root };
}

export function CliDemo() {
  const { state, root } = useSession();
  const { phase } = state;
  const submitted = phase === 'thinking' || phase === 'replying' || phase === 'done';
  const busy = phase === 'thinking' || phase === 'replying';
  const activity = phase === 'thinking' ? activities[Math.min(activities.length - 1, Math.floor(state.tick / 18))] : phase === 'replying' ? 'Thinking…' : 'Ready';
  const title = submitted ? 'Cursor pagination (k3f9)' : 'New session';
  const context = submitted && state.lines > 0 ? `Context: ${(9.2 + state.lines * 1.3).toFixed(1)}k / 128k tokens (last request)` : 'Context: token usage unavailable';

  const thinkingFrame = phase === 'thinking' ? thinkingRows(state.tick * 0.14) : [];
  let body: ReactNode = null;
  if (phase === 'thinking') body = <div className={styles.thinking} aria-hidden="true">
    <Dots className={styles.thinkingLogo} pitch={4} grid={base} tone={(y, x, bit) => { const cell = thinkingFrame[y][x]; return cell.head & bit ? styles.head : cell.trail & bit ? styles.trail : cell.base & bit ? styles.base : undefined; }}/>
    <div><p>{activity}</p><p className={styles.dim}>{state.seconds}s · esc to interrupt</p></div>
  </div>;

  return <div className={styles.cli} ref={root} role="img" aria-label="Sample Eniloop CLI session: the agent reads the repository, edits three files, runs the tests, and opens draft pull request 517">
    <div className={styles.header} aria-hidden="true">
      <Dots className={styles.logo} pitch={3.75} grid={logoGrid(0, 8 * state.logo, 16, 4)}/>
      <div>
        <p><strong>Eniloop v0.1.3</strong></p>
        <p className={styles.dim}>{model}</p>
        <p className={styles.dim}>~/northstar/api</p>
      </div>
    </div>

    <div className={styles.transcript} aria-hidden="true">
      <p>Remote mode enabled. Sessions appear in /sessions.</p>
      {submitted && <div className={`${styles.block} ${styles.you}`}>
        <div className={styles.blockHead}><span>YOU</span></div>
        <p>{prompt}</p>
      </div>}
      {state.lines > 0 && <div className={`${styles.block} ${styles.agent}`}>
        <div className={styles.blockHead}><span>ENILOOP · {model}</span>{phase === 'done' && <em>14s</em>}</div>
        {reply.slice(0, state.lines).map(line => <p key={line} className={styles.line}><Inline text={line}/></p>)}
      </div>}
      {body}
    </div>

    <div className={styles.input} aria-hidden="true">
      <span>❯ </span>
      {phase === 'typing' || (phase === 'boot' && state.typed)
        ? <span>{prompt.slice(0, state.typed)}<i className={styles.caret}/></span>
        : <span className={styles.dim}><i className={styles.caretBlock}>A</i>sk Eniloop… (/help for commands)</span>}
    </div>
    <p className={styles.dim} aria-hidden="true">{context}</p>
    <p className={styles.status} aria-hidden="true">
      <span className={busy ? styles.pulse : undefined}>●</span> AUTO · {model} · {title} · {activity} · Shift+Tab to switch mode
    </p>
  </div>;
}
