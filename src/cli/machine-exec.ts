import { spawn, type ChildProcess } from 'node:child_process';
import { appendFile, mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

// Runs workflow steps for the web app. Every workflow run gets its own directory; the worker's /tmp/eniloo* and
// /tmp/repo.bundle paths are redirected into it, so a run never touches files outside that directory by itself.
export type ExecItem = { id: string; box: string; op: unknown };
export type ExecResult = { exitCode?: number; stdout?: string; stderr?: string; timedOut?: boolean; data?: string; eof?: boolean; error?: string };

const boxId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const safePath = /^[\w./-]+$/;
const workerPath = /\/tmp\/(eniloo[\w.-]*|repo\.bundle)/g;
const HEAD = 100 * 1024, TAIL = 50 * 1024, MAX_READ = 512 * 1024, MAX_AGE_MS = 24 * 60 * 60 * 1000;
const secretName = /(TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL|^ENILOOP|^ANTHROPIC|^OPENAI)/i;

export const workflowRoot = () => join(homedir(), '.eniloop', 'workflows');
export const redirect = (text: string, dir: string) => text.replace(workerPath, (_, name: string) => `${dir}/tmp/${name}`);

function clip(chunks: Buffer[]) {
  const all = Buffer.concat(chunks);
  if (all.length <= HEAD + TAIL) return all.toString('utf8');
  return `${all.subarray(0, HEAD).toString('utf8')}\n[… ${all.length - HEAD - TAIL} bytes omitted …]\n${all.subarray(all.length - TAIL).toString('utf8')}`;
}
const text = (value: unknown, name: string) => { if (typeof value !== 'string') throw new Error(`Invalid ${name}.`); return value; };
const count = (value: unknown, name: string, max: number) => { if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw new Error(`Invalid ${name}.`); return value; };

export function createExecutor(post: (id: string, result: ExecResult) => Promise<unknown>, root = workflowRoot()) {
  const chains = new Map<string, Promise<void>>();
  const children = new Map<string, Set<ChildProcess>>();
  // Boxes that were stopped: operations still queued for them fail instead of recreating their directory.
  const stopped = new Set<string>();
  let active = 0, swept = false;

  const inside = (dir: string, path: string) => {
    const full = resolve(redirect(path, dir));
    if (full !== dir && !full.startsWith(dir + sep)) throw new Error('That path is outside this workflow’s directory.');
    return full;
  };

  async function sweep() {
    if (swept) return;
    swept = true;
    for (const name of await readdir(root).catch(() => [] as string[])) {
      if (!boxId.test(name) || chains.has(name)) continue;
      const info = await stat(join(root, name)).catch(() => undefined);
      if (info && Date.now() - info.mtimeMs > MAX_AGE_MS) await rm(join(root, name), { recursive: true, force: true });
    }
  }

  function run(box: string, dir: string, op: Record<string, unknown>): Promise<ExecResult> {
    const command = text(op.command, 'command');
    const timeoutMs = count(op.timeoutMs, 'timeout', 24 * 60 * 60 * 1000);
    const cwd = typeof op.cwd === 'string' ? inside(dir, op.cwd) : dir;
    const env: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(process.env)) if (!secretName.test(key)) env[key] = value;
    env.GIT_TERMINAL_PROMPT = '0';
    return new Promise(done => {
      const child = spawn('bash', ['-c', redirect(command, dir)], { cwd, env: env as NodeJS.ProcessEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const set = children.get(box) ?? new Set<ChildProcess>();
      set.add(child); children.set(box, set);
      const out: Buffer[] = [], err: Buffer[] = [];
      let timedOut = false, finished = false, held = 0;
      // Output beyond head and tail is dropped while it streams, so a noisy command cannot fill memory.
      const keep = (list: Buffer[]) => (data: Buffer) => { if (held < 8 * (HEAD + TAIL)) { list.push(data); held += data.length; } };
      child.stdout.on('data', keep(out)); child.stderr.on('data', keep(err));
      const stop = () => { try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
      const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
      const end = (result: ExecResult) => { if (finished) return; finished = true; clearTimeout(timer); set.delete(child); done(result); };
      child.on('error', error => end({ error: error.message }));
      child.on('close', code => end({ exitCode: code ?? 1, stdout: clip(out), stderr: clip(err), ...(timedOut ? { timedOut: true } : {}) }));
    });
  }

  async function perform(box: string, op: Record<string, unknown>): Promise<ExecResult> {
    const dir = resolve(root, box);
    if (!safePath.test(dir)) throw new Error('This computer’s home directory path has characters that workflows do not support.');
    await mkdir(join(dir, 'tmp'), { recursive: true, mode: 0o700 });
    if (op.type === 'run') return run(box, dir, op);
    if (op.type === 'write') {
      const path = inside(dir, text(op.path, 'path'));
      await mkdir(dirname(path), { recursive: true });
      const data = Buffer.from(text(op.data, 'data'), 'base64');
      await (op.append === true ? appendFile(path, data) : writeFile(path, data));
      return {};
    }
    if (op.type === 'read') {
      const path = inside(dir, text(op.path, 'path'));
      const offset = count(op.offset, 'offset', Number.MAX_SAFE_INTEGER), length = count(op.length, 'length', MAX_READ);
      const file = await open(path, 'r').catch(error => { throw new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? `File not found: ${op.path}` : (error as Error).message); });
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await file.read(buffer, 0, length, offset);
        const size = (await file.stat()).size;
        return { data: buffer.subarray(0, bytesRead).toString('base64'), eof: offset + bytesRead >= size };
      } finally { await file.close(); }
    }
    throw new Error('Unsupported operation.');
  }

  async function execute(item: ExecItem) {
    let result: ExecResult;
    try {
      if (process.platform === 'win32') throw new Error('Workflow steps cannot run on Windows yet.');
      if (!boxId.test(item.box) || !item.op || typeof item.op !== 'object' || Array.isArray(item.op)) throw new Error('Invalid operation.');
      if (stopped.has(item.box)) throw new Error('This workflow run was stopped.');
      result = await perform(item.box, item.op as Record<string, unknown>);
    } catch (error) { result = { error: error instanceof Error ? error.message : 'Operation failed.' }; }
    await post(item.id, result);
  }

  function killGroups(box: string) {
    for (const child of children.get(box) ?? []) { try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }
  }

  async function kill(item: ExecItem) {
    let result: ExecResult = {};
    try {
      if (!boxId.test(item.box)) throw new Error('Invalid operation.');
      stopped.add(item.box);
      killGroups(item.box);
      await rm(resolve(root, item.box), { recursive: true, force: true });
    } catch (error) { result = { error: error instanceof Error ? error.message : 'Operation failed.' }; }
    await post(item.id, result);
  }

  return {
    /** Operations still running or waiting. */
    pending: () => active,
    /** Stops every running command and deletes the run directories; used when the CLI disconnects, turns workflows off or exits. */
    async stopAll() {
      const boxes = new Set([...chains.keys(), ...children.keys()]);
      for (const box of boxes) { stopped.add(box); killGroups(box); }
      await Promise.all([...boxes].map(box => rm(resolve(root, box), { recursive: true, force: true }).catch(() => {})));
    },
    submit(items: ExecItem[]) {
      for (const item of items) {
        active++;
        const settle = () => { active--; };
        if ((item.op as { type?: unknown } | null)?.type === 'kill') {
          // A kill must not wait behind a command it is meant to stop.
          void kill(item).catch(() => {}).finally(settle);
          continue;
        }
        const previous = chains.get(item.box) ?? Promise.resolve();
        const next = previous.then(() => sweep().catch(() => {})).then(() => execute(item)).catch(() => {}).finally(settle);
        chains.set(item.box, next);
        void next.then(() => { if (chains.get(item.box) === next) chains.delete(item.box); });
      }
    }
  };
}
