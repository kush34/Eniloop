import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from './sessions.ts';

export type FolderUser = 'terminal' | 'background';

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
};

/**
 * A folder's threads live in one file that is rewritten whole, so the background service and a
 * terminal must never hold the same folder. Returns the release function, or nothing if taken.
 */
export function claimFolder(user: FolderUser, cwd = process.cwd(), pid = process.pid) {
  const dir = `${new SessionStore(cwd).path}.open`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const own = join(dir, `${user}-${pid}`);
  const release = () => rmSync(own, { force: true });
  // Claim first, then look: two processes starting together cannot both miss each other.
  writeFileSync(own, '', { mode: 0o600 });
  for (const name of readdirSync(dir)) {
    const [, other, otherPid] = /^(terminal|background)-(\d+)$/.exec(name) ?? [];
    if (!other || Number(otherPid) === pid) continue;
    // A marker from before this boot is stale even if its process number has been reused.
    const stale = !alive(Number(otherPid)) || (statSync(join(dir, name), { throwIfNoEntry: false })?.mtimeMs ?? 0) < Date.now() - uptime() * 1000;
    if (stale) { rmSync(join(dir, name), { force: true }); continue; }
    // Two terminals in one folder work as they always have.
    if (user === 'terminal' && other === 'terminal') continue;
    release();
    return undefined;
  }
  return release;
}
