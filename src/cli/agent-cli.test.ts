import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

function cli(args: string[], env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/cli/index.mjs', ...args], { env: { ...process.env, ...env } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

test('agent command executes a model tool call in auto mode', async t => {
  let turn = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    if (request.method === 'GET') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ models: [] })); return; }
    const payload = JSON.parse(body);
    response.setHeader('Content-Type', 'application/json');
    if (turn++ === 0) {
      assert.ok(payload.tools.some((tool: { function: { name: string } }) => tool.function.name === 'shell'));
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: 'printf eniloop-test' }) } }] }, finish_reason: 'tool_calls' }] }));
    } else {
      assert.match(payload.messages.at(-1).content, /eniloop-test/);
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Command completed.' }, finish_reason: 'stop' }] }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const result = await cli(['agent', '--mode', 'auto', 'inspect'], { SIE_BASE_URL: `http://127.0.0.1:${port}`, SIE_CODE_MODEL: 'test-model' });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'Command completed.\n');
});
