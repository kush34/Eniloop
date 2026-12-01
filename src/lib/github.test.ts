import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';
import { equal, getSession, putSession, deleteSession, reviewFeedback } from './github.ts';

test('encrypted sessions survive reads, expire, and can be revoked', async (t) => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'ab'.repeat(32);
  const rows = new Map<string, { data: string; expires: number }>();
  t.mock.method(pg.Pool.prototype, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('expires_at <= now()')) return { rows: [] };
    const id = params[0] as string;
    if (sql.startsWith('INSERT')) rows.set(id, { data: params[1] as string, expires: params[2] as number });
    if (sql.startsWith('DELETE')) rows.delete(id);
    const row = rows.get(id);
    return { rows: sql.startsWith('SELECT') && row && row.expires > Date.now() ? [row] : [] };
  }) as typeof pg.Pool.prototype.query);
  assert.ok(equal('abc', 'abc')); assert.ok(!equal('abc', 'abd')); assert.ok(!equal(null, 'a'));
  await putSession('test', { token: 'secret', expires: Date.now() + 10000 });
  assert.equal((await getSession('test'))?.token, 'secret');
  assert.ok(!JSON.stringify([...rows]).includes('secret'));
  await deleteSession('test'); assert.equal(await getSession('test'), null);
  await putSession('test', { expires: Date.now() - 1 }); assert.equal(await getSession('test'), null);
});

test('review feedback resolves GitHub links to bounded text from the connected pull request', async t => {
  const repo = { id: 7, name: 'example/project', installation: 3 };
  const url = 'https://github.com/example/project/pull/12';
  const api = '/repos/example/project';
  const call = t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const request = new URL(input);
    assert.equal(request.origin, 'https://api.github.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token');
    const inline = { body: 'Add a test for an empty input.', path: 'src/example.ts', line: 7 };
    switch (request.pathname) {
      case `${api}/pulls/12/reviews/15`: return Response.json({ body: 'Cover empty inputs.' });
      case `${api}/pulls/12/reviews/15/comments`: return Response.json([inline]);
      case `${api}/pulls/comments/16`: return Response.json({ ...inline, pull_request_url: `https://api.github.com${api}/pulls/12` });
      case `${api}/issues/comments/17`: return Response.json({ body: 'a'.repeat(900), issue_url: `https://api.github.com${api}/issues/12` });
      case `${api}/issues/comments/18`: return Response.json({ body: 'Different pull request', issue_url: `https://api.github.com${api}/issues/13` });
      case `${api}/pulls/12/reviews`: return Response.json([{ body: 'Review summary.' }]);
      case `${api}/pulls/12/comments`: return Response.json([inline]);
      case `${api}/issues/12/comments`: return Response.json([{ body: 'Use a fixture.' }]);
      default: assert.fail(`Unexpected GitHub path ${request.pathname}`);
    }
  });
  assert.equal(await reviewFeedback(repo, 'Please add a regression test.', 'test-token'), undefined);
  await assert.rejects(reviewFeedback(repo, 'https://github.com/elsewhere/project/pull/12', 'test-token'), /connected repository/);
  assert.equal(call.mock.callCount(), 0);
  assert.deepEqual(await reviewFeedback(repo, `Address [this review](${url}#pullrequestreview-15).`, 'test-token'), {
    url: `${url}#pullrequestreview-15`,
    excerpts: [{ body: 'Cover empty inputs.' }, { body: 'Add a test for an empty input.', path: 'src/example.ts', line: 7 }]
  });
  assert.equal((await reviewFeedback(repo, `${url}/files#discussion_r16`, 'test-token'))?.excerpts[0].path, 'src/example.ts');
  assert.equal((await reviewFeedback(repo, `${url}#issuecomment-17`, 'test-token'))?.excerpts[0].body.length, 800);
  await assert.rejects(reviewFeedback(repo, `${url}#issuecomment-18`, 'test-token'), /different pull request/);
  assert.equal((await reviewFeedback(repo, url, 'test-token'))?.excerpts.length, 3);
});
