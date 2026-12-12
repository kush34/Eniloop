import test from 'node:test';
import assert from 'node:assert/strict';
import { newVerificationCode, verificationDigest, verifyCode } from './whatsapp-verification.ts';

test('verification codes are bound to a phone number and account', () => {
  const secret = 'a'.repeat(32), phone = '15551234567', user = '123', code = newVerificationCode();
  const digest = verificationDigest(secret, phone, user, code);
  assert.match(code, /^\d{8}$/);
  assert.equal(verifyCode(secret, phone, user, code, digest), true);
  assert.equal(verifyCode(secret, '15551234568', user, code, digest), false);
  assert.equal(verifyCode(secret, phone, '124', code, digest), false);
  assert.equal(verifyCode(secret, phone, user, 'not-a-code', digest), false);
});
