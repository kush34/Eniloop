import { limit } from '../limits.ts';
import { randomUUID } from 'node:crypto';
import type { Db, Sandbox } from '../runtime/shared.ts';

// A Sandbox whose commands and files live on one of the owner's connected CLI machines. Operations are queued in
// machine_exec; the CLI claims them on its next poll, runs them in a per-sandbox directory and posts the result.
export const CHUNK_BYTES = 512 * 1024;
const POLL_MS = 250;
const OFFLINE_SECONDS = 60;

export type MachineTarget = { id: string; name: string };
type Result = { exitCode?: number; stdout?: string; stderr?: string; timedOut?: boolean; data?: string; eof?: boolean; error?: string };
export type Wait = (ms: number) => Promise<void>;

/** The online machine for a workflow's stable device id, or an error saying why it cannot run the workflow. */
export async function findMachine(db: Db, owner: string, device: string): Promise<MachineTarget> {
  const rows = await db.query<{ id: string; name: string; online: boolean; snapshot: { workflows?: unknown; platform?: unknown } }>(
    `SELECT id, name, snapshot, seen_at > now() - interval '20 seconds' AS online FROM remote_machines
     WHERE owner=$1 AND device_id=$2 ORDER BY seen_at DESC LIMIT 1`, [owner, device]);
  const machine = rows.rows[0];
  if (!machine) throw new Error('The machine selected for this workflow is not connected to your account. Choose another machine or the cloud sandbox.');
  if (!machine.online) throw new Error(`“${machine.name}” is offline. Start the Eniloop CLI there and enter /remote, or choose another machine.`);
  if (machine.snapshot?.platform === 'win32') throw new Error(`“${machine.name}” runs Windows, which cannot run workflow steps yet.`);
  if (machine.snapshot?.workflows !== true) throw new Error(`“${machine.name}” has not allowed workflows. Enter /settings workflows on in its Eniloop CLI.`);
  return { id: machine.id, name: machine.name };
}

export async function createMachineSandbox(db: Db, machine: MachineTarget, { wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }: { wait?: Wait } = {}): Promise<Sandbox> {
  const box = randomUUID();
  let killed = false;

  async function queue(op: Record<string, unknown>): Promise<string> {
    if (killed) throw new Error('The machine sandbox was stopped.');
    const rows = await db.query<{ id: string }>('INSERT INTO machine_exec (machine_id, box, op) VALUES ($1,$2,$3) RETURNING id::text', [machine.id, box, JSON.stringify(op)]);
    return rows.rows[0].id;
  }

  async function finish(id: string, timeoutMs: number): Promise<Result> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await db.query<{ status: string; result: Result | null; online: boolean }>(
        `SELECT e.status, e.result, m.seen_at > now() - make_interval(secs => $2) AS online FROM machine_exec e JOIN remote_machines m ON m.id=e.machine_id WHERE e.id=$1`, [id, OFFLINE_SECONDS]);
      const row = rows.rows[0];
      if (!row) throw new Error('The machine operation disappeared.');
      if (row.status === 'done') return row.result ?? {};
      if (row.status === 'cancelled') throw new Error('The machine operation was cancelled.');
      if (!row.online) {
        await db.query("UPDATE machine_exec SET status='cancelled', updated_at=now() WHERE id=$1 AND status IN ('pending','running')", [id]);
        throw new Error(`“${machine.name}” went offline during the workflow.`);
      }
      if (Date.now() >= deadline) {
        await db.query("UPDATE machine_exec SET status='cancelled', updated_at=now() WHERE id=$1 AND status IN ('pending','running')", [id]);
        throw new Error(`“${machine.name}” did not respond in time.`);
      }
      await wait(POLL_MS);
    }
  }

  const exec = async (op: Record<string, unknown>, timeoutMs: number): Promise<Result> => {
    const result = await finish(await queue(op), timeoutMs);
    if (result.error) throw new Error(result.error);
    return result;
  };

  return {
    commands: {
      async run(command, options = {}) {
        const timeoutMs = options.timeoutMs ?? limit('ENILOO_MACHINE_COMMAND_TIMEOUT_MS', 60000);
        const result = await exec({ type: 'run', command, cwd: options.cwd, timeoutMs }, timeoutMs + 30000);
        if (result.timedOut) throw Object.assign(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s.`), { stdout: result.stdout ?? '', stderr: result.stderr ?? '' });
        const output = { exitCode: result.exitCode ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
        if (output.exitCode !== 0) throw Object.assign(new Error(`Command exited with code ${output.exitCode}.`), output);
        return output;
      }
    },
    files: {
      async write(path, data) {
        const bytes = typeof data === 'string' ? Buffer.from(data) : data;
        const ids: string[] = [];
        for (let offset = 0; offset === 0 || offset < bytes.length; offset += CHUNK_BYTES) {
          ids.push(await queue({ type: 'write', path, append: offset > 0, data: bytes.subarray(offset, offset + CHUNK_BYTES).toString('base64') }));
        }
        // The machine runs a sandbox's operations in order, so the last result covers the earlier chunks.
        await finish(ids[ids.length - 1], 60000 + ids.length * 5000);
        const failed = await db.query<{ error: string }>("SELECT result->>'error' AS error FROM machine_exec WHERE id = ANY($1::bigint[]) AND result->>'error' IS NOT NULL LIMIT 1", [ids]);
        if (failed.rows[0]) throw new Error(failed.rows[0].error);
        return undefined;
      },
      async read(path) {
        const chunks: Buffer[] = [];
        for (let offset = 0;;) {
          const result = await exec({ type: 'read', path, offset, length: CHUNK_BYTES }, 60000);
          const part = Buffer.from(result.data ?? '', 'base64');
          chunks.push(part);
          offset += part.length;
          if (result.eof || !part.length) return Buffer.concat(chunks).toString('utf8');
        }
      }
    },
    async kill() {
      if (killed) return;
      killed = true;
      await db.query("UPDATE machine_exec SET status='cancelled', updated_at=now() WHERE machine_id=$1 AND box=$2 AND status='pending'", [machine.id, box]);
      try {
        const rows = await db.query<{ id: string }>('INSERT INTO machine_exec (machine_id, box, op) VALUES ($1,$2,$3) RETURNING id::text', [machine.id, box, JSON.stringify({ type: 'kill' })]);
        await finish(rows.rows[0].id, 15000);
      } catch { /* The machine may already be offline; its CLI removes leftover directories older than a day. */ }
      await db.query('DELETE FROM machine_exec WHERE machine_id=$1 AND box=$2', [machine.id, box]);
    }
  };
}
