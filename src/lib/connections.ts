import pg from 'pg';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Repository, Session } from './github.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
function key() {
  const value = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (!value || !/^[0-9a-f]{64}$/i.test(value)) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be 32 bytes encoded as hex.');
  return Buffer.from(value, 'hex');
}
export async function verifyConnectionSetup() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. See docs/SETUP.md.');
  key();
  try {
    const result = await pool.query("SELECT to_regclass('public.repository_connections') AS table_name, to_regclass('public.auth_sessions') AS sessions_table");
    if (!result.rows[0].table_name || !result.rows[0].sessions_table) throw new Error('missing table');
  } catch {
    throw new Error('Cannot access the repository connections or auth sessions table. Check PostgreSQL and apply the schema; see docs/SETUP.md.');
  }
}
export function encryptCredential(token: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}
export function decryptCredential(value: string) {
  const data = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}
export async function saveConnection(userId: string, login: string, repo: Repository, token: string, expires: number) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  await pool.query(`INSERT INTO repository_connections (github_user_id, github_login, repository_id, repository_name, installation_id, credential, credential_expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7 / 1000.0))
    ON CONFLICT (github_user_id) DO UPDATE SET github_login=$2, repository_id=$3, repository_name=$4, installation_id=$5, credential=$6, credential_expires_at=to_timestamp($7 / 1000.0), updated_at=now()`,
  [userId, login, repo.id, repo.name, repo.installation, encryptCredential(token), expires]);
}
export async function getConnection(userId: string): Promise<Repository | undefined> {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  const result = await pool.query('SELECT repository_id, repository_name, installation_id FROM repository_connections WHERE github_user_id=$1', [userId]);
  const row = result.rows[0];
  return row ? { id: Number(row.repository_id), name: row.repository_name, installation: Number(row.installation_id) } : undefined;
}

/** Select an accessible repository when a workspace has no usable selection yet. */
export async function ensureConnection(session: Session, repos: Repository[]): Promise<Repository | undefined> {
  if (!session.userId || !session.user || !session.token) return undefined;
  const saved = await getConnection(session.userId);
  const current = saved && repos.find(repo => repo.id === saved.id && repo.installation === saved.installation);
  if (current && current.name === saved?.name) return current;
  const next = current ?? repos[0];
  if (!next) return undefined;
  // Do not overwrite a repository selected by another request while GitHub was loading.
  await pool.query(`INSERT INTO repository_connections (github_user_id, github_login, repository_id, repository_name, installation_id, credential, credential_expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7 / 1000.0))
    ON CONFLICT (github_user_id) DO UPDATE SET github_login=$2, repository_id=$3, repository_name=$4, installation_id=$5, credential=$6, credential_expires_at=to_timestamp($7 / 1000.0), updated_at=now()
    WHERE repository_connections.repository_id=$8 AND repository_connections.installation_id=$9 AND repository_connections.repository_name=$10`,
  [session.userId, session.user, next.id, next.name, next.installation, encryptCredential(session.token), session.expires, saved?.id ?? null, saved?.installation ?? null, saved?.name ?? null]);
  const selected = await getConnection(session.userId);
  return repos.find(repo => repo.id === selected?.id && repo.installation === selected?.installation && repo.name === selected?.name);
}
