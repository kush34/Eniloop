import pg from 'pg';
import { decryptCredential, encryptCredential } from './connections.ts';
import type { PostHogConfig } from '../worker/posthog/issues.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export async function getPostHogConnection(userId: string): Promise<PostHogConfig | undefined> {
  const result = await pool.query<{ host: string; project_id: string; credential: string }>('SELECT host, project_id, credential FROM posthog_connections WHERE github_user_id=$1', [userId]);
  const row = result.rows[0];
  return row ? { host: row.host, projectId: row.project_id, apiKey: decryptCredential(row.credential) } : undefined;
}
export async function savePostHogConnection(userId: string, connection: PostHogConfig) {
  await pool.query(`INSERT INTO posthog_connections (github_user_id,host,project_id,credential) VALUES ($1,$2,$3,$4)
    ON CONFLICT (github_user_id) DO UPDATE SET host=$2, project_id=$3, credential=$4, updated_at=now()`,
  [userId, connection.host, connection.projectId, encryptCredential(connection.apiKey)]);
}
export async function deletePostHogConnection(userId: string) {
  await pool.query('DELETE FROM posthog_connections WHERE github_user_id=$1', [userId]);
}
