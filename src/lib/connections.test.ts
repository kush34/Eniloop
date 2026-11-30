import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { encryptCredential, decryptCredential } from './connections.ts';
test('credentials are encrypted and authenticated', () => {
  process.env.CREDENTIAL_ENCRYPTION_KEY = '01'.repeat(32);
  const encrypted = encryptCredential('secret-token');
  assert.notEqual(encrypted, 'secret-token');
  assert.equal(decryptCredential(encrypted), 'secret-token');
  const bytes = Buffer.from(encrypted, 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptCredential(bytes.toString('base64')));
});
