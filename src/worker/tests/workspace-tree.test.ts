import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as callback } from 'node:child_process';
import { promisify } from 'node:util';
import { workspaceTree } from '../workflows/run-workflow.ts';
import { readWorkspaceChanges, workspaceChangesKind, workspaceChangeReporter } from '../runtime/workspace-changes.ts';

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

test('live changes reports added, modified, deleted and reverted files without staging them', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-changes-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const exec = promisify(callback);
  const git = async (...args: string[]) => (await exec('git', args, { cwd: dir })).stdout;
  await git('init', '-q');
  await writeFile(join(dir, 'edit.txt'), 'initial\n');
  await writeFile(join(dir, 'remove.txt'), 'initial\n');
  await git('add', '.');
  await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
  const baseSha = (await git('rev-parse', 'HEAD')).trim();
  await writeFile(join(dir, 'edit.txt'), 'edited\n');
  await rm(join(dir, 'remove.txt'));
  await writeFile(join(dir, 'new file.txt'), 'new\n');
  const before = await git('status', '--porcelain');
  const events: string[] = [];
  const report = workspaceChangeReporter(dir, baseSha, async (kind, message) => {
    assert.equal(kind, workspaceChangesKind);
    events.push(message);
  });
  const sandbox = { commands: { run: async (command: string) => ({ exitCode: 0, ...(await exec('bash', ['-c', command], { cwd: dir })) }) } };
  await report(sandbox);
  await report(sandbox);
  assert.equal(events.length, 1);
  const first = readWorkspaceChanges(events[0]);
  assert.equal(first?.count, 3);
  assert.deepEqual(first.files, [
    { path: 'edit.txt', status: 'modified' }, { path: 'remove.txt', status: 'deleted' }, { path: 'new file.txt', status: 'added' },
  ]);
  assert.match(first.patch ?? '', /^\+edited$/m);
  assert.match(first.patch ?? '', /^\+new$/m);
  assert.match(first.patch ?? '', /^--- a\/remove\.txt$/m);
  assert.equal(first.partial, false);
  assert.equal(await git('status', '--porcelain'), before);

  await writeFile(join(dir, 'edit.txt'), 'edited again\n');
  await report(sandbox);
  assert.match(readWorkspaceChanges(events[1])?.patch ?? '', /^\+edited again$/m);

  await writeFile(join(dir, 'edit.txt'), 'large line\n'.repeat(2000));
  await report(sandbox);
  const partial = readWorkspaceChanges(events[2]);
  assert.equal(partial?.partial, true);
  assert.ok(events[2].length < 16000);
  assert.match(partial.patch ?? '', /\n$/);

  await git('restore', '--', 'edit.txt', 'remove.txt');
  await rm(join(dir, 'new file.txt'));
  await report(sandbox);
  assert.deepEqual(readWorkspaceChanges(events[3]), { count: 0, files: [] });
});
