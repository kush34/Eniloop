import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWhatsAppVerificationEmail, smtpConfig } from './whatsapp-email.ts';

test('uses authenticated TLS and sends the code to the requested address', async () => {
  const env = { SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '587', SMTP_USER: 'sender@gmail.com', SMTP_PASSWORD: 'app-password' };
  let message: { from: string; to: string; subject: string; text: string } | undefined;
  await sendWhatsAppVerificationEmail('user@example.com', '12345678', env, config => {
    assert.equal(config.requireTLS, true);
    assert.equal(config.secure, false);
    return { sendMail: async mail => { message = mail; } };
  });
  assert.equal(message?.from, 'sender@gmail.com');
  assert.equal(message?.to, 'user@example.com');
  assert.match(message?.text ?? '', /12345678/);
  assert.equal(smtpConfig({ ...env, SMTP_PORT: '465' }).secure, true);
});

test('rejects missing credentials and malformed addresses', async () => {
  assert.throws(() => smtpConfig({}), /incomplete/);
  await assert.rejects(sendWhatsAppVerificationEmail('a@example.com\nBcc: x@example.com', '12345678', {}), /Invalid/);
});
