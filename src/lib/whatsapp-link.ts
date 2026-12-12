import pg from 'pg';
import { newVerificationCode, verificationDigest, verifyCode } from './whatsapp-verification.ts';

/** Caller must first verify that the destination email belongs to this GitHub account. */
export async function issueWhatsAppChallenge(pool: pg.Pool, secret: string, phone: string, userId: string): Promise<string | null> {
  const code = newVerificationCode(), digest = verificationDigest(secret, phone, userId, code);
  const result = await pool.query(`INSERT INTO whatsapp_verification_challenges (phone, github_user_id, code_digest, expires_at)
    VALUES ($1,$2,$3,now() + interval '10 minutes')
    ON CONFLICT (phone) DO UPDATE SET github_user_id=$2, code_digest=$3, expires_at=now() + interval '10 minutes', last_sent_at=now(), attempts=0
    WHERE whatsapp_verification_challenges.last_sent_at <= now() - interval '5 minutes'
    RETURNING phone`, [phone, userId, digest]);
  return result.rowCount ? code : null;
}

/** A successful code is single-use; incorrect attempts are limited while holding the row lock. */
export async function consumeWhatsAppChallenge(pool: pg.Pool, secret: string, phone: string, code: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{ github_user_id: string; code_digest: string; attempts: number; active: boolean }>(`SELECT github_user_id, code_digest, attempts, expires_at > now() AS active
      FROM whatsapp_verification_challenges WHERE phone=$1 FOR UPDATE`, [phone]);
    const challenge = result.rows[0];
    if (!challenge || !challenge.active || challenge.attempts >= 5) { await client.query('COMMIT'); return false; }
    if (!verifyCode(secret, phone, challenge.github_user_id, code, challenge.code_digest)) {
      await client.query('UPDATE whatsapp_verification_challenges SET attempts=attempts+1 WHERE phone=$1', [phone]);
      await client.query('COMMIT');
      return false;
    }
    // A phone already linked to a different account is never silently transferred.
    const existing = await client.query<{ github_user_id: string }>('SELECT github_user_id FROM whatsapp_links WHERE phone=$1 FOR UPDATE', [phone]);
    if (existing.rows[0] && existing.rows[0].github_user_id !== challenge.github_user_id) { await client.query('ROLLBACK'); return false; }
    await client.query(`INSERT INTO whatsapp_links (github_user_id, phone) VALUES ($1,$2)
      ON CONFLICT (github_user_id) DO UPDATE SET phone=$2, linked_at=now()`, [challenge.github_user_id, phone]);
    await client.query('DELETE FROM whatsapp_verification_challenges WHERE phone=$1', [phone]);
    await client.query('COMMIT');
    return true;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
