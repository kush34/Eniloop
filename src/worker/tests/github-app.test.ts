import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { installationToken } from '../github/github-app.ts';
import { dig } from '../runtime/shared.ts';

test('generates a signed app token for the specified installation', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const oldId = process.env.GITHUB_APP_ID, oldKey = process.env.GITHUB_APP_PRIVATE_KEY;
  process.env.GITHUB_APP_ID = '123';
  process.env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replaceAll('\n', '\\n');
  try {
    const token = await installationToken(42, async (url, options) => {
      assert.equal(url, 'https://api.github.com/app/installations/42/access_tokens');
      const authorization = options?.headers?.Authorization;
      assert.ok(authorization);
      const jwt = authorization.slice(7);
      const [header, payload, signature] = jwt.split('.');
      assert.equal(dig(JSON.parse(Buffer.from(payload, 'base64url').toString()), 'iss'), '123');
      assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')), true);
      return { ok: true, status: 201, json: async () => ({ token: 'installation-token' }) };
    });
    assert.equal(token, 'installation-token');
  } finally {
    if (oldId === undefined) delete process.env.GITHUB_APP_ID; else process.env.GITHUB_APP_ID = oldId;
    if (oldKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY; else process.env.GITHUB_APP_PRIVATE_KEY = oldKey;
  }
});
