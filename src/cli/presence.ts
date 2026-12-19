import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname, platform } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { remoteRequest } from './remote.ts';

const configDir = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'eniloop');
const identityPath = () => join(configDir(), 'machine-id');
const installedPath = () => join(configDir(), 'presence-installed');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

/** A random installation identity, shared by presence and interactive sessions. */
export async function machineId() {
  const path = identityPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try { await writeFile(path, randomUUID(), { mode: 0o600, flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const value = (await readFile(path, 'utf8')).trim();
  if (!uuid.test(value)) throw new Error('Invalid machine identity.');
  return value;
}

export async function reportPresence() {
  await remoteRequest({ action: 'heartbeat', id: await machineId(), name: hostname() });
}

export async function runPresence() {
  for (;;) {
    try { await reportPresence(); }
    catch (error) { process.stderr.write(`Presence: ${error instanceof Error ? error.message : 'Connection failed.'}\n`); }
    await new Promise(resolve => setTimeout(resolve, 30000));
  }
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const systemdArg = (value: string) => `"${value.replace(/%/g, '%%').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
function exec(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => execFile(command, args, { timeout: 20000, windowsHide: true }, error => error ? reject(error) : resolve()));
}

/** Install a per-user startup service. The CLI path must be a stable installation path. */
export async function installPresence(entry: string, node = process.execPath, os = platform()) {
  if (os === 'linux') {
    const file = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user', 'eniloop-presence.service');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `[Unit]\nDescription=Eniloop machine presence\nAfter=network-online.target\n\n[Service]\nExecStart=${systemdArg(node)} ${systemdArg(entry)} presence run\nRestart=always\nRestartSec=15\n\n[Install]\nWantedBy=default.target\n`);
    await exec('systemctl', ['--user', 'daemon-reload']);
    await exec('systemctl', ['--user', 'enable', '--now', 'eniloop-presence.service']);
  } else if (os === 'darwin') {
    const file = join(homedir(), 'Library', 'LaunchAgents', 'app.eniloop.presence.plist');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>app.eniloop.presence</string><key>ProgramArguments</key><array>${[node, entry, 'presence', 'run'].map(value => `<string>${xml(value)}</string>`).join('')}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer></dict></plist>`);
    const domain = `gui/${process.getuid!()}`;
    await exec('launchctl', ['bootout', domain, file]).catch(() => {});
    await exec('launchctl', ['bootstrap', domain, file]);
  } else if (os === 'win32') {
    if ([node, entry].some(value => /["\r\n]/.test(value))) throw new Error('The CLI path contains unsupported characters.');
    await exec('schtasks.exe', ['/Create', '/F', '/SC', 'ONLOGON', '/TN', 'Eniloop Presence', '/TR', `"${node}" "${entry}" presence run`]);
    await exec('schtasks.exe', ['/Run', '/TN', 'Eniloop Presence']);
  } else throw new Error(`Presence service is not supported on ${os}.`);
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  await writeFile(installedPath(), entry, { mode: 0o600 });
}

export async function ensurePresence(entry: string) {
  try { if (await readFile(installedPath(), 'utf8') === entry) return; } catch { /* Not installed yet. */ }
  await installPresence(entry);
}

export async function uninstallPresence(os = platform()) {
  try { await access(installedPath()); } catch { return; }
  if (os === 'linux') {
    await exec('systemctl', ['--user', 'disable', '--now', 'eniloop-presence.service']).catch(() => {});
    await rm(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user', 'eniloop-presence.service'), { force: true });
    await exec('systemctl', ['--user', 'daemon-reload']).catch(() => {});
  } else if (os === 'darwin') {
    const file = join(homedir(), 'Library', 'LaunchAgents', 'app.eniloop.presence.plist');
    await exec('launchctl', ['bootout', `gui/${process.getuid!()}`, file]).catch(() => {});
    await rm(file, { force: true });
  } else if (os === 'win32') {
    await exec('schtasks.exe', ['/End', '/TN', 'Eniloop Presence']).catch(() => {});
    await exec('schtasks.exe', ['/Delete', '/F', '/TN', 'Eniloop Presence']).catch(() => {});
  }
  await rm(installedPath(), { force: true });
}

/** Version managers put short-lived links on PATH; the service needs the real folders behind them. */
export function stablePath(path = process.env.PATH ?? '') {
  return [...new Set(path.split(delimiter).flatMap(entry => {
    try { return [realpathSync(entry)]; } catch { return []; }
  }))].join(delimiter);
}

/** Your choices of app, config folder and crash reporting have to follow into the service. */
const carried = ['ENILOOP_URL', 'ENILOOP_TELEMETRY', 'XDG_CONFIG_HOME'];

/** The service that keeps one folder controllable from the web with no terminal open. */
export function backgroundService(entry: string, folder: string, path: string, node = process.execPath, os = platform(), env: Record<string, string | undefined> = process.env) {
  const variables: [string, string][] = [['PATH', path], ...carried.flatMap((name): [string, string][] => env[name] ? [[name, env[name]]] : [])];
  if ([entry, folder, node, ...variables.map(([, value]) => value)].some(value => /[\r\n]/.test(value))) throw new Error('A folder path or setting contains unsupported characters.');
  if (os === 'linux') return {
    file: join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user', 'eniloop-serve.service'),
    // Agent commands rely on the same tools as your shell, and a service starts with almost none of them on PATH.
    content: `[Unit]\nDescription=Eniloop background control\nAfter=network-online.target\n\n[Service]\nWorkingDirectory=${folder.replace(/%/g, '%%')}\n${variables.map(([name, value]) => `Environment=${systemdArg(`${name}=${value}`)}`).join('\n')}\nExecStart=${systemdArg(node)} ${systemdArg(entry)} serve\nRestart=on-failure\nRestartSec=15\n\n[Install]\nWantedBy=default.target\n`,
  };
  if (os === 'darwin') return {
    file: join(homedir(), 'Library', 'LaunchAgents', 'app.eniloop.serve.plist'),
    content: `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>Label</key><string>app.eniloop.serve</string><key>ProgramArguments</key><array>${[node, entry, 'serve'].map(value => `<string>${xml(value)}</string>`).join('')}</array><key>WorkingDirectory</key><string>${xml(folder)}</string><key>EnvironmentVariables</key><dict>${variables.map(([name, value]) => `<key>${name}</key><string>${xml(value)}</string>`).join('')}</dict><key>StandardErrorPath</key><string>${xml(join(configDir(), 'serve.log'))}</string><key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict><key>ThrottleInterval</key><integer>15</integer></dict></plist>`,
  };
  throw new Error('Background control works on Linux and macOS for now.');
}

export async function installBackground(entry: string, folder: string, os = platform()) {
  const { file, content } = backgroundService(entry, folder, stablePath(), process.execPath, os);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, { mode: 0o600 });
  if (os === 'linux') {
    await exec('systemctl', ['--user', 'daemon-reload']);
    await exec('systemctl', ['--user', 'enable', 'eniloop-serve.service']);
    // Restart, so turning it on in another folder moves it there.
    await exec('systemctl', ['--user', 'restart', 'eniloop-serve.service']);
  } else {
    const domain = `gui/${process.getuid!()}`;
    await exec('launchctl', ['bootout', domain, file]).catch(() => {});
    await exec('launchctl', ['bootstrap', domain, file]);
  }
}

export async function uninstallBackground(os = platform()) {
  if (os !== 'linux' && os !== 'darwin') return;
  const { file } = backgroundService('', '', '', '', os);
  try { await access(file); } catch { return; }
  if (os === 'linux') await exec('systemctl', ['--user', 'disable', '--now', 'eniloop-serve.service']).catch(() => {});
  else await exec('launchctl', ['bootout', `gui/${process.getuid!()}`, file]).catch(() => {});
  await rm(file, { force: true });
  if (os === 'linux') await exec('systemctl', ['--user', 'daemon-reload']).catch(() => {});
}
