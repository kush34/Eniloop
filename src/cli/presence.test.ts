import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { backgroundService, machineId, reportPresence, stablePath } from './presence.ts';

test('presence uses a stable installation identity and the signed-in account', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-presence-'));
  const previousConfig = process.env.XDG_CONFIG_HOME, previousFetch = globalThis.fetch;
  process.env.XDG_CONFIG_HOME = dir;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  await writeFile(join(dir, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: 'https://example.com' }));
  t.after(async () => { globalThis.fetch = previousFetch; if (previousConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previousConfig; await rm(dir, { recursive: true, force: true }); });
  const id = await machineId();
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.equal(await machineId(), id);
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://api.github.com/user') return Response.json({ login: 'user', id: 1 });
    assert.equal(String(url), 'https://example.com/api/remote');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.action, 'heartbeat');
    assert.equal(body.id, id);
    assert.equal(typeof body.name, 'string');
    return Response.json({ ok: true });
  };
  await reportPresence();
});

test('the background service runs in the chosen folder with a usable PATH', () => {
  const { content } = backgroundService('/opt/eniloop/index.js', '/home/me/my app 100%', '/opt/node/bin:/usr/bin', '/opt/node/bin/node', 'linux');
  assert.match(content, /^WorkingDirectory=\/home\/me\/my app 100%%$/m);
  assert.match(content, /^Environment="PATH=\/opt\/node\/bin:\/usr\/bin"$/m);
  assert.match(content, /^ExecStart="\/opt\/node\/bin\/node" "\/opt\/eniloop\/index\.js" serve$/m);
  // A custom app address and a crash-report opt-out are kept; other shell variables are not.
  const custom = backgroundService('/cli', '/a', '/usr/bin', '/node', 'linux', { ENILOOP_URL: 'https://app.test', ENILOOP_TELEMETRY: '0', SECRET: 'x' }).content;
  assert.match(custom, /^Environment="ENILOOP_URL=https:\/\/app\.test"\nEnvironment="ENILOOP_TELEMETRY=0"$/m);
  assert.doesNotMatch(custom, /SECRET/);
  // A clean exit is deliberate, such as a refused sign-in, and must not be restarted.
  assert.match(content, /^Restart=on-failure$/m);
  assert.throws(() => backgroundService('/cli', '/a\n[Service]', '/usr/bin', '/node', 'linux'), /unsupported characters/);
  assert.throws(() => backgroundService('/cli', '/a', '/usr/bin', '/node', 'win32'), /Linux and macOS/);
  assert.equal(stablePath(`${tmpdir()}:/no/such/folder:${tmpdir()}`).includes('/no/such'), false);
});
