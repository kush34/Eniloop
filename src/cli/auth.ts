import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

const credentialsPath = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'eniloop', 'auth.json');
type Credentials = { clientId: string; accessToken: string; cliSession?: string; refreshToken?: string; expiresAt?: number; login: string; id: number };
export const cliHeaders = ({ accessToken, cliSession }: Pick<Credentials, 'accessToken' | 'cliSession'>) => ({
  Authorization: `Bearer ${accessToken}`, ...(cliSession ? { 'X-Eniloop-Cli-Session': cliSession } : {}),
});

/** True when the sign-in itself was turned down, so trying again cannot help. */
export const signInRefused = (error: unknown) => (error as { status?: number } | undefined)?.status === 401;
async function post(path: string, body: Record<string, string>) {
  const response = await fetch(`https://github.com/${path}`, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    if (data.error === 'device_flow_disabled') throw new Error('GitHub Device Flow is disabled. In GitHub App settings, enable Device Flow under General, then save and retry.');
    const reason = typeof data.error === 'string' && /^[a-z_]+$/.test(data.error) ? `: ${data.error}` : '';
    throw new Error(`GitHub authorization failed (HTTP ${response.status}${reason}).`);
  }
  return data;
}
async function user(token: string) {
  const response = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'eniloop-cli' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Object.assign(new Error('GitHub authorization expired or was revoked. Run eniloop login again.'), { status: response.status });
  const data = await response.json() as { login?: unknown; id?: unknown };
  if (typeof data.login !== 'string' || typeof data.id !== 'number') throw new Error('GitHub returned an invalid user.');
  return { login: data.login, id: data.id };
}
async function save(credentials: Credentials) {
  const path = credentialsPath();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomBytes(8).toString('hex')}`;
  try {
    await writeFile(temporary, JSON.stringify(credentials), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}
export async function login(clientId: string | undefined, origin: string, deviceId: string, onDeviceCode?: (code: { verificationUri: string; userCode: string; expiresAt: number }) => void) {
  if (!clientId?.trim()) throw new Error('Run eniloop login <app-url> with the address of your Eniloop web app.');
  clientId = clientId.trim();
  const device = await post('login/device/code', { client_id: clientId });
  if (typeof device.device_code !== 'string' || typeof device.user_code !== 'string' || typeof device.verification_uri !== 'string' || typeof device.expires_in !== 'number' || typeof device.interval !== 'number') throw new Error('Unable to start GitHub device authorization. Enable device flow in the GitHub App settings.');
  if (device.verification_uri !== 'https://github.com/login/device') throw new Error('GitHub returned an unexpected verification URL.');
  const expiresAt = Date.now() + device.expires_in * 1000;
  onDeviceCode?.({ verificationUri: device.verification_uri, userCode: device.user_code, expiresAt });
  process.stderr.write(`Open ${device.verification_uri} and enter code ${device.user_code}\n`);
  const deadline = expiresAt;
  let interval = Math.max(1, device.interval) * 1000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, interval));
    if (Date.now() >= deadline) break;
    const response = await fetch(`${origin}/api/cli`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000), redirect: 'error',
      body: JSON.stringify({ deviceCode: device.device_code, deviceId, name: hostname() }),
    });
    const result = await response.json() as Record<string, unknown>;
    if (result.error === 'authorization_pending') continue;
    if (result.error === 'slow_down') { interval += 5000; continue; }
    if (!response.ok || typeof result.access_token !== 'string' || typeof result.cliSession !== 'string') throw new Error(`CLI sign-in failed: ${typeof result.error === 'string' ? result.error : 'invalid response'}.`);
    const profile = await user(result.access_token);
    await save({ clientId, accessToken: result.access_token, cliSession: result.cliSession, refreshToken: typeof result.refresh_token === 'string' ? result.refresh_token : undefined, expiresAt: typeof result.expires_in === 'number' ? Date.now() + result.expires_in * 1000 : undefined, ...profile });
    process.stdout.write(`Signed in as ${profile.login}.\n`);
    return;
  }
  throw new Error('GitHub authorization expired. Run eniloop login again.');
}
export const signedIn = () => existsSync(credentialsPath());

async function refreshed() {
  let credentials: Credentials;
  try { credentials = JSON.parse(await readFile(credentialsPath(), 'utf8')) as Credentials; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Not signed in. Run eniloop login.', { cause: error }); throw error; }
  if (credentials.expiresAt && credentials.expiresAt <= Date.now() + 60000 && credentials.refreshToken) {
    const result = await post('login/oauth/access_token', { client_id: credentials.clientId, grant_type: 'refresh_token', refresh_token: credentials.refreshToken });
    if (typeof result.access_token !== 'string' || typeof result.refresh_token !== 'string' || typeof result.expires_in !== 'number') throw Object.assign(new Error('GitHub authorization expired. Run eniloop login again.'), { status: 401 });
    credentials = { ...credentials, accessToken: result.access_token, refreshToken: result.refresh_token, expiresAt: Date.now() + result.expires_in * 1000 };
    await save(credentials);
  }
  return credentials;
}
let pending: ReturnType<typeof refreshed> | undefined;
/** Stored credentials with a usable token. Calls share one refresh, because GitHub replaces the refresh token each time. */
export function currentCredentials() {
  return pending ??= refreshed().finally(() => { pending = undefined; });
}
export async function credentialsForRemote() {
  const credentials = await currentCredentials();
  const profile = await user(credentials.accessToken);
  if (profile.id !== credentials.id) throw new Error('GitHub account changed. Run eniloop login again.');
  return credentials;
}
export async function status(origin: string) {
  const credentials = await credentialsForRemote();
  const response = await fetch(`${origin}/api/cli`, { headers: cliHeaders(credentials), signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (response.status === 401) throw new Error('CLI sign-in is no longer valid. Run eniloop login again.');
  if (!response.ok) throw new Error('Could not verify CLI sign-in.');
  process.stdout.write(`Signed in as ${credentials.login}.\n`);
}
export async function logout() {
  await rm(credentialsPath(), { force: true });
  process.stdout.write('Signed out.\n');
}
