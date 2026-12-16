import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createModelClient } from './model-client.ts';
import { streamCompletion } from './stream-completion.ts';

test('app model stream handles split SSE events and forwards partial text', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-stream-'));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = dir;
  await mkdir(join(dir, 'eniloop'));
  await writeFile(join(dir, 'eniloop', 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer token');
    let body = ''; for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).stream, true);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"index":0,"delta":{"content":"Hel');
    res.write('lo"},"finish_reason":null}]}\n\ndata: {"choices":[{"index":0,"delta":{"content":"!"},"finish_reason":"stop"}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.close(); if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous; await rm(dir, { recursive: true, force: true }); });
  const client = createModelClient({ kind: 'app', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  const updates: string[] = [];
  const result = await streamCompletion(client.streamChatCompletions!({ model: 'test', messages: [{ role: 'user', content: 'Hello' }] }), text => updates.push(text));
  assert.deepEqual(updates, ['Hello', 'Hello!']);
  assert.equal(result.choices[0].message.content, 'Hello!');
});
