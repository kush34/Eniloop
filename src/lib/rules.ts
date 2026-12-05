import pg from 'pg';
import { getConnection } from './connections.ts';
import { repositories, type Repository } from './github.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

type Approval = {
  version: number;
  source_run_id: string | null;
  replay_summary: string | null;
  approved_by: string;
  approved_at: string;
};

export type ApprovedRule = Approval & {
  id: string;
  rule_key: string;
  title: string;
  instructions: string;
  trigger: string;
  enabled: boolean;
  activation_revision: number;
  earlier_approvals: Approval[];
};

export async function getRulesRepository(userId: string, token: string) {
  const saved = await getConnection(userId);
  if (!saved) return undefined;
  const available = await repositories(token);
  return available.find(repo => repo.id === saved.id && repo.installation === saved.installation && repo.name === saved.name);
}

export async function getApprovedRules(repositoryId: number): Promise<ApprovedRule[]> {
  const { rows } = await pool.query<Omit<ApprovedRule, 'approved_at'> & { approved_at: Date }>(`
    SELECT id, rule_key, version, title, instructions, trigger, source_run_id::text, replay_summary,
      approved_by, approved_at, enabled, activation_revision,
      COALESCE((SELECT json_agg(json_build_object('version', previous.version, 'source_run_id', previous.source_run_id::text,
        'replay_summary', previous.replay_summary, 'approved_by', previous.approved_by, 'approved_at', previous.approved_at)
        ORDER BY previous.version DESC) FROM approved_rules previous
        WHERE previous.repository_id=$1 AND previous.rule_key=current_rules.rule_key AND previous.version<current_rules.version), '[]'::json) AS earlier_approvals
    FROM (
      SELECT DISTINCT ON (rule_key) * FROM approved_rules WHERE repository_id=$1 ORDER BY rule_key, version DESC
    ) current_rules ORDER BY approved_at DESC, id`, [repositoryId]);
  return rows.map(rule => ({ ...rule, approved_at: rule.approved_at.toISOString() }));
}

export async function addManualRule(userId: string, repo: Repository, rule: {
  id: string; title: string; trigger: string; instructions: string;
}): Promise<ApprovedRule | undefined> {
  type SavedRule = Omit<ApprovedRule, 'approved_at' | 'earlier_approvals'> & { approved_at: Date };
  const params = [userId, repo.id, repo.installation, repo.name, rule.id, rule.title, rule.trigger, rule.instructions];
  const connection = `WITH connection AS (
    SELECT repository_id FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2
      AND installation_id=$3 AND repository_name=$4 AND credential_expires_at > now() FOR SHARE
  )`;
  const fields = `id, rule_key, version, title, instructions, trigger, source_run_id::text, replay_summary,
    approved_by, approved_at, enabled, activation_revision`;
  const inserted = await pool.query<SavedRule>(`${connection}
    INSERT INTO approved_rules (id, repository_id, rule_key, version, title, trigger, instructions, approved_by, approved_at)
    SELECT $5::uuid, repository_id, 'manual-' || $5::uuid::text, 1, $6, $7, $8, $1, now() FROM connection
    ON CONFLICT DO NOTHING RETURNING ${fields}`, params);

  // A separate statement can see the row committed by a concurrent insert.
  const saved = inserted.rows[0] ?? (await pool.query<SavedRule>(`${connection}
    SELECT ${fields} FROM approved_rules WHERE repository_id=(SELECT repository_id FROM connection)
      AND id=$5::uuid AND rule_key='manual-' || $5::uuid::text AND version=1
      AND approved_by=$1 AND source_run_id IS NULL AND title=$6 AND trigger=$7 AND instructions=$8`, params)).rows[0];
  if (saved) return { ...saved, approved_at: saved.approved_at.toISOString(), earlier_approvals: [] };
}

export async function setRuleEnabled(userId: string, repo: Repository, id: string, enabled: boolean, revision: number) {
  // The selection lock and audit entry are part of the same statement as the update.
  const { rows } = await pool.query<Pick<ApprovedRule, 'enabled' | 'activation_revision'>>(`
    WITH connection AS (
      SELECT repository_id FROM repository_connections WHERE github_user_id=$1 AND repository_id=$2
        AND installation_id=$3 AND repository_name=$4 AND credential_expires_at > now() FOR SHARE
    ), changed AS (
      UPDATE approved_rules AS rule SET enabled=$6, activation_revision=rule.activation_revision+1
      FROM connection WHERE rule.id=$5 AND rule.repository_id=connection.repository_id
        AND rule.activation_revision=$7 AND rule.enabled<>$6
        AND NOT EXISTS (SELECT 1 FROM approved_rules newer WHERE newer.repository_id=rule.repository_id
          AND newer.rule_key=rule.rule_key AND newer.version>rule.version)
      RETURNING rule.id, rule.enabled, rule.activation_revision
    ), logged AS (
      INSERT INTO rule_activation_events (rule_id, revision, actor, enabled)
      SELECT id, activation_revision, $1, enabled FROM changed
    ) SELECT enabled, activation_revision FROM changed`, [userId, repo.id, repo.installation, repo.name, id, enabled, revision]);
  return rows[0];
}
