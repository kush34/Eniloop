import pg from 'pg';
import type { Repository } from './github';
import type { IssueSnapshot } from '../worker/runtime/shared.ts';
import type { EventsCursor } from './run-events.ts';
import { isPullRequestUrl, repositoryKeys, rowRepository } from './threads.ts';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';
import { chooseReplayCommits, isReplayOutOfDate, loadCommitInputs, type ReplayResult } from '../worker/feedback/replay.ts';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function enqueueRun(userId: string, repo: Repository, issue: Pick<IssueSnapshot, '_eniloo_posthog_issue'> & { number: number | null; _eniloo_installation_id?: number | string; _eniloo_agent_mode?: string }, sha: string, requestKey: string, model?: string, workflow?: SavedWorkflow, automatic = false, verifiedRepository = false) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const connection = await client.query('SELECT 1 FROM repository_connections WHERE github_user_id=$1 AND ($6 OR (repository_id=$2 AND installation_id=$3 AND repository_name=$4)) AND ($5 OR credential_expires_at > now()) FOR SHARE', [userId, repo.id, repo.installation, repo.name, automatic, verifiedRepository]);
    if (!connection.rowCount) throw new Error('Repository connection changed or expired. Reconnect and try again.');
    const posthog = issue._eniloo_posthog_issue;
    if (posthog) {
      const binding = await client.query('SELECT 1 FROM posthog_connections WHERE github_user_id=$1 AND host=$2 AND project_id=$3 AND repository_id=$4 FOR SHARE',
        [userId, posthog.host, posthog.projectId, repo.id]);
      if (!binding.rowCount) throw new Error('PostHog connection changed. Reload the error list.');
    }
    const run = await client.query(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (request_key) DO UPDATE SET request_key=EXCLUDED.request_key
      WHERE runs.requester=EXCLUDED.requester AND runs.repository=EXCLUDED.repository AND runs.issue_number IS NOT DISTINCT FROM EXCLUDED.issue_number
      AND (runs.issue_snapshot->'_eniloo_workflow'->'id') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_workflow'->'id')
      AND ($7::boolean OR (runs.issue_snapshot->'_eniloo_workflow'->'version') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_workflow'->'version'))
      AND (runs.issue_snapshot->>'_eniloo_agent_mode') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->>'_eniloo_agent_mode')
      AND (runs.issue_snapshot->'_eniloo_feedback'->'run') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->'_eniloo_feedback'->'run')
      AND ((EXCLUDED.issue_snapshot->>'_eniloo_direct_task') IS DISTINCT FROM 'true' OR (
        (runs.issue_snapshot->>'_eniloo_prompt') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->>'_eniloo_prompt') AND
        (runs.issue_snapshot->>'_eniloo_model') IS NOT DISTINCT FROM (EXCLUDED.issue_snapshot->>'_eniloo_model')
      )) RETURNING id`,
    [requestKey, userId, repo.name, issue.number, JSON.stringify({ ...issue, ...(model ? { _eniloo_model: model } : {}), _eniloo_repository_id: repo.id, ...(workflow ? { _eniloo_workflow: workflow } : {}) }), sha, automatic]);
    if (!run.rowCount) throw new Error('Run request has already been used.');
    if (issue._eniloo_agent_mode && ['auto', 'plan', 'supervised'].includes(String(issue._eniloo_agent_mode))) await client.query('INSERT INTO agent_run_controls (run_id, mode) VALUES ($1,$2) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id, issue._eniloo_agent_mode]);
    if (workflow) {
      await client.query('INSERT INTO jobs (run_id, max_attempts) VALUES ($1,$2) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id, workflow.retries + 1]);
    } else {
      await client.query('INSERT INTO jobs (run_id) VALUES ($1) ON CONFLICT (run_id) DO NOTHING', [run.rows[0].id]);
    }
    await client.query('COMMIT');
    return String(run.rows[0].id);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export function scheduleQueuedRun(runId: string, schedule: (task: () => Promise<void>) => void) {
  if (process.env.VERCEL !== '1' || process.env.WORKER_MODE === 'external') return;
  schedule(async () => {
    try {
      const { claimJob, runJob } = await import('../worker/runtime/worker.ts');
      const job = await claimJob(pool, runId);
      if (job) await runJob(pool, job);
    } catch (error) {
      console.error(`Unable to start queued run ${runId}:`, error instanceof Error ? error.message : 'unknown error');
    }
  });
}

/** Ids of the user's runs that need them (failed or awaiting approval); settle and snooze are applied in the browser. */
export async function attentionRunIds(userId: string, repositories: Repository[]) {
  const result = await pool.query<{ id: string; repository: string; repository_id: string | null }>("SELECT id::text, repository, issue_snapshot->>'_eniloo_repository_id' AS repository_id FROM runs WHERE requester=$1 AND repository=ANY($2::text[]) AND status IN ('failed','awaiting_approval')", [userId, repositories.map(repository => repository.name)]);
  // Keys match the browser's per-project settle and snooze preferences.
  return result.rows.flatMap(row => {
    const repository = rowRepository(repositories, row.repository, row.repository_id);
    return repository ? [`${userId}:${repository.id}:${row.id}`] : [];
  });
}

/** The accessible repository a run belongs to, so it can be acted on without selecting that project. */
export async function runRepository(runId: string, available: Repository[]) {
  if (!/^[1-9]\d{0,17}$/.test(runId)) return;
  // `disconnected` marks an automated run whose owner no longer has its repository selected; the worker cannot resume it.
  const result = await pool.query<{ repository: string; repository_id: string | null; disconnected: boolean }>(`
    SELECT r.repository, r.issue_snapshot->>'_eniloo_repository_id' AS repository_id,
      r.issue_snapshot->>'_eniloo_installation_id' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM repository_connections c WHERE c.github_user_id=r.requester AND c.repository_name=r.repository
          AND c.repository_id::text=r.issue_snapshot->>'_eniloo_repository_id' AND c.installation_id::text=r.issue_snapshot->>'_eniloo_installation_id'
      ) AS disconnected
    FROM runs r WHERE r.id=$1`, [runId]);
  const row = result.rows[0];
  const repository = row && rowRepository(available, row.repository, row.repository_id);
  return repository && { repository, disconnected: row.disconnected };
}

/** Matches runs of any of the repositories passed as names ($2) and name:id keys ($3). */
const inRepositories = `r.repository=ANY($2::text[]) AND (r.issue_snapshot->>'_eniloo_repository_id' IS NULL OR r.repository || ':' || (r.issue_snapshot->>'_eniloo_repository_id') = ANY($3::text[]))`;
const repositoryValues = (repositories: Repository | Repository[]) => {
  const list = [repositories].flat();
  return [list.map(repository => repository.name), repositoryKeys(list)];
};

const threadAccess = `(r.requester=$1 OR EXISTS (
  SELECT 1 FROM runs source WHERE source.id::text=r.issue_snapshot->'_eniloo_feedback'->>'run'
    AND source.requester=$1 AND source.repository=r.repository
    AND source.issue_snapshot->>'_eniloo_repository_id'=r.issue_snapshot->>'_eniloo_repository_id'
))`;

type RunCompletion = { id: string; title: string; finishedAt: number };

export async function getRunCompletions(userId: string, repositories: Repository | Repository[], since: number) {
  const result = await pool.query<{ checkedAt: number; runs: RunCompletion[] }>(`
    SELECT (EXTRACT(EPOCH FROM statement_timestamp()) * 1000)::double precision AS "checkedAt",
      COALESCE(json_agg(json_build_object(
        'id', r.id::text, 'title', COALESCE(NULLIF(r.issue_snapshot->>'title', ''), 'Run #' || r.id),
        'finishedAt', (EXTRACT(EPOCH FROM j.finished_at) * 1000)::double precision
      ) ORDER BY j.finished_at, r.id), '[]'::json) AS runs
    FROM runs r
    JOIN jobs j ON j.run_id=r.id
    WHERE ${inRepositories}
      AND r.status='completed' AND j.finished_at >= to_timestamp($4::double precision / 1000)
      AND ${threadAccess}`, [userId, ...repositoryValues(repositories), since]);
  return result.rows[0];
}

export async function getThreadRuns(userId: string, repositories: Repository | Repository[]) {
  const result = await pool.query<{ repository: string; repository_id: string | null; id: string; issue_number: number | null; title: string | null; status: string; created_at: Date; updated_at: Date; last_reply_id: string | null; pull_request_url: string | null; own: boolean; parent_run_id: string | null; workflow_id: string | null; workflow_name: string | null; workflow_version: string | null }>(`
    SELECT r.id::text, r.repository, r.issue_snapshot->>'_eniloo_repository_id' AS repository_id, r.issue_number, r.issue_snapshot->>'title' AS title, r.status, r.created_at, r.updated_at, r.requester=$1 AS own, r.issue_snapshot->>'_eniloo_parent_run' AS parent_run_id,
      r.issue_snapshot->'_eniloo_workflow'->>'id' AS workflow_id,
      r.issue_snapshot->'_eniloo_workflow'->>'name' AS workflow_name,
      r.issue_snapshot->'_eniloo_workflow'->>'version' AS workflow_version,
      (SELECT e.message FROM run_events e WHERE e.run_id=r.id AND e.kind='pull_request' ORDER BY e.id DESC LIMIT 1) AS pull_request_url,
      (SELECT m.id::text FROM thread_messages m WHERE m.run_id=r.id AND m.role='assistant' ORDER BY m.id DESC LIMIT 1) AS last_reply_id
    FROM runs r WHERE ${inRepositories}
      AND ${threadAccess} ORDER BY r.id DESC`, [userId, ...repositoryValues(repositories)]);
  return result.rows.map(({ pull_request_url, ...run }) => ({
    ...run,
    has_pull_request: pull_request_url !== null,
    pull_request_number: pull_request_url && isPullRequestUrl(pull_request_url) ? pull_request_url.split('/').at(-1) : undefined,
  }));
}

export async function getThreadRun(userId: string, repository: Repository, id: string, cursor?: EventsCursor) {
  const rows = await readRuns(userId, repository.name, undefined, { id, repositoryId: repository.id }, cursor);
  return rows[0];
}

export function getRuns(userId: string, repository: string, review?: { id: string; repositoryId: number }, cursor?: EventsCursor) {
  return readRuns(userId, repository, review, undefined, cursor);
}

async function readRuns(userId: string, repository: string, review?: { id: string; repositoryId: number }, thread?: { id: string; repositoryId: number }, cursor?: EventsCursor) {
  // With a cursor, only later events are returned. Ids can commit out of order, so if the caller's count of
  // earlier events is wrong, every event is returned again and events_after is null.
  const result = await pool.query(`SELECT r.id::text, r.requester, r.issue_number, r.issue_snapshot->>'title' AS title, r.issue_snapshot->>'body' AS issue_body, r.issue_snapshot->>'_eniloo_prompt' AS prompt, r.status, r.created_at,
    r.issue_snapshot->'_eniloo_workflow' AS workflow,
    r.issue_snapshot->>'_eniloo_model' AS model,
    r.issue_snapshot->'_eniloo_workflow'->>'id' AS workflow_id,
    r.issue_snapshot->'_eniloo_workflow'->>'name' AS workflow_name,
    r.issue_snapshot->'_eniloo_workflow'->>'version' AS workflow_version,
    r.issue_snapshot->'_eniloo_feedback'->>'run' AS feedback_run,
    r.issue_snapshot->'_eniloo_feedback'->>'notes' AS feedback_notes,
    r.issue_snapshot->'_eniloo_feedback'->>'source_url' AS feedback_url,
    r.issue_snapshot->'_eniloo_feedback'->>'commit' AS feedback_commit,
    r.issue_snapshot->'_eniloo_feedback'->>'author' AS feedback_author,
    r.issue_snapshot->'_eniloo_feedback'->>'submitted_by' AS feedback_submitted_by,
    r.issue_snapshot->'_eniloo_feedback'->'review'->'excerpts' AS feedback_excerpts,
    CASE WHEN r.status='awaiting_approval' THEN (SELECT workflow_checkpoint->>'approval' FROM jobs WHERE run_id=r.id) END AS approval_step,
    CASE WHEN r.requester=$1 THEN (SELECT json_build_object('mode',c.mode,'callId',c.pending_call_id,'command',c.pending_command,'decision',c.decision) FROM agent_run_controls c WHERE c.run_id=r.id) END AS agent_control,
    CASE WHEN r.status IN ('failed','stopped') AND r.requester=$1
      THEN (SELECT EXTRACT(EPOCH FROM finished_at)::text FROM jobs WHERE run_id=r.id) END AS retry_finished_at,
    since.id::text AS events_after,
    (SELECT message FROM run_events WHERE run_id=r.id AND kind='pull_request' AND message ~ '^https://github\\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[1-9][0-9]*$' ORDER BY id DESC LIMIT 1) AS pull_request_url,
    COALESCE((SELECT json_agg(json_build_object('id', e.id::text, 'attempt', e.attempt, 'kind', e.kind, 'message', e.message, 'created_at', e.created_at) ORDER BY e.id)
      FROM run_events e WHERE e.run_id=r.id AND (since.id IS NULL OR e.id>since.id)), '[]'::json) AS events
    FROM runs r
    CROSS JOIN LATERAL (SELECT CASE WHEN (SELECT count(*) FROM run_events WHERE run_id=r.id AND id<=$7::bigint)=$8::bigint THEN $7::bigint END AS id) since
    WHERE r.repository=$2 AND ($5::bigint IS NULL OR (r.id=$5 AND COALESCE(r.issue_snapshot->>'_eniloo_repository_id',$6)=$6)) AND (
      ($3::bigint IS NULL AND ${threadAccess}) OR
      (r.id=$3 AND r.issue_snapshot->>'_eniloo_repository_id'=$4
        AND (r.issue_snapshot->'_eniloo_feedback' IS NOT NULL OR EXISTS (SELECT 1 FROM run_events WHERE run_id=r.id AND kind='approval')))
    ) ORDER BY r.id DESC`, [userId, repository, review?.id ?? null, review ? String(review.repositoryId) : null, thread?.id ?? null, thread ? String(thread.repositoryId) : null, cursor?.after ?? null, cursor?.have ?? null]);
  return result.rows as { events_after: string | null; pull_request_url: string | null; id: string; requester: string; issue_number: number | null; title: string | null; issue_body: string | null; prompt: string | null; status: string; created_at: Date; workflow: SavedWorkflow | null; model: string | null; workflow_id: string | null; workflow_name: string | null; workflow_version: string | null; feedback_run: string | null; feedback_notes: string | null; feedback_url: string | null; feedback_commit: string | null; feedback_author: string | null; feedback_submitted_by: string | null; feedback_excerpts: unknown; approval_step: string | null; agent_control: { mode: 'auto' | 'plan' | 'supervised'; callId: string | null; command: string | null; decision: string | null } | null; retry_finished_at: string | null; events: { id: string; attempt: number; kind: string; message: string; created_at: string }[] }[];
}

// Call only after verifying the viewer can access the selected GitHub repository.
export async function feedbackSource(repository: Repository, runId: string) {
  const result = await pool.query<{ id: string; number: number; title: string | null; pull_request: string | null; workflow: SavedWorkflow }>(`
    SELECT r.id::text, r.issue_number AS number, r.issue_snapshot->>'title' AS title,
      r.issue_snapshot->'_eniloo_workflow' AS workflow,
      (SELECT message FROM run_events WHERE run_id=r.id AND kind='pull_request' ORDER BY id DESC LIMIT 1) AS pull_request
    FROM runs r WHERE r.id=$1 AND r.repository=$2 AND r.issue_snapshot->>'_eniloo_repository_id'=$3
      AND r.issue_number IS NOT NULL AND r.issue_snapshot->'_eniloo_workflow' IS NOT NULL
      AND r.status IN ('completed','failed','stopped')`, [runId, repository.name, String(repository.id)]);
  return result.rows[0];
}

// Callers must first load the run through getRuns so access control applies.
export async function getProposals(runId: string) {
  const result = await pool.query(`SELECT p.version,p.rule_title,p.rule_instructions,p.test_path,p.test_code,p.test_command,p.expected_failure,p.rationale,p.created_at,
    (SELECT row_to_json(d) FROM (SELECT decision,decided_by,decided_at,reason FROM proposal_decisions WHERE run_id=p.run_id AND version=p.version) d) AS decision,
    EXISTS (SELECT 1 FROM proposal_replay_requests q WHERE q.run_id=p.run_id AND q.version=p.version AND q.completed_at IS NULL) AS pending,
    (SELECT row_to_json(r) FROM (SELECT id,version,result,buggy_ref,fixed_ref,created_at FROM proposal_replays WHERE run_id=p.run_id AND version=p.version ORDER BY id DESC LIMIT 1) r) AS replay,
    COALESCE((SELECT json_agg(c ORDER BY c.case_name) FROM proposal_replay_cases c WHERE c.replay_id=(SELECT id FROM proposal_replays WHERE run_id=p.run_id AND version=p.version ORDER BY id DESC LIMIT 1)), '[]'::json) AS cases
    FROM regression_proposals p WHERE p.run_id=$1 ORDER BY p.version DESC`, [runId]);
  type ProposalRow = { version: number; rule_title: string | null; rule_instructions: string | null; test_path: string | null; test_code: string | null; test_command: string | null; expected_failure: string | null; rationale: string; created_at: Date; decision: { decision: string; decided_by: string; decided_at: string; reason: string | null } | null; pending: boolean; replay: { version: number; result: ReplayResult; buggy_ref: string | null; fixed_ref: string | null; created_at: string } | null; cases: { case_name: string; result: string; command: string; commit_sha: string | null; exit_code: number | null; output: string }[] };
  const rows = result.rows as ProposalRow[];
  const inputs = rows.length ? await loadCommitInputs(pool, runId) : undefined;
  return rows.map(row => ({ ...row, stale: !!row.replay && (!inputs || isReplayOutOfDate(row.replay, rows[0].version, chooseReplayCommits(inputs.inputs))) }));
}

export async function retryRun(userId: string, runId: string, finishedAt: string) {
  // A queued run can be stopped again without starting a new attempt.
  const result = await pool.query(`WITH retried AS (
    UPDATE jobs SET finished_at=NULL, lease_token=NULL, lease_until=NULL, workflow_checkpoint=NULL, max_attempts=jobs.attempts+1
    FROM runs WHERE jobs.run_id=runs.id AND runs.id=$1 AND runs.requester=$2
      AND runs.status IN ('failed','stopped') AND EXTRACT(EPOCH FROM jobs.finished_at)::text=$3
    RETURNING jobs.run_id
  ) UPDATE runs SET status='queued', updated_at=now()
    FROM retried WHERE runs.id=retried.run_id RETURNING runs.id`, [runId, userId, finishedAt]);
  return !!result.rowCount;
}

export async function stopRun(userId: string, runId: string) {
  const result = await pool.query<{ id: string; sandbox_id: string | null }>(`WITH parent AS (
    SELECT runs.id FROM jobs JOIN runs ON jobs.run_id=runs.id
    WHERE runs.id=$1 AND runs.requester=$2 AND runs.status IN ('queued', 'inspecting', 'awaiting_approval') AND jobs.finished_at IS NULL
    FOR UPDATE OF jobs
  ), candidate AS (
    SELECT jobs.id, jobs.workflow_checkpoint #>> '{agent,sandboxId}' AS sandbox_id
    FROM jobs JOIN runs ON jobs.run_id=runs.id
    WHERE (runs.id IN (SELECT id FROM parent) OR runs.issue_snapshot->>'_eniloo_parent_run' IN (SELECT id::text FROM parent)) AND runs.requester=$2
      AND runs.status IN ('queued', 'inspecting', 'awaiting_approval') AND jobs.finished_at IS NULL
    FOR UPDATE OF jobs
  ), stopped AS (
    UPDATE jobs SET finished_at=now(), lease_token=NULL, lease_until=NULL, workflow_checkpoint=NULL
    FROM candidate WHERE jobs.id=candidate.id
    RETURNING jobs.id, jobs.run_id, jobs.attempts, candidate.sandbox_id
  ), attempts AS (
    UPDATE job_attempts SET status='stopped', finished_at=now() FROM stopped
    WHERE job_attempts.job_id=stopped.id AND job_attempts.attempt=stopped.attempts AND job_attempts.status='running'
  ), logged AS (
    INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, 'stopped', 'Stop requested by the run owner.' FROM stopped
  ) UPDATE runs SET status='stopped', updated_at=now() FROM stopped WHERE runs.id=stopped.run_id RETURNING runs.id, stopped.sandbox_id`, [runId, userId]);
  const sandboxIds = result.rows.map(row => row.sandbox_id).filter((id): id is string => !!id);
  if (sandboxIds.length) {
    const { Sandbox } = await import('e2b');
    await Promise.all(sandboxIds.map(sandboxId => Sandbox.kill(sandboxId, { requestTimeoutMs: 5000 }).catch(error => {
      console.error(`Unable to stop sandbox for run ${runId}:`, error instanceof Error ? error.message : 'unknown error');
    })));
  }
  return !!result.rowCount;
}

export async function decideRun(userId: string, repository: Repository, runId: string, step: string, approved: boolean) {
  const result = await pool.query(`WITH decided AS (
    UPDATE jobs SET finished_at=CASE WHEN $5 THEN NULL ELSE now() END,
      workflow_checkpoint=CASE WHEN $5 THEN workflow_checkpoint - 'approval' ELSE NULL END
    FROM runs WHERE jobs.run_id=runs.id AND runs.id=$1 AND runs.repository=$3 AND runs.issue_snapshot->>'_eniloo_repository_id'=$6
      AND runs.status='awaiting_approval' AND jobs.finished_at IS NULL
      AND jobs.lease_token IS NULL AND jobs.workflow_checkpoint->>'approval'=$4
    RETURNING jobs.run_id, jobs.attempts
  ), logged AS (
    INSERT INTO run_events (run_id, attempt, kind, message)
    SELECT run_id, attempts, CASE WHEN $5 THEN 'approved' ELSE 'rejected' END,
      CASE WHEN $5 THEN 'Approved' ELSE 'Rejected' END || ' by GitHub user ' || $2 || ' at step ' || $4 || '.'
    FROM decided
  ) UPDATE runs SET status=CASE WHEN $5 THEN 'queued' ELSE 'stopped' END, updated_at=now()
    FROM decided WHERE runs.id=decided.run_id RETURNING runs.id`, [runId, userId, repository.name, step, approved, String(repository.id)]);
  return !!result.rowCount;
}

export async function workflowRunSources(userId: string, repository: Repository, runId?: string) {
  const result = await pool.query<{ id: string; number: number; title: string | null; pull_request: string | null }>(`
    SELECT id::text, issue_number AS number, issue_snapshot->>'title' AS title,
      (SELECT message FROM run_events WHERE run_id=runs.id AND kind='pull_request' ORDER BY id DESC LIMIT 1) AS pull_request FROM runs
    WHERE requester=$1 AND repository=$2
      AND COALESCE(issue_snapshot->>'_eniloo_repository_id', $3)=$3
      AND issue_number IS NOT NULL AND status IN ('completed', 'failed', 'stopped') AND ($4::bigint IS NULL OR id=$4)
    ORDER BY runs.id DESC LIMIT 100`, [userId, repository.name, String(repository.id), runId ?? null]);
  return result.rows;
}
