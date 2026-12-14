import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';

function cli(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/cli/index.mjs', ...args], { env: { ...process.env, SIE_BASE_URL: '', SIE_CODE_MODEL: '', SIE_API_KEY: '', ...env } });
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
