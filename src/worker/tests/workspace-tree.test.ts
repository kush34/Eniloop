import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as callback } from 'node:child_process';
import { promisify } from 'node:util';
import { workspaceTree } from '../workflows/run-workflow.ts';

test('workspace tree captures staged, unstaged and new files without changing the index', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-tree-test-'));
  const exec = promisify(callback);
  const git = async (...args: string[]) => (await exec('git', args, { cwd: dir })).stdout;
  try {
    await git('init', '-q');
    await writeFile(join(dir, 'tracked'), 'initial\n');
    await git('add', 'tracked');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    await writeFile(join(dir, 'tracked'), 'staged\n');
    await git('add', 'tracked');
    await writeFile(join(dir, 'tracked'), 'unstaged\n');
    await writeFile(join(dir, 'new-file'), 'new\n');
    const before = await git('status', '--porcelain');
    const sandbox = { commands: { run: async (command: string) => ({ exitCode: 0, ...(await exec('bash', ['-c', command], { cwd: dir })) }) } };
    const first = await workspaceTree(sandbox, 5000);
    assert.equal(await git('status', '--porcelain'), before);
    await writeFile(join(dir, 'new-file'), 'changed\n');
    assert.notEqual(await workspaceTree(sandbox, 5000), first);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
