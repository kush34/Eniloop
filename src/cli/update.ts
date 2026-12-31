import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Exit code the interactive UI uses to ask its launcher to install the update and start again. */
export const RESTART_FOR_UPDATE = 75;

// The user's own environment, without project .env values: those could redirect or hijack npm.
// The launcher captures it before loading .env and hands it to the interactive UI.
export const shellEnv: NodeJS.ProcessEnv = process.env.ENILOOP_SHELL_ENV ? JSON.parse(process.env.ENILOOP_SHELL_ENV) as NodeJS.ProcessEnv : { ...process.env };
delete process.env.ENILOOP_SHELL_ENV;

// Published builds live in dist/ next to package.json; a source checkout runs the .ts files.
// Bundled hosts (the desktop app) have no package.json next to the bundle, so version detection is best-effort.
const published = (() => {
  try { return !import.meta.url.endsWith('.ts'); } catch { return false; }
})();
export const cliVersion: string | undefined = published ? (() => {
  try { return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version; } catch { return undefined; }
})() : undefined;

const windows = process.platform === 'win32';
const npmCommand = windows ? 'npm.cmd' : 'npm';
// npm runs from the home directory so a project .npmrc cannot choose the registry.
const npmOptions = () => ({ cwd: homedir(), env: shellEnv, shell: windows });

function npm(args: string[]) {
  return new Promise<string>((resolve, reject) => execFile(npmCommand, args, { ...npmOptions(), timeout: 30000 }, (error, stdout) => error ? reject(new Error(`Could not run npm ${args[0]}. Check your connection and npm setup.`)) : resolve(stdout.trim())));
}

export function isNewer(candidate: string, current: string) {
  const parts = (value: string) => value.split('-')[0].split('.').map(Number);
  const [a, b] = [parts(candidate), parts(current)];
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return current.includes('-') && !candidate.includes('-');
}

/** The newer published version, if there is one. */
export async function availableUpdate() {
  if (!cliVersion) return;
  const latest = await npm(['view', 'eniloop', 'version']);
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(latest)) throw new Error('npm returned an unexpected version.');
  return isNewer(latest, cliVersion) ? latest : undefined;
}

/** Explain up front why this copy cannot replace itself, before the UI closes. */
export async function assertCanUpdate() {
  if (!published) throw new Error('This CLI runs from a source checkout. Update it with git pull.');
  const globalRoot = await npm(['root', '-g']);
  const installedIn = dirname(fileURLToPath(new URL('..', import.meta.url)));
  let matches = false;
  try { matches = realpathSync(globalRoot) === realpathSync(installedIn); } catch { /* No global packages yet. */ }
  if (!matches) throw new Error('Self-update needs a global npm install. Update Eniloop the same way you installed it.');
  try { accessSync(globalRoot, constants.W_OK); }
  catch { throw new Error('No permission to update the global install. Run: sudo npm install -g eniloop@latest'); }
}

export function installLatest() {
  const child = spawn(npmCommand, ['install', '-g', 'eniloop@latest'], { ...npmOptions(), stdio: 'inherit' });
  return new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`npm install failed${code === null ? '' : ` with exit code ${code}`}.`)));
  });
}
