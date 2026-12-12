import { createHmac } from 'node:crypto';
import pg from 'pg';
import { github } from './github.ts';

export function emailHash(email: string, secret: string): string {
  if (!/^[0-9a-f]{64}$/i.test(secret)) throw new Error('CREDENTIAL_ENCRYPTION_KEY is required.');
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(email.trim().toLowerCase()).digest('hex');
}

export async function verifiedEmails(token: string): Promise<string[]> {
  const emails: unknown = await github('/user/emails?per_page=100', token);
  if (!Array.isArray(emails) || emails.length >= 100) throw new Error('Unable to enumerate verified email addresses.');
  return emails.filter(item => item && item.verified === true && typeof item.email === 'string').map(item => item.email.trim().toLowerCase());
}

export async function indexVerifiedEmails(pool: pg.Pool, userId: string, token: string, secret: string): Promise<void> {
  const emails = await verifiedEmails(token);
  const hashes = [...new Set(emails.map(email => emailHash(email, secret)))];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM whatsapp_verified_emails WHERE github_user_id=$1', [userId]);
    for (const hash of hashes) await client.query('INSERT INTO whatsapp_verified_emails (email_hash, github_user_id) VALUES ($1,$2) ON CONFLICT (email_hash) DO UPDATE SET github_user_id=$2', [hash, userId]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
