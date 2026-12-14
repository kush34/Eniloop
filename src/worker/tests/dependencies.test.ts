import assert from 'node:assert/strict';
import test from 'node:test';
import { installDependencies, prepareDependencies, SANDBOX_NETWORK } from '../sandbox/dependencies.ts';

const budget = (timeout: number) => timeout;
function sandbox(files: Record<string, string>, fail?: string) {
  const commands: string[] = [], writes: { path: string; data: string | Buffer }[] = [];
  return { commands, writes, sandbox: {
    commands: { run: async (command: string) => {
      commands.push(command);
      if (fail && command.startsWith('npm')) throw Object.assign(new Error('exit 1'), { stderr: fail });
      return { stdout: '', stderr: '', exitCode: 0 };
    } },
    files: { write: async (path: string, data: string | Buffer) => { writes.push({ path, data }); }, read: async (path: string) => { if (!(path in files)) throw new Error('missing'); return files[path]; } }
  } };
}

test('the sandbox network allows package registries and denies everything else', () => {
  assert.deepEqual(SANDBOX_NETWORK.denyOut, ['0.0.0.0/0']);
  for (const host of ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'index.crates.io', 'static.crates.io', 'proxy.golang.org']) assert.ok(SANDBOX_NETWORK.allowOut.includes(host), host);
  assert.ok(!SANDBOX_NETWORK.allowOut.some(host => /github|example/.test(host)));
});

test('dependencies are skipped without a root package.json and the agent is pointed at subdirectories', async () => {
  const fake = sandbox({});
  assert.match(await installDependencies(fake.sandbox, '/ws', budget), /No package\.json.*subdirectory/);
  assert.deepEqual(fake.commands, []);
});

test('without a lockfile npm install runs from package.json and writes no lockfile', async () => {
  const fake = sandbox({ '/ws/package.json': '{}' });
  assert.match(await installDependencies(fake.sandbox, '/ws', budget), /from package\.json.*no lockfile/);
  assert.match(fake.commands[1], /^npm install --no-package-lock /);
});

test('npm ci runs in the workspace and node_modules stays out of the diff', async () => {
  const fake = sandbox({ '/ws/package-lock.json': '{}' });
  assert.match(await installDependencies(fake.sandbox, '/ws', budget), /Installed dependencies/);
  assert.equal(fake.commands.length, 2);
  assert.match(fake.commands[0], /\/ws\/\.git\/info\/exclude/);
  assert.match(fake.commands[1], /^npm ci/);
});

test('a failed install is reported with the npm error instead of throwing', async () => {
  const fake = sandbox({ '/ws/package-lock.json': '{}' }, 'npm error code ENOTFOUND');
  assert.match(await installDependencies(fake.sandbox, '/ws', budget), /could not be installed: npm error code ENOTFOUND/);
});

test('supervised setup skips automatic installs and their lifecycle scripts', async () => {
  const fake = sandbox({ '/ws/package-lock.json': '{}' });
  assert.match(await prepareDependencies(fake.sandbox, '/ws', budget, async () => false), /skipped/);
  assert.deepEqual(fake.commands, []);
  assert.deepEqual(fake.writes, [{ path: '/ws/.git/info/exclude', data: '\nnode_modules\n' }]);
});
