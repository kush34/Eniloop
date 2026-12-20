import pg from 'pg';
import type { Repository } from './github.ts';
import { decryptCredential, encryptCredential } from './connections.ts';
import { fetchPostHogEvidence } from '../worker/posthog/evidence.ts';
import { postHogInvestigationPrompt } from '../worker/posthog/evidence-text.ts';
import type { PostHogConfig, PostHogIssue } from '../worker/posthog/issues.ts';

export type PostHogBinding = Pick<PostHogConfig, 'host' | 'projectId'> & { repositoryId: number | null };

export function postHogScope(binding: PostHogBinding) {
  return `${binding.host}/project/${binding.projectId}/repository/${binding.repositoryId}`;
}

export function postHogRepository(binding: PostHogBinding, available: Repository[]) {
  return available.find(repo => repo.id === binding.repositoryId);
}

export async function snapshotPostHogIssue(connection: PostHogConfig, found: PostHogIssue, repository: string, directPrompt?: string) {
  const { host, projectId } = connection;
  const url = `${host}/project/${projectId}/error_tracking/${encodeURIComponent(found.id)}`;
  // Direct tasks carry the exact evidence the requester saw in the assessment.
  const evidence = directPrompt === undefined ? await fetchPostHogEvidence(connection, found.id) : undefined;
  return {
    number: null, title: found.name.slice(0, 240), body: directPrompt ?? postHogInvestigationPrompt({ ...found, url, evidence }, repository), html_url: url, state: 'open',
    _eniloo_posthog_issue: { id: found.id, name: found.name, description: found.description, url, host, projectId, ...(evidence && { evidence }), ...(found.firstSeen ? { firstSeen: found.firstSeen } : {}) }
  };
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export async function getPostHogConnection(userId: string): Promise<(PostHogConfig & PostHogBinding) | undefined> {
  const result = await pool.query<{ host: string; project_id: string; credential: string; repositoryId: string | null }>('SELECT host, project_id, credential, repository_id AS "repositoryId" FROM posthog_connections WHERE github_user_id=$1', [userId]);
  const row = result.rows[0];
  return row ? { host: row.host, projectId: row.project_id, apiKey: decryptCredential(row.credential), repositoryId: row.repositoryId === null ? null : Number(row.repositoryId) } : undefined;
}
export async function savePostHogConnection(userId: string, connection: PostHogConfig & { repositoryId: number }) {
  await pool.query(`INSERT INTO posthog_connections (github_user_id,host,project_id,credential,repository_id) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (github_user_id) DO UPDATE SET host=$2, project_id=$3, credential=$4, repository_id=$5, updated_at=now()`,
  [userId, connection.host, connection.projectId, encryptCredential(connection.apiKey), connection.repositoryId]);
}
export async function bindPostHogRepository(userId: string, host: unknown, projectId: unknown, repositoryId: number) {
  if (typeof host !== 'string' || typeof projectId !== 'string') return false;
  const result = await pool.query(`UPDATE posthog_connections SET repository_id=$4, updated_at=now()
    WHERE github_user_id=$1 AND host=$2 AND project_id=$3 AND repository_id IS NULL`, [userId, host, projectId, repositoryId]);
  return result.rowCount === 1;
}

export async function deletePostHogConnection(userId: string) {
  await pool.query('DELETE FROM posthog_connections WHERE github_user_id=$1', [userId]);
}
