import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { modes, type Mode } from './modes.ts';

export type Settings = { mode?: Mode; model?: string; remoteUrl?: string; remoteEnabled?: boolean; autoCollapse?: boolean; workflowsEnabled?: boolean };
export function validRemoteUrl(value: string) {
  try { const url = new URL(value); return url.origin === value && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))); }
  catch { return false; }
}
const settingsPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'eniloop', 'settings.json');

export function loadSettings(): Settings {
  let data: unknown;
  try { data = JSON.parse(readFileSync(settingsPath(), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid CLI settings file.');
  const settings = data as Record<string, unknown>;
  if ((settings.mode !== undefined && !modes.includes(settings.mode as Mode)) || (settings.model !== undefined && (typeof settings.model !== 'string' || !settings.model.trim())) || (settings.remoteUrl !== undefined && (typeof settings.remoteUrl !== 'string' || !validRemoteUrl(settings.remoteUrl))) || (settings.remoteEnabled !== undefined && typeof settings.remoteEnabled !== 'boolean') || (settings.autoCollapse !== undefined && typeof settings.autoCollapse !== 'boolean') || (settings.workflowsEnabled !== undefined && typeof settings.workflowsEnabled !== 'boolean')) throw new Error('Invalid CLI settings file.');
  return { mode: settings.mode as Mode | undefined, model: settings.model as string | undefined, remoteUrl: settings.remoteUrl as string | undefined, remoteEnabled: settings.remoteEnabled as boolean | undefined, ...(settings.autoCollapse !== undefined ? { autoCollapse: settings.autoCollapse as boolean } : {}), ...(settings.workflowsEnabled !== undefined ? { workflowsEnabled: settings.workflowsEnabled as boolean } : {}) };
}

export function saveSettings(settings: Settings) {
  const path = settingsPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomBytes(8).toString('hex')}`;
  try {
    writeFileSync(temporary, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
}
