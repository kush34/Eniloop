import test from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import pg from 'pg';
import { consumeWhatsAppChallenge, issueWhatsAppChallenge } from './whatsapp-link.ts';

test('challenges expire or lock out, are rate-limited, and link only once', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const suffix = String(randomInt(100000000, 999999999)), phone = `155${suffix}`, user = suffix, secret = 'a'.repeat(32);
  try {
    const code = await issueWhatsAppChallenge(pool, secret, phone, user);
    assert.ok(code);
    assert.equal(await issueWhatsAppChallenge(pool, secret, phone, user), null);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, phone, code === '00000000' ? '00000001' : '00000000'), false);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, phone, code), true);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, phone, code), false);
    assert.equal((await pool.query('SELECT phone FROM whatsapp_links WHERE github_user_id=$1', [user])).rows[0]?.phone, phone);
    const competingCode = await issueWhatsAppChallenge(pool, secret, phone, String(Number(user) + 1));
    assert.ok(competingCode);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, phone, competingCode), false);
    assert.equal((await pool.query('SELECT github_user_id FROM whatsapp_links WHERE phone=$1', [phone])).rows[0]?.github_user_id, user);

    const nextPhone = `156${suffix}`, nextCode = await issueWhatsAppChallenge(pool, secret, nextPhone, user);
    assert.ok(nextCode);
    const wrong = nextCode === '00000000' ? '00000001' : '00000000';
    for (let i = 0; i < 5; i++) assert.equal(await consumeWhatsAppChallenge(pool, secret, nextPhone, wrong), false);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, nextPhone, nextCode), false);
    await pool.query('DELETE FROM whatsapp_verification_challenges WHERE phone=$1', [nextPhone]);

    const expiredPhone = `157${suffix}`, expiredCode = await issueWhatsAppChallenge(pool, secret, expiredPhone, user);
    assert.ok(expiredCode);
    await pool.query("UPDATE whatsapp_verification_challenges SET expires_at=now() - interval '1 second' WHERE phone=$1", [expiredPhone]);
    assert.equal(await consumeWhatsAppChallenge(pool, secret, expiredPhone, expiredCode), false);
    await pool.query('DELETE FROM whatsapp_verification_challenges WHERE phone=$1', [expiredPhone]);
  } finally {
    await pool.query('DELETE FROM whatsapp_verification_challenges WHERE phone=$1', [phone]);
    await pool.query('DELETE FROM whatsapp_links WHERE github_user_id=$1', [user]);
    await pool.end();
  }
});
