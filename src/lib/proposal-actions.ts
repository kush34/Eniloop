import pg from 'pg';
import type { Repository } from './github';
import { approvalBlockReason, chooseReplayCommits, isReplayOutOfDate, loadCommitInputs, type ReplayResult } from '../worker/feedback/replay.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, allowExitOnIdle: true });

// Lock the run for all proposal decisions and replay requests. A completed run's diffs are immutable.
export async function proposalAction(userId: string, repo: Repository, runId: string, version: number, action: 'replay' | 'approve' | 'reject', reason: string) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const run = await db.query(`SELECT r.id FROM runs r JOIN repository_connections c ON c.github_user_id=$2 AND c.repository_id=$3 AND c.repository_name=$4 AND c.installation_id=$5 AND c.credential_expires_at > now()
      WHERE r.id=$1 AND r.repository=c.repository_name AND r.issue_snapshot->>'_eniloo_repository_id'=$3::text
      AND r.status IN ('completed','failed','stopped') FOR UPDATE OF r`, [runId, userId, repo.id, repo.name, repo.installation]);
    if (!run.rowCount) throw new Error('Run unavailable or still running.');
    const result = await db.query(`SELECT p.*, (SELECT max(version) FROM regression_proposals WHERE run_id=$1) AS latest,
      EXISTS (SELECT 1 FROM proposal_decisions WHERE run_id=$1 AND version=$2) AS decided,
      EXISTS (SELECT 1 FROM proposal_replay_requests WHERE run_id=$1 AND version=$2 AND completed_at IS NULL) AS pending
      FROM regression_proposals p WHERE p.run_id=$1 AND p.version=$2`, [runId, version]);
    const proposal = result.rows[0];
    if (!proposal || proposal.decided || proposal.version !== proposal.latest) throw new Error('This proposal is unavailable, already decided, or no longer current.');
    if (action === 'replay') {
      if (!proposal.test_path || !proposal.expected_failure) throw new Error('This proposal needs a test and an expected failure before replay.');
      if (proposal.pending) throw new Error('A replay is already queued.');
      await db.query('INSERT INTO proposal_replay_requests (run_id, version, requested_by) VALUES ($1,$2,$3)', [runId, version, userId]);
    } else if (action === 'reject') {
      if (!reason.trim() || reason.length > 1000) throw new Error('A rejection reason of at most 1000 characters is required.');
      await db.query("INSERT INTO proposal_decisions (run_id,version,decision,decided_by,reason) VALUES ($1,$2,'rejected',$3,$4)", [runId, version, userId, reason.trim()]);
    } else {
      if (!proposal.rule_title || !proposal.rule_instructions) throw new Error('This proposal has no rule change.');
      if (proposal.pending) throw new Error('Wait for the queued replay to finish.');
      const replay = (await db.query<{ version: number; result: ReplayResult; buggy_ref: string | null; fixed_ref: string | null }>('SELECT version,result,buggy_ref,fixed_ref FROM proposal_replays WHERE run_id=$1 AND version=$2 ORDER BY id DESC LIMIT 1', [runId, version])).rows[0];
      const inputs = await loadCommitInputs(db, runId);
      const problem = approvalBlockReason({ hasTest: !!proposal.test_path, latestVersion: true, replay: replay && inputs ? { result: replay.result, outOfDate: isReplayOutOfDate(replay, version, chooseReplayCommits(inputs.inputs)) } : undefined });
      if (problem) throw new Error(problem);
      const rule = await db.query(`INSERT INTO approved_rules (repository_id, rule_key, version, title, instructions, trigger, source_run_id, replay_summary, approved_by, approved_at, enabled)
        SELECT $1, $2, COALESCE(max(version),0)+1, $3, $4, 'Always', $5, $6, $7, now(), true FROM approved_rules WHERE repository_id=$1 AND rule_key=$2 RETURNING id`, [repo.id, `feedback-${runId}`, proposal.rule_title, proposal.rule_instructions, runId, replay ? `${replay.result}: ${replay.buggy_ref} → ${replay.fixed_ref}` : null, userId]);
      await db.query("INSERT INTO proposal_decisions (run_id,version,decision,decided_by,rule_id) VALUES ($1,$2,'approved',$3,$4)", [runId, version, userId, rule.rows[0].id]);
    }
    await db.query('COMMIT');
  } catch (error) { await db.query('ROLLBACK'); throw error; }
  finally { db.release(); }
}
