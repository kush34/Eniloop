import { execFile as execFileCallback } from 'node:child_process';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

export function execWorkerGit(args: string[], options: { env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number; cwd?: string }) {
  if (process.env.VERCEL !== '1') return execFile('git', args, options);

  const root = join(process.cwd(), 'worker-git-runtime');
  const bin = join(root, 'bin');
  return execFile(join(bin, 'git'), args, {
    ...options,
    env: {
      ...options.env,
      GIT_EXEC_PATH: bin,
      GIT_SSL_CAINFO: join(root, 'ca-bundle.crt'),
      GIT_TEMPLATE_DIR: '',
      LD_LIBRARY_PATH: join(root, 'lib'),
      PATH: options.env.PATH ? `${bin}${delimiter}${options.env.PATH}` : bin,
    },
  });
}
