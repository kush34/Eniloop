import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installDependencies } from './dependencies.ts';

const budget = (timeout: number) => timeout;
function sandbox(files: Record<string, string>) {
  const commands: string[] = [];
  return { commands, sandbox: {
    commands: { run: async (command: string) => { commands.push(command); return { stdout: '', stderr: '', exitCode: 0 }; } },
    files: { write: async () => {}, read: async (path: string) => { if (!(path in files)) throw new Error('missing'); return files[path]; } }
  } };
}

test('dependencies are skipped without a root lockfile', async () => {
  const fake = sandbox({ '/ws/package.json': '{}' });
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-test-'));
  try {
    assert.match(await installDependencies(fake.sandbox, '/ws', dir, budget), /No package-lock\.json/);
    assert.deepEqual(fake.commands, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a failed install is reported and leaves the sandbox untouched', async () => {
  const fake = sandbox({ '/ws/package.json': '{', '/ws/package-lock.json': '{' });
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-test-'));
  try {
    assert.match(await installDependencies(fake.sandbox, '/ws', dir, budget), /Dependencies could not be installed/);
    assert.deepEqual(fake.commands, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
