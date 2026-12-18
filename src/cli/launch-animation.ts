const path = [[512, 512], [372, 372], [232, 512], [372, 652], [512, 512], [652, 372], [792, 512], [652, 652], [512, 512]] as const;
const braille = [[0, 3], [1, 4], [2, 5], [6, 7]] as const;
const strokeRadius = 42;

const segments = path.length - 1;
const toLines = (grid: number[][]) => grid.map(row => row.map(cell => cell ? String.fromCodePoint(0x2800 + cell) : ' ').join(''));

/** Braille dot bits for the part of the logo path between `from` and `to`, measured in segments (0..8). */
export function logoGrid(from: number, to: number, columns: number, rows: number, radius = strokeRadius): number[][] {
  const width = columns * 2, height = rows * 4;
  const grid = Array.from({ length: rows }, () => Array<number>(columns).fill(0));
  for (let i = 0; i < segments; i++) {
    const a = Math.max(0, from - i), b = Math.min(1, to - i);
    if (b <= a) continue;
    const [sx, sy] = path[i], [endX, endY] = path[i + 1];
    const x1 = sx + (endX - sx) * a, y1 = sy + (endY - sy) * a, x2 = sx + (endX - sx) * b, y2 = sy + (endY - sy) * b;
    const dx = x2 - x1, dy = y2 - y1, segmentLength = dx * dx + dy * dy;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = 190 + (x + 0.5) * 644 / width, py = 330 + (y + 0.5) * 364 / height;
      const t = segmentLength ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / segmentLength)) : 0;
      if ((px - x1 - t * dx) ** 2 + (py - y1 - t * dy) ** 2 <= radius ** 2) grid[Math.floor(y / 4)][Math.floor(x / 2)] |= 1 << braille[y % 4][x % 2];
    }
  }
  return grid;
}

/** Rasterize the path in public/brand/logo.svg in its original drawing order. */
export function logoFrame(progress: number, columns = 36, rows = 10): string[] {
  return toLines(logoGrid(0, segments * Math.max(0, Math.min(1, progress)), columns, rows));
}

/** Compact logo shown permanently in the top-left corner. */
export const logoSize = { columns: 16, rows: 4 } as const;
export const drawLogo = (progress: number) => logoFrame(progress, logoSize.columns, logoSize.rows);

type Timers = { set: typeof setInterval; clear: typeof clearInterval };
type AnimationOptions = { env?: Record<string, string | undefined>; durationMs?: number; intervalMs?: number; timers?: Timers };

/** Draw the logo slowly in place. Returns a function that stops the animation. Motion-reduced setups get the finished logo at once. */
export function animateLogo(draw: (lines: string[]) => void, { env = process.env, durationMs = 3200, intervalMs = 80, timers = { set: setInterval, clear: clearInterval } }: AnimationOptions = {}): () => void {
  if (env.CI || env.NO_MOTION || env.REDUCE_MOTION || env.TERM === 'dumb') { draw(drawLogo(1)); return () => {}; }
  const frames = Math.max(1, Math.round(durationMs / intervalMs));
  let frame = 0;
  draw(drawLogo(0));
  const timer = timers.set(() => {
    frame++;
    draw(drawLogo(Math.min(1, frame / frames)));
    if (frame >= frames) timers.clear(timer);
  }, intervalMs);
  return () => timers.clear(timer);
}
