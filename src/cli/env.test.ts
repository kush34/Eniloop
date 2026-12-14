import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

test('CLI loads local environment configuration', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-env-'));
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).model, 'local-model');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Ready' }, finish_reason: 'stop' }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
  const { port } = server.address() as AddressInfo;
  await writeFile(join(dir, '.env.local'), `SIE_BASE_URL=http://127.0.0.1:${port}\nSIE_CODE_MODEL=local-model\n`);
  // An isolated config directory keeps this signed out.
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir };
  delete env.SIE_BASE_URL; delete env.SIE_CODE_MODEL; delete env.SIE_API_KEY;
  const result = await promisify(execFile)(process.execPath, [resolve('src/cli/index.mjs'), 'ask', 'hello'], { cwd: dir, env });
  assert.equal(result.stdout, 'Ready\n');
});
