import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { login, logout, status } from './auth.ts';

const origin = 'https://example.com';
const deviceId = crypto.randomUUID();

test('device login stores a private credential, verifies the account, and removes it on logout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-auth-'));
  const oldConfig = process.env.XDG_CONFIG_HOME, originalFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir;
  let revoked = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/login/device/code')) return Response.json({ device_code: 'device-secret', user_code: 'TEST-CODE', verification_uri: 'https://github.com/login/device', expires_in: 30, interval: 0 });
    if (url === `${origin}/api/cli`) {
      if (init?.method === 'POST') {
        assert.equal(JSON.parse(String(init.body)).deviceId, deviceId);
        return Response.json({ access_token: 'secret-token', cliSession: 'a'.repeat(64) });
      }
      assert.equal(new Headers(init?.headers).get('x-eniloop-cli-session'), 'a'.repeat(64));
      return Response.json({}, { status: revoked ? 401 : 200 });
    }
    if (url === 'https://api.github.com/user') return Response.json({ id: 123, login: 'test-user' });
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    let code: { verificationUri: string; userCode: string; expiresAt: number } | undefined;
    await login('client-id', origin, deviceId, info => { code = info; });
    assert.equal(code?.userCode, 'TEST-CODE');
    assert.equal(code?.verificationUri, 'https://github.com/login/device');
    const path = join(dir, 'eniloop', 'auth.json');
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).id, 123);
    await status(origin);
    revoked = true;
    await assert.rejects(status(origin), /Run eniloop login again/);
    await logout();
    await assert.rejects(readFile(path), { code: 'ENOENT' });
  } finally {
    globalThis.fetch = originalFetch;
    if (oldConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = oldConfig;
    await rm(dir, { recursive: true, force: true });
  }
});


test('explains when GitHub App device flow is disabled', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: 'device_flow_disabled' }, { status: 400 });
  try {
    await assert.rejects(login('client-id', origin, deviceId), /enable Device Flow under General/);
  } finally { globalThis.fetch = originalFetch; }
});
