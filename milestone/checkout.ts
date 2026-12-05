import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { errorField, type CommandSandbox, type FileSandbox } from './shared.ts';

const execFile = promisify(execFileCallback);
export const WORKSPACE = '/tmp/eniloo-workspace/repo';

// The GitHub credential stays on the worker. The sandbox receives a local bundle only.
export async function checkout(sandbox: CommandSandbox & FileSandbox, repository: string, sha: string, token: string): Promise<void> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repository) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid repository or pinned commit.');
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-'));
  const repo = join(dir, 'repo.git'), bundle = join(dir, 'repo.bundle');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`, GIT_CONFIG_KEY_1: 'safe.bareRepository', GIT_CONFIG_VALUE_1: 'all' };
  const detail = (error: unknown): string => {
    const stderr = errorField(error, 'stderr');
    if (typeof stderr !== 'string') return '';
    const credential = Buffer.from(`x-access-token:${token}`).toString('base64');
    return stderr
      .replaceAll(token, '[redacted]')
      .replaceAll(credential, '[redacted]')
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 1000);
  };
  try {
    // Suppress Git output: errors must never include the authorization header.
    try {
      await execFile('git', ['clone', '--bare', '--no-tags', `https://github.com/${repository}.git`, repo], { env, timeout: 120000, maxBuffer: 1024 * 1024 });
      try {
        await execFile('git', ['-C', repo, 'cat-file', '-e', `${sha}^{commit}`], { env, timeout: 30000, maxBuffer: 1024 * 1024 });
      } catch (originalError) {
        try {
          await execFile('git', ['-C', repo, 'fetch', '--no-tags', 'origin', sha], { env, timeout: 120000, maxBuffer: 1024 * 1024 });
          await execFile('git', ['-C', repo, 'cat-file', '-e', `${sha}^{commit}`], { env, timeout: 30000, maxBuffer: 1024 * 1024 });
        } catch (fetchError) {
          const diagnostics = detail(fetchError) || detail(originalError);
          throw new Error(`Unable to find the pinned commit${diagnostics ? `: ${diagnostics}` : '.'}`);
        }
      }
      await execFile('git', ['-C', repo, 'update-ref', 'refs/heads/eniloo-base', sha], { env, timeout: 30000 });
      await execFile('git', ['-C', repo, 'bundle', 'create', bundle, 'refs/heads/eniloo-base'], { env, timeout: 120000 });
    } catch (error) {
      if (error instanceof Error && (error.message.startsWith('Unable to find') || error.message.startsWith('Unable to clone') || error.message.startsWith('Unable to bundle'))) throw error;
      const diagnostics = detail(error);
      throw new Error(`Unable to clone the repository or bundle its pinned commit${diagnostics ? `: ${diagnostics}` : '.'}`);
    }
    if ((await stat(bundle)).size > 100 * 1024 * 1024) throw new Error('Repository bundle exceeds the 100 MB limit.');
    await sandbox.files.write('/tmp/repo.bundle', await readFile(bundle));
    try {
      await sandbox.commands.run(`mkdir -p /tmp/eniloo-workspace && git clone --branch eniloo-base /tmp/repo.bundle ${WORKSPACE} && git -C ${WORKSPACE} checkout --detach ${sha} && rm /tmp/repo.bundle`, { timeoutMs: 120000 });
    } catch (error) {
      const stderr = errorField(error, 'stderr');
      const detail = typeof stderr === 'string' ? stderr.replaceAll(token, '[redacted]').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 1000) : '';
      throw new Error(`Sandbox checkout failed${detail ? `: ${detail}` : '.'}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
