import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Never read the developer's real sign-in or settings.
const emptyConfig = join(tmpdir(), `eniloop-cli-none-${process.pid}`);

function cli(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/cli/index.mjs', ...args], { env: { ...process.env, XDG_CONFIG_HOME: emptyConfig, SIE_BASE_URL: '', SIE_CODE_MODEL: '', SIE_API_KEY: '', ...env } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

test('CLI explains configuration errors and accepts help without SIE', async () => {
  assert.match((await cli(['--help'])).stdout, /eniloop ask/);
  const result = await cli(['ask', 'hello']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /SIE_BASE_URL/);
});

test('CLI sends a prompt to SIE and displays its reply', async t => {
  const server = createServer(async (request, response) => {
    assert.equal(request.url, '/v1/chat/completions');
    assert.equal(request.headers.authorization, 'Bearer test-key');
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    assert.equal(payload.model, 'test-model');
    assert.equal(payload.messages[0].content, 'hello SIE');
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Hello back' }, finish_reason: 'stop' }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  const result = await cli(['ask', 'hello', 'SIE'], { SIE_BASE_URL: `http://127.0.0.1:${port}`, SIE_CODE_MODEL: 'test-model', SIE_API_KEY: 'test-key' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'Hello back\n');
});


test('CLI settings can be saved, inspected and reset without SIE', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eniloop-cli-settings-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const env = { XDG_CONFIG_HOME: directory };
  assert.equal((await cli(['settings', 'set', 'mode', 'plan'], env)).code, 0);
  assert.equal((await cli(['settings', 'set', 'model', 'example'], env)).code, 0);
  assert.equal((await cli(['settings', 'set', 'remote-url', 'https://example.com'], env)).code, 0);
  assert.equal((await cli(['settings', 'set', 'remote-url', 'http://example.com'], env)).code, 1);
  assert.deepEqual(JSON.parse((await cli(['settings'], env)).stdout), { mode: 'plan', model: 'example', remoteUrl: 'https://example.com', autoCollapse: true });
  assert.equal((await cli(['settings', 'set', 'auto-collapse', 'off'], env)).code, 0);
  assert.equal(JSON.parse((await cli(['settings'], env)).stdout).autoCollapse, false);
  assert.equal((await cli(['settings', 'set', 'auto-collapse', 'on'], env)).code, 0);
  assert.equal(JSON.parse((await cli(['settings'], env)).stdout).autoCollapse, true);
  assert.equal((await cli(['settings', 'set', 'auto-collapse', 'invalid'], env)).code, 1);
  assert.equal((await cli(['settings', 'set', 'mode', 'invalid'], env)).code, 1);
  assert.equal((await cli(['settings', 'reset'], env)).code, 0);
  assert.deepEqual(JSON.parse((await cli(['settings'], env)).stdout), { autoCollapse: true });
});

test('development launcher gives a source-checkout login command on authentication failure', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'eniloop-cli-dev-'));
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(join(directory, 'eniloop'));
  await writeFile(join(directory, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  const server = createServer((_request, response) => {
    response.writeHead(401, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: 'Your sign-in is not valid for this app. Run eniloop login again.' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await writeFile(join(directory, 'eniloop', 'settings.json'), JSON.stringify({ remoteUrl: `http://127.0.0.1:${server.address().port}` }));
  t.after(async () => { server.close(); await rm(directory, { recursive: true, force: true }); });
  const result = await cli([], { XDG_CONFIG_HOME: directory, ENILOOP_CLI_WATCH: '1' });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Run npm run cli -- login again/);
});
