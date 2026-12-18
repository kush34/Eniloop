import { createHash } from 'node:crypto';
import pg from 'pg';
import { bearerUser } from './github.ts';

export const cliSessionHeader = 'x-eniloop-cli-session';
export const cliDeviceId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const cliSessionHash = (token: string) => createHash('sha256').update(token).digest('hex');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function cliIdentity(request: Request) {
  const token = request.headers.get(cliSessionHeader);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const owner = await bearerUser(request.headers.get('authorization'));
  if (!owner) return null;
  const hash = cliSessionHash(token);
  const session = await pool.query<{ owner: string; device_id: string }>('SELECT owner, device_id FROM cli_sessions WHERE token_hash=$1 AND owner=$2', [hash, owner]);
  const identity = session.rows[0];
  return identity ? { ...identity, hash } : null;
}
