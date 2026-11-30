import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { plan, rankFiles } from './worker.mjs';
test('SIE ranks eligible paths before inspection', async () => {
  const snapshot = { title: 'Fix login' };
  const tree = [
    { type: 'blob', path: 'src/login.ts', sha: 'a', size: 100 },
    { type: 'blob', path: 'docs/auth.md', sha: 'b', size: 100 },
    { type: 'blob', path: 'large.ts', sha: 'c', size: 50001 }
  ];
  const client = { score: async (_model, query, items) => {
    assert.match(query.text, /Fix login/);
    assert.equal(items.length, 2);
    return { scores: [{ itemId: '1', rank: 0, score: 2 }, { itemId: '0', rank: 1, score: 1 }] };
  } };
  const files = await rankFiles(snapshot, tree, client);
  assert.deepEqual(files.map(file => file.path), ['docs/auth.md', 'src/login.ts']);
  assert.match(plan(snapshot, [{ path: files[0].path, content: 'login' }], ['login']), /matching lines 1/);
  await assert.rejects(rankFiles(snapshot, tree, { score: async () => ({ scores: [] }) }), /invalid ranking/);
});

test('worker checks identity and repository access before using credential', async () => {
  const { credential } = await import('./worker.mjs');
  const { createCipheriv, randomBytes } = await import('node:crypto');
  process.env.CREDENTIAL_ENCRYPTION_KEY = '02'.repeat(32);
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY, 'hex'), iv);
  const encrypted = Buffer.concat([iv, cipher.update('token'), cipher.final()]);
  const value = Buffer.concat([encrypted.subarray(0, 12), cipher.getAuthTag(), encrypted.subarray(12)]).toString('base64');
  const pool = { query: async () => ({ rows: [{ credential: value, installation_id: 4, repository_id: 9 }] }) };
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async url => ({ ok: true, json: async () => url.endsWith('/user') ? { id: 1 } : { repositories: [{ id: 9, full_name: 'a/b' }] } });
    assert.equal(await credential(pool, { requester: '1', repository: 'a/b' }), 'token');
    await assert.rejects(credential(pool, { requester: '2', repository: 'a/b' }), /authorization/);
    globalThis.fetch = async url => ({ ok: true, json: async () => url.endsWith('/user') ? { id: 1 } : { repositories: [] } });
    await assert.rejects(credential(pool, { requester: '1', repository: 'a/b' }), /revoked/);
  } finally { globalThis.fetch = original; }
});
