const path = [[512, 512], [372, 372], [232, 512], [372, 652], [512, 512], [652, 372], [792, 512], [652, 652], [512, 512]] as const;
const braille = [[0, 3], [1, 4], [2, 5], [6, 7]] as const;
const width = 72, height = 40;
const strokeRadius = 42;

/** Rasterize the path in public/brand/logo.svg in its original drawing order. */
export function logoFrame(progress: number): string[] {
  const grid = Array.from({ length: height / 4 }, () => Array<number>(width / 2).fill(0));
  const length = (path.length - 1) * Math.max(0, Math.min(1, progress));
  for (let i = 0; i < Math.min(path.length - 1, Math.ceil(length)); i++) {
    const [x1, y1] = path[i], [endX, endY] = path[i + 1];
    const fraction = Math.min(1, length - i), x2 = x1 + (endX - x1) * fraction, y2 = y1 + (endY - y1) * fraction;
    const dx = x2 - x1, dy = y2 - y1, segmentLength = dx * dx + dy * dy;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = 190 + (x + 0.5) * 644 / width, py = 330 + (y + 0.5) * 364 / height;
      const t = segmentLength ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / segmentLength)) : 0;
      if ((px - x1 - t * dx) ** 2 + (py - y1 - t * dy) ** 2 <= strokeRadius ** 2) grid[Math.floor(y / 4)][Math.floor(x / 2)] |= 1 << braille[y % 4][x % 2];
    }
  }
  return grid.map(row => row.map(cell => cell ? String.fromCodePoint(0x2800 + cell) : ' ').join(''));
}

type Output = Pick<NodeJS.WriteStream, 'write' | 'isTTY' | 'columns' | 'rows'>;
type AnimationOptions = { output?: Output; env?: Record<string, string | undefined>; wait?: (ms: number) => Promise<void> };

/** Show a brief launch animation without affecting non-interactive CLI commands. */
export async function playLaunchAnimation({ output = process.stdout, env = process.env, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: AnimationOptions = {}): Promise<boolean> {
  if (!output.isTTY || env.TERM === 'dumb' || env.CI || env.NO_MOTION || env.REDUCE_MOTION || (output.columns ?? 0) < 40 || (output.rows ?? 0) < 13) return true;
  const left = ' '.repeat(Math.max(0, Math.floor(((output.columns ?? width / 2) - width / 2) / 2)));
  const top = '\n'.repeat(Math.max(0, Math.floor(((output.rows ?? 9) - height / 4 - 2) / 2)));
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.on('SIGINT', interrupt);
  try {
    output.write('\x1b[?1049h\x1b[?25l');
    for (let frame = 1; frame <= 12; frame++) {
      const logo = logoFrame(frame / 12).map(line => left + line).join('\n');
      output.write(`\x1b[H\x1b[2J${top}${logo}\n\n${left}${' '.repeat(Math.floor((width / 2 - 7) / 2))}ENILOOP`);
      await wait(40);
      if (interrupted) break;
    }
  } finally {
    output.write('\x1b[?25h\x1b[?1049l');
    process.off('SIGINT', interrupt);
  }
  return !interrupted;
}
