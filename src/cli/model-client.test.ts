import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

test('a signed-in CLI uses the web app, not a project .env', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-app-'));
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/api/telemetry') { res.statusCode = 204; res.end(); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') { res.end(JSON.stringify({ default: 'app-model', models: [] })); return; }
    const { model, messages } = JSON.parse(body) as { model: string; messages: { content: string }[] };
    if (messages[0].content === 'refused') { res.statusCode = 403; res.end(JSON.stringify({ error: 'Connect a repository first.' })); return; }
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: `Ready from ${model}` } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
  const app = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'secret-token', login: 'someone', id: 1 }));
  await writeFile(join(dir, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: app }));
  await writeFile(join(dir, '.env'), 'SIE_BASE_URL=http://127.0.0.1:1\nSIE_CODE_MODEL=project-model\nENILOOP_URL=http://127.0.0.1:1\n');
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir };
  for (const key of ['SIE_BASE_URL', 'SIE_CODE_MODEL', 'SIE_API_KEY', 'ENILOOP_URL', 'ENILOOP_SHELL_ENV']) delete env[key];
  const run = (...args: string[]) => promisify(execFile)(process.execPath, [resolve('src/cli/index.mjs'), ...args], { cwd: dir, env });
  assert.equal((await run('ask', 'hello')).stdout, 'Ready from app-model\n');
  assert.deepEqual(seen, ['GET /api/cli/model Bearer secret-token', 'POST /api/cli/model Bearer secret-token']);
  await assert.rejects(run('ask', 'refused'), /Connect a repository first\./);
});

test('default app login uses the bundled client ID without contacting the app', async () => {
  const { appClientId, DEFAULT_APP_URL, DEFAULT_GITHUB_CLIENT_ID } = await import('./model-client.ts');
  const original = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('The default app must not be contacted for its client ID'); };
  try {
    assert.equal(await appClientId(DEFAULT_APP_URL), DEFAULT_GITHUB_CLIENT_ID);
    assert.equal(DEFAULT_GITHUB_CLIENT_ID, 'Iv23li03aXaGmZgDtuby');
  } finally { globalThis.fetch = original; }
});

test('custom app login discovers that deployment’s client ID', async () => {
  const { appClientId } = await import('./model-client.ts');
  const original = globalThis.fetch;
  globalThis.fetch = async input => {
    assert.equal(String(input), 'https://example.com/api/cli');
    return Response.json({ clientId: 'custom-client' });
  };
  try { assert.equal(await appClientId('https://example.com'), 'custom-client'); }
  finally { globalThis.fetch = original; }
});
