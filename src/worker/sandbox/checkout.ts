import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorField, type CommandSandbox, type FileSandbox } from '../runtime/shared.ts';
import { prepareDependencies } from './dependencies.ts';
import { execWorkerGit } from './worker-git.ts';

export const WORKSPACE = '/tmp/eniloo-workspace/repo';

function stripControls(value: string): string {
  return Array.from(value, char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : char;
  }).join('');
}

// Only propagate redacted diagnostics from the sandbox error.
function sandboxCheckoutError(detail: string): Error {
  return new Error(`Sandbox checkout failed${detail ? `: ${detail}` : '.'}`);
}

// The GitHub credential stays on the worker. The sandbox receives a local bundle only.
export async function checkout(sandbox: CommandSandbox & FileSandbox, repository: string, sha: string, token: string, deadline = Infinity, shouldInstall?: () => Promise<boolean>): Promise<string> {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repository) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid repository or pinned commit.');
  const dir = await mkdtemp(join(tmpdir(), 'eniloo-'));
  const repo = join(dir, 'repo.git'), bundle = join(dir, 'repo.bundle');
  const credential = Buffer.from(`x-access-token:${token}`).toString('base64');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credential}`, GIT_CONFIG_KEY_1: 'safe.bareRepository', GIT_CONFIG_VALUE_1: 'all' };
  const remaining = (timeout: number) => {
    const budget = Math.min(timeout, deadline - Date.now());
    if (budget <= 0) throw new Error('Checkout exceeded its time budget.');
    return budget;
  };
  const git = (args: string[], timeout: number) => execWorkerGit(args, { env, timeout: remaining(timeout), maxBuffer: 1024 * 1024 });
  const checkoutError = (step: string, error: unknown): Error => {
    const code = errorField(error, 'code');
    if (code === 'ENOENT') {
      return new Error(process.env.VERCEL === '1'
        ? 'Git is missing from the Vercel worker build. Check the deployment build output.'
        : 'Git is missing from the worker PATH. Run the worker on a host with Git installed.');
    }
    if (code === 'EACCES') return new Error('The worker does not have permission to execute Git.');
    const stderr = errorField(error, 'stderr');
    const diagnostics = stripControls((typeof stderr === 'string' ? stderr : '')
      .replaceAll(token, '[redacted]')
      .replaceAll(credential, '[redacted]')).trim().slice(0, 1000);
    if (errorField(error, 'killed') === true) {
      return new Error(`Unable to ${step}: Git was terminated${diagnostics ? ` (${diagnostics})` : ''}.`);
    }
    const reason = diagnostics || (typeof code === 'number' ? `Git exited with status ${code}` : '');
    return new Error(`Unable to ${step}${reason ? `: ${reason}` : '.'}`);
  };
  try {
    // Only report sanitized diagnostics because Git runs with an authorization header.
    try {
      await git(['clone', '--bare', '--no-tags', `https://github.com/${repository}.git`, repo], 120000);
    } catch (error) {
      throw checkoutError('clone the repository', error);
    }
    try {
      await git(['-C', repo, 'cat-file', '-e', `${sha}^{commit}`], 30000);
    } catch {
      try {
        await git(['-C', repo, 'fetch', '--no-tags', 'origin', sha], 120000);
        await git(['-C', repo, 'cat-file', '-e', `${sha}^{commit}`], 30000);
      } catch (error) {
        throw checkoutError('find the pinned commit', error);
      }
    }
    try {
      await git(['-C', repo, 'update-ref', 'refs/heads/eniloo-base', sha], 30000);
      await git(['-C', repo, 'bundle', 'create', bundle, 'refs/heads/eniloo-base'], 120000);
    } catch (error) {
      throw checkoutError('bundle the pinned commit', error);
    }
    if ((await stat(bundle)).size > 100 * 1024 * 1024) throw new Error('Repository bundle exceeds the 100 MB limit.');
    await sandbox.files.write('/tmp/repo.bundle', await readFile(bundle));
    try {
      await sandbox.commands.run(`mkdir -p /tmp/eniloo-workspace && git clone --branch eniloo-base /tmp/repo.bundle ${WORKSPACE} && git -C ${WORKSPACE} checkout --detach ${sha} && rm /tmp/repo.bundle`, { timeoutMs: remaining(120000) });
    } catch (error) {
      const stderr = errorField(error, 'stderr');
      const detail = typeof stderr === 'string' ? stripControls(stderr.replaceAll(token, '[redacted]')).trim().slice(0, 1000) : '';
      throw sandboxCheckoutError(detail);
    }
    return await prepareDependencies(sandbox, WORKSPACE, remaining, shouldInstall);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
