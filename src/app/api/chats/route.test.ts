import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { NextRequest } from 'next/server';

const origin = 'http://localhost:3000';

test('personal chat works from Home through SIE and persists for its owner', async t => {
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = origin;
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.SIE_BASE_URL = 'https://sie.test';
  process.env.SIE_CODE_MODEL = 'text';
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  delete process.env.POSTHOG_PROJECT_TOKEN;
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const { putSession, deleteSession } = await import('../../../lib/github.ts');
  const { createChat } = await import('../../../lib/thread-chat.ts');
  const { POST: create } = await import('./route.ts');
  const { POST: send, PATCH: switchModel } = await import('./[id]/messages/route.ts');
  const { POST: askRun } = await import('../runs/[id]/chat/route.ts');
  const { GET: home } = await import('../home/route.ts');
  const owner = randomUUID(), other = randomUUID();
  for (const userId of [owner, other]) {
    await putSession(userId, { expires: Date.now() + 600000, token: 'token', user: userId, userId, csrf: 'csrf' });
  }

  let connected = false;
  const calls: { model: string; messages: { role: string; content: unknown }[] }[] = [];
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.pathname === '/user/installations') return Response.json({ installations: connected ? [{ id: 12 }] : [] });
    if (url.pathname === '/user/installations/12/repositories') return Response.json({ repositories: [{ id: 34, full_name: 'owner/project' }] });
    if (url.href === 'https://sie.test/v1/models') return Response.json({ models: [
      { name: 'conversation', outputs: ['tokens'], profiles: { fast: {} } },
      { name: 'text', outputs: ['tokens'], capabilities: { tools: true } },
    ] });
    if (url.href === 'https://sie.test/v1/chat/completions') {
      calls.push(JSON.parse(String(options?.body)));
      return new Response('data: {"choices":[{"delta":{"content":"Received."}}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  t.after(async () => {
    globalThis.fetch = fetchBefore;
    await pool.query('DELETE FROM thread_messages WHERE chat_id IN (SELECT id FROM chats WHERE requester=$1)', [owner]);
    await pool.query('DELETE FROM thread_messages WHERE run_id IN (SELECT id FROM runs WHERE requester=$1)', [owner]);
    await pool.query('DELETE FROM runs WHERE requester=$1', [owner]);
    await pool.query('DELETE FROM chats WHERE requester=$1', [owner]);
    await pool.query('DELETE FROM repository_connections WHERE github_user_id=$1', [owner]);
    await deleteSession(owner);
    await deleteSession(other);
    await pool.end();
  });

  function request(path: string, user: string, method = 'GET', body?: object, from = origin) {
    return new NextRequest(origin + path, {
      method,
      headers: { cookie: `eniloo=${user}`, origin: from, 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ csrf: 'csrf', ...body }),
    });
  }

  const firstHome = await (await home(request('/api/home', owner))).json();
  assert.equal(firstHome.status, 'ready');
  assert.equal(firstHome.workspace.repository, null);
  assert.deepEqual(firstHome.list.runs, []);
  const models = await (await home(request('/api/home?composer_models=1', owner))).json();
  assert.deepEqual(models.models, ['text']);
  assert.deepEqual(models.chatModels, ['conversation', 'conversation@fast', 'text']);

  const path = '/api/chats';
  const opening = { model: 'conversation@fast', prompt: 'Explain this concept.' };
  assert.equal((await create(request(path, '', 'POST', opening))).status, 403);
  assert.equal((await create(request(path, owner, 'POST', opening, 'https://other.test'))).status, 403);
  assert.equal((await create(request(path, owner, 'POST', { ...opening, csrf: 'bad' }))).status, 403);
  assert.equal((await create(request(path, owner, 'POST', { ...opening, repository: 34 }))).status, 403);
  assert.equal((await create(request(path, owner, 'POST', { ...opening, model: 'unavailable' }))).status, 400);
  assert.equal((await create(request(path, owner, 'POST', { ...opening, prompt: '' }))).status, 400);

  const created = await create(request(path, owner, 'POST', opening));
  assert.equal(created.status, 200);
  const { id } = await created.json();
  const selectedHome = `/api/home?chat=${id}`;
  const selected = await (await home(request(selectedHome, owner))).json();
  assert.equal(selected.detail.chat.model, 'conversation@fast');
  assert.equal(selected.detail.chat.prompt, opening.prompt);
  assert.deepEqual(selected.detail.messages, []);
  assert.equal((await (await home(request(selectedHome, other))).json()).detail, null);

  const messagePath = `${path}/${id}/messages`;
  const params = { params: Promise.resolve({ id }) };
  assert.equal((await send(request(messagePath, other, 'POST', { question: opening.prompt }), params)).status, 404);
  assert.equal((await switchModel(request(messagePath, other, 'PATCH', { model: 'text' }), params)).status, 404);
  assert.equal(await (await send(request(messagePath, owner, 'POST', { question: selected.detail.chat.prompt }), params)).text(), 'Received.');
  assert.equal(calls[0].model, 'conversation@fast');
  assert.deepEqual(calls[0].messages.at(-1), { role: 'user', content: opening.prompt });

  assert.equal((await switchModel(request(messagePath, owner, 'PATCH', { model: 'text' }), params)).status, 204);
  assert.equal(await (await send(request(messagePath, owner, 'POST', { question: 'Summarize' }), params)).text(), 'Received.');
  assert.equal(calls[1].model, 'text');
  assert.deepEqual(calls[1].messages.slice(1), [
    { role: 'user', content: opening.prompt },
    { role: 'assistant', content: 'Received.' },
    { role: 'user', content: 'Summarize' },
  ]);
  const persisted = await (await home(request(selectedHome, owner))).json();
  assert.deepEqual(persisted.detail.messages.map((message: { content: string }) => message.content), [
    opening.prompt, 'Received.', 'Summarize', 'Received.',
  ]);

  const scoped = await createChat(owner, { id: 34, name: 'owner/project' }, 'text', 'Repository chat');
  const scopedHome = `/api/home?chat=${scoped}`;
  assert.equal((await (await home(request(scopedHome, owner))).json()).detail, null);
  assert.equal((await send(request(`${path}/${scoped}/messages`, owner, 'POST', { question: opening.prompt }), { params: Promise.resolve({ id: scoped }) })).status, 404);
  const run = (await pool.query<{ id: string }>(`INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha)
    VALUES ($1,$2,'owner/project','{"_eniloo_repository_id":34}',$3) RETURNING id::text`, [randomUUID(), owner, 'a'.repeat(40)])).rows[0].id;
  const runPath = `/api/runs/${run}/chat`;
  const runParams = { params: Promise.resolve({ id: run }) };
  assert.equal((await askRun(request(runPath, owner, 'POST', { question: 'What happened?' }), runParams)).status, 403);
  connected = true;
  assert.equal((await (await home(request(scopedHome, owner))).json()).detail.chat.id, scoped);
  assert.equal((await (await home(request(selectedHome, owner))).json()).detail.chat.id, id);
  assert.equal(await (await askRun(request(runPath, owner, 'POST', { question: 'What happened?' }), runParams)).text(), 'Received.');
  assert.match(String(calls[2].messages[1].content), /Run context/);

  connected = false;
  assert.equal((await send(request(`${path}/${scoped}/messages`, owner, 'POST', { question: opening.prompt }), { params: Promise.resolve({ id: scoped }) })).status, 404);
});
