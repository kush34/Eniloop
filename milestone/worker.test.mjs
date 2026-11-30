import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { plan } from './worker.mjs';
test('plan treats issue text as data and counts files', () => {
  const output = plan({ title: 'Fix login' }, [{ type: 'blob', path: 'a' }, { type: 'tree', path: 'b' }]);
  assert.match(output, /Fix login/);
  assert.match(output, /1 listed files/);
  assert.match(output, /No code or checks were run/);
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
