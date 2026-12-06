import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CommandSandbox, FileSandbox } from './shared.ts';

const execFile = promisify(execFileCallback);
const MAX_ARCHIVE_BYTES = 150 * 1024 * 1024;

// The sandbox is offline, so install on the worker host and copy node_modules in.
// Scripts stay disabled and the environment is scrubbed because the repository is untrusted.
// Failures are reported, not thrown: the agent can still work without dependencies.
export async function installDependencies(
  sandbox: CommandSandbox & FileSandbox, workspace: string, dir: string, budget: (timeout: number) => number
): Promise<string> {
  let manifest: string, lockfile: string;
  try {
    manifest = await sandbox.files.read(`${workspace}/package.json`);
    lockfile = await sandbox.files.read(`${workspace}/package-lock.json`);
  } catch {
    return 'No package-lock.json at the repository root; dependencies were not installed.';
  }
  const project = join(dir, 'deps');
  // NODE_ENV must not be production here, or npm ci would skip the dev dependencies that tests need.
  const env = { NODE_ENV: 'development' as const, PATH: process.env.PATH, HOME: dir, npm_config_cache: join(dir, 'npm-cache') };
  const archive = join(dir, 'node_modules.tgz');
  try {
    await mkdir(project);
    await writeFile(join(project, 'package.json'), manifest);
    await writeFile(join(project, 'package-lock.json'), lockfile);
    await execFile('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--no-progress'],
      { cwd: project, env, timeout: budget(300000), maxBuffer: 1024 * 1024 });
    await execFile('tar', ['-czf', archive, '-C', project, 'node_modules'], { env, timeout: budget(120000) });
    if ((await stat(archive)).size > MAX_ARCHIVE_BYTES) return 'Dependencies exceed the 150 MB limit and were not installed.';
    // Keep node_modules out of the recorded diff even when the repository does not ignore it.
    await sandbox.commands.run(`printf 'node_modules\\n' >> ${workspace}/.git/info/exclude`, { timeoutMs: budget(30000) });
    await sandbox.files.write('/tmp/node_modules.tgz', await readFile(archive));
    await sandbox.commands.run(`tar -xzf /tmp/node_modules.tgz -C ${workspace} && rm /tmp/node_modules.tgz`, { timeoutMs: budget(120000) });
    return 'Installed dependencies from package-lock.json into the sandbox.';
  } catch (error) {
    if (error instanceof Error && /time budget/.test(error.message)) throw error;
    const stderr = (error as { stderr?: unknown }).stderr;
    // eslint-disable-next-line no-control-regex
    const detail = typeof stderr === 'string' ? stderr.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 300) : '';
    return `Dependencies could not be installed${detail ? `: ${detail}` : '.'}`;
  }
}
