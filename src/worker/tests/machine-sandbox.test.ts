import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_BYTES, createMachineSandbox, findMachine } from '../sandbox/machine-sandbox.ts';
import type { Db } from '../runtime/shared.ts';

type Row = { id: string; box: string; op: Record<string, unknown>; status: string; result?: Record<string, unknown> };
// An in-memory machine_exec table. `machine` plays the CLI: it answers each pending operation when the sandbox waits.
function fixture(machine: (op: Record<string, unknown>) => Record<string, unknown> | undefined, snapshot: Record<string, unknown> = { workflows: true }, online = true) {
  const rows: Row[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('FROM remote_machines')) return { rows: params[1] === 'known' ? [{ id: 'm1', name: 'Laptop', online, snapshot }] : [] };
      if (sql.startsWith('INSERT INTO machine_exec')) { rows.push({ id: String(rows.length + 1), box: String(params[1]), op: JSON.parse(String(params[2])), status: 'pending' }); return { rows: [{ id: String(rows.length) }] }; }
      if (sql.includes('SELECT e.status')) { const row = rows.find(item => item.id === params[0])!; return { rows: [{ status: row.status, result: row.result ?? null, online: true }] }; }
      if (sql.includes("SELECT result->>'error'")) return { rows: rows.filter(row => (params[0] as string[]).includes(row.id) && row.result?.error).map(row => ({ error: row.result!.error })) };
      if (sql.startsWith('UPDATE machine_exec')) { for (const row of rows) if ((sql.includes('box=$2') ? row.box === params[1] : row.id === params[0]) && ['pending', 'running'].includes(row.status)) row.status = 'cancelled'; return { rows: [] }; }
      if (sql.startsWith('DELETE FROM machine_exec')) { rows.length = 0; return { rows: [] }; }
      throw new Error(`Unexpected query: ${sql}`);
    }
  } as unknown as Db;
  const wait = async () => { for (const row of rows) if (row.status === 'pending') { const result = machine(row.op); if (result) { row.result = result; row.status = 'done'; } } };
  return { db, rows, wait };
}

test('a machine sandbox runs commands and reports non-zero exits like the cloud sandbox', async () => {
  const { db, wait, rows } = fixture(op => op.command === 'false' ? { exitCode: 3, stdout: 'o', stderr: 'e' } : { exitCode: 0, stdout: 'ok', stderr: '' });
  const sandbox = await createMachineSandbox(db, { id: 'm1', name: 'Laptop' }, { wait });
  assert.deepEqual(await sandbox.commands.run('echo ok', { cwd: '/tmp/eniloo-workspace/repo', timeoutMs: 5000 }), { exitCode: 0, stdout: 'ok', stderr: '' });
  assert.equal(rows[0].op.cwd, '/tmp/eniloo-workspace/repo');
  await assert.rejects(sandbox.commands.run('false'), (error: Error & { exitCode?: number; stdout?: string }) => error.exitCode === 3 && error.stdout === 'o');
});

test('a command that times out throws without an exit code', async () => {
  const { db, wait } = fixture(() => ({ timedOut: true, stdout: 'partial', stderr: '' }));
  const sandbox = await createMachineSandbox(db, { id: 'm1', name: 'Laptop' }, { wait });
  await assert.rejects(sandbox.commands.run('sleep 99', { timeoutMs: 1000 }), (error: Error & { exitCode?: number }) => /timed out/.test(error.message) && error.exitCode === undefined);
});

test('large files are written in chunks and read back in order', async () => {
  const files = new Map<string, Buffer>();
  const { db, wait, rows } = fixture(op => {
    const path = String(op.path);
    if (op.type === 'write') { files.set(path, Buffer.concat([op.append ? files.get(path) ?? Buffer.alloc(0) : Buffer.alloc(0), Buffer.from(String(op.data), 'base64')])); return {}; }
    if (op.type === 'read') { const file = files.get(path); if (!file) return { error: `File not found: ${path}` }; const part = file.subarray(Number(op.offset), Number(op.offset) + Number(op.length)); return { data: part.toString('base64'), eof: Number(op.offset) + part.length >= file.length }; }
    return {};
  });
  const sandbox = await createMachineSandbox(db, { id: 'm1', name: 'Laptop' }, { wait });
  const text = 'x'.repeat(CHUNK_BYTES * 2 + 10);
  await sandbox.files.write('/tmp/repo.bundle', Buffer.from(text));
  assert.equal(rows.filter(row => row.op.type === 'write').length, 3);
  assert.equal(await sandbox.files.read('/tmp/repo.bundle'), text);
  await assert.rejects(sandbox.files.read('/tmp/missing'), /not found/);
});

test('a failed chunk fails the whole write', async () => {
  let writes = 0;
  const { db, wait } = fixture(() => ({ ...(++writes === 1 ? { error: 'disk full' } : {}) }));
  const sandbox = await createMachineSandbox(db, { id: 'm1', name: 'Laptop' }, { wait });
  await assert.rejects(sandbox.files.write('/tmp/repo.bundle', Buffer.alloc(CHUNK_BYTES + 1)), /disk full/);
});

test('kill cancels pending work, asks the machine to clean up and blocks further operations', async () => {
  const { db, wait, rows } = fixture(op => op.type === 'kill' ? {} : undefined);
  const sandbox = await createMachineSandbox(db, { id: 'm1', name: 'Laptop' }, { wait });
  await sandbox.kill();
  await sandbox.kill();
  assert.equal(rows.length, 0);
  await assert.rejects(sandbox.commands.run('echo hi'), /stopped/);
});

test('findMachine explains why a machine cannot run workflows', async () => {
  const get = (snapshot?: Record<string, unknown>, online?: boolean) => findMachine(fixture(() => undefined, snapshot, online).db, 'owner', 'known');
  assert.deepEqual(await get({ workflows: true }), { id: 'm1', name: 'Laptop' });
  await assert.rejects(findMachine(fixture(() => undefined).db, 'owner', 'unknown'), /not connected/);
  await assert.rejects(get({ workflows: true }, false), /offline/);
  await assert.rejects(get({}), /\/settings workflows on/);
  await assert.rejects(get({ workflows: true, platform: 'win32' }), /Windows/);
});
