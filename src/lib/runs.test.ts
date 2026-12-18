import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';
import { snapshotIssue } from './github.ts';
import { enqueueRun, getRunCompletions, getThreadRun, retryRun, scheduleQueuedRun, stopRun } from './runs.ts';
import { claimJob, continueQueuedRun, expireJobs, finish, saveAgentHandoff } from '../worker/runtime/worker.ts';

test('external worker mode leaves queued runs for the separate worker', () => {
  const oldVercel = process.env.VERCEL, oldMode = process.env.WORKER_MODE;
  process.env.VERCEL = '1';
  process.env.WORKER_MODE = 'external';
  try {
    let scheduled = false;
    scheduleQueuedRun('1', () => { scheduled = true; });
    assert.equal(scheduled, false);
  } finally {
    if (oldVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = oldVercel;
    if (oldMode === undefined) delete process.env.WORKER_MODE; else process.env.WORKER_MODE = oldMode;
  }
});
import { randomUUID } from 'node:crypto';

test('the first poll finds recent runs and shared workflows for authorized thread viewers', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const owner = randomUUID(), submitter = randomUUID(), repo = { id: 7, name: 'test/repo', installation: 3 };
  const ids: string[] = [];
  try {
    await pool.query(`INSERT INTO repository_connections (github_user_id,github_login,repository_id,repository_name,installation_id,credential,credential_expires_at)
      SELECT user_id,'test',$2,$3,$4,'test',now()+interval '1 hour' FROM unnest($1::text[]) AS user_id`, [[owner, submitter], repo.id, repo.name, repo.installation]);
    const old = await enqueueRun(owner, repo, { number: 1 }, 'a'.repeat(40), randomUUID());
    ids.push(old);
    const oldJob = await claimJob(pool, old);
    assert.ok(oldJob);
    await finish(pool, oldJob, 'completed');
    await pool.query("UPDATE jobs SET finished_at=now()-interval '1 minute' WHERE run_id=$1", [old]);
    const openedAt = Date.now() - 1000;

    const regular = await enqueueRun(owner, repo, { number: 2 }, 'a'.repeat(40), randomUUID());
    ids.push(regular);
    const workflow = await enqueueRun(submitter, repo, { number: 3 }, 'a'.repeat(40), randomUUID());
    ids.push(workflow);
    await pool.query(`UPDATE runs SET issue_snapshot=issue_snapshot || jsonb_build_object(
      'title','Release','_eniloo_workflow',jsonb_build_object('id','release'),'_eniloo_feedback',jsonb_build_object('run',$2::text)
    ) WHERE id=$1`, [workflow, old]);
    const failed = await enqueueRun(owner, repo, { number: 4 }, 'a'.repeat(40), randomUUID());
    ids.push(failed);
    for (const [id, status] of [[regular, 'completed'], [workflow, 'completed'], [failed, 'failed']]) {
      const job = await claimJob(pool, id);
      assert.ok(job);
      await finish(pool, job, status);
    }

    const { runs } = await getRunCompletions(owner, repo, openedAt);
    assert.deepEqual(runs.map(({ id, title }) => ({ id, title })), [{ id: regular, title: `Run #${regular}` }, { id: workflow, title: 'Release' }]);
    assert.deepEqual((await getRunCompletions(submitter, repo, openedAt)).runs.map(run => run.id), [workflow]);
    assert.deepEqual((await getRunCompletions('another-user', repo, openedAt)).runs, []);
    assert.deepEqual((await getRunCompletions(owner, { ...repo, id: 8 }, openedAt)).runs, []);
  } finally {
    await pool.query('DELETE FROM job_attempts WHERE job_id IN (SELECT id FROM jobs WHERE run_id=ANY($1::bigint[]))', [ids]);
    await pool.query('DELETE FROM jobs WHERE run_id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM runs WHERE id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM repository_connections WHERE github_user_id=ANY($1::text[])', [[owner, submitter]]);
    await pool.end();
  }
});

test('retry adds one clean attempt to the same failed run and rejects duplicate or stale requests', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const owner = randomUUID(), sha = 'a'.repeat(40);
  const repo = { id: 7, name: 'test/repo', installation: 3 };
  const snapshot = { _eniloo_repository_id: repo.id, title: 'Fix README', _eniloo_prompt: 'Update the header' };
  let id: string | undefined;
  try {
    const run = await pool.query(`INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha, status)
      VALUES ($1,$1,$2,$3,$4,'failed') RETURNING id::text`, [owner, repo.name, snapshot, sha]);
    const runId = id = run.rows[0].id;
    const job = await pool.query(`INSERT INTO jobs (run_id, attempts, max_attempts, finished_at, workflow_checkpoint)
      VALUES ($1,1,3,now(),'{"patch":"old changes"}') RETURNING id`, [runId]);
    await pool.query("INSERT INTO job_attempts (job_id,attempt,status,finished_at) VALUES ($1,1,'failed',now())", [job.rows[0].id]);
    await pool.query("INSERT INTO run_events (run_id,attempt,kind,message) VALUES ($1,1,'error','Checkout failed.')", [runId]);
    const firstFailure = (await getThreadRun(owner, repo, runId)).retry_finished_at;
    assert.ok(firstFailure);
    assert.equal(await retryRun('another-user', runId, firstFailure), false);
    const retries = await Promise.all([retryRun(owner, runId, firstFailure), retryRun(owner, runId, firstFailure)]);
    assert.equal(retries.filter(Boolean).length, 1);
    const queued = await getThreadRun(owner, repo, runId);
    assert.equal(queued.status, 'queued');
    assert.equal(queued.retry_finished_at, null);
    assert.equal(queued.events[0].message, 'Checkout failed.');

    const claimed = await claimJob(pool, runId);
    assert.ok(claimed);
    assert.equal(claimed.id, job.rows[0].id);
    const budget = await pool.query('SELECT attempts, max_attempts FROM jobs WHERE id=$1', [claimed.id]);
    assert.deepEqual(budget.rows[0], { attempts: 2, max_attempts: 2 });
    assert.equal(claimed.base_sha, sha);
    assert.deepEqual(claimed.issue_snapshot, snapshot);
    assert.equal(claimed.workflow_checkpoint, null);
    assert.equal(await claimJob(pool, runId), undefined);
    await finish(pool, claimed, 'failed');
    const nextFailure = (await getThreadRun(owner, repo, runId)).retry_finished_at;
    assert.ok(nextFailure);
    assert.equal(await retryRun(owner, runId, firstFailure), false);
    assert.equal(await retryRun(owner, runId, nextFailure), true);
    const next = await claimJob(pool, runId);
    assert.ok(next);
    await finish(pool, next, 'completed');
    assert.equal((await getThreadRun(owner, repo, runId)).retry_finished_at, null);
  } finally {
    if (id) {
      await pool.query('DELETE FROM run_events WHERE run_id=$1', [id]);
      await pool.query('DELETE FROM job_attempts WHERE job_id IN (SELECT id FROM jobs WHERE run_id=$1)', [id]);
      await pool.query('DELETE FROM jobs WHERE run_id=$1', [id]);
      await pool.query('DELETE FROM runs WHERE id=$1', [id]);
    }
    await pool.end();
  }
});

test('only the owner can stop or retry a run, and stopping blocks automatic retries', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const key = randomUUID(), owner = `test-${key}`;
  let id: string | undefined;
  try {
    const run = await pool.query("INSERT INTO runs (request_key,requester,repository,issue_number,issue_snapshot,base_sha,status) VALUES ($1,$2,'test/repo',1,'{}',$3,'inspecting') RETURNING id", [key, owner, 'a'.repeat(40)]);
    id = String(run.rows[0].id);
    const job = await pool.query("INSERT INTO jobs (run_id,attempts,lease_token,lease_until) VALUES ($1,1,$2,now()+interval '2 minutes') RETURNING id", [id, randomUUID()]);
    await pool.query("INSERT INTO job_attempts (job_id,attempt,status) VALUES ($1,1,'running')", [job.rows[0].id]);
    assert.equal(await stopRun('another-user', id), false);
    assert.equal(await stopRun(owner, id), true);
    assert.equal(await stopRun(owner, id), false);
    const result = await pool.query('SELECT runs.status, jobs.finished_at, jobs.lease_token, job_attempts.status AS attempt_status FROM runs JOIN jobs ON jobs.run_id=runs.id JOIN job_attempts ON job_attempts.job_id=jobs.id WHERE runs.id=$1', [id]);
    assert.equal(result.rows[0].status, 'stopped');
    assert.equal(result.rows[0].attempt_status, 'stopped');
    assert.equal(result.rows[0].lease_token, null);
    assert.ok(result.rows[0].finished_at);
    assert.equal(await claimJob(pool, id), undefined);

    const repo = { id: 7, name: 'test/repo', installation: 3 };
    const firstStop = (await getThreadRun(owner, repo, id)).retry_finished_at;
    assert.ok(firstStop);
    assert.equal(await retryRun('another-user', id, firstStop), false);
    assert.equal(await retryRun(owner, id, firstStop), true);
    assert.equal(await stopRun(owner, id), true);
    const secondStop = (await getThreadRun(owner, repo, id)).retry_finished_at;
    assert.ok(secondStop);
    assert.equal(await retryRun(owner, id, firstStop), false);
    assert.equal(await retryRun(owner, id, secondStop), true);
    assert.ok(await claimJob(pool, id));
  } finally {
    if (id) {
      await pool.query('DELETE FROM run_events WHERE run_id=$1', [id]);
      await pool.query('DELETE FROM job_attempts WHERE job_id IN (SELECT id FROM jobs WHERE run_id=$1)', [id]);
      await pool.query('DELETE FROM jobs WHERE run_id=$1', [id]);
      await pool.query('DELETE FROM runs WHERE id=$1', [id]);
    }
    await pool.end();
  }
});

test('pins the default branch and rejects pull requests', async () => {
  const original = globalThis.fetch;
  const repo = { id: 7, name: 'owner/repo', installation: 3 };
  try {
    globalThis.fetch = async input => {
      const path = String(input);
      const data = path.endsWith('/repos/owner/repo') ? { id: 7, default_branch: 'main' } : path.includes('/issues/') ? { number: 4, title: 'Fix', state: 'open', body: 'details' } : { sha: 'a'.repeat(40) };
      return Response.json(data);
    };
    const result = await snapshotIssue(repo, 4, 'token');
    assert.equal(result.issue.title, 'Fix');
    assert.equal(result.sha, 'a'.repeat(40));
    globalThis.fetch = async input => Response.json(String(input).includes('/issues/') ? { number: 4, title: 'PR', state: 'open', pull_request: {} } : { id: 7, default_branch: 'main' });
    await assert.rejects(snapshotIssue(repo, 4, 'token'), /no longer available/);
  } finally { globalThis.fetch = original; }
});

test('enqueue is atomic and idempotent', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  // Run only against a dedicated disposable database.
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const repo = { id: 7, name: 'owner/repo', installation: 3 };
  try {
    await pool.query("INSERT INTO repository_connections (github_user_id,github_login,repository_id,repository_name,installation_id,credential,credential_expires_at) VALUES ('42','test',7,'owner/repo',3,'test',now()+interval '1 hour')");
    const id = await enqueueRun('42', repo, { number: 4 }, 'a'.repeat(40), 'request');
    assert.equal(await enqueueRun('42', repo, { number: 4 }, 'b'.repeat(40), 'request'), id);
    const rows = await pool.query('SELECT runs.base_sha, count(jobs.id)::int AS jobs FROM runs JOIN jobs ON jobs.run_id=runs.id WHERE runs.requester=$1 GROUP BY runs.id', ['42']);
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].base_sha, 'a'.repeat(40));
    assert.equal(rows.rows[0].jobs, 1);
    await assert.rejects(enqueueRun('42', { ...repo, id: 8 }, { number: 5 }, 'a'.repeat(40), 'other'), /changed/);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM runs WHERE requester=$1', ['42'])).rows[0].n, 1);
  } finally { await pool.end(); }
});

test('PostHog enqueue uses the linked repository and rejects a stale binding', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const user = randomUUID(), key = randomUUID();
  const rag = { id: 7, name: 'kush34/rag', installation: 3 };
  const eniloop = { id: 8, name: 'kush34/Eniloop', installation: 3 };
  const host = 'https://us.posthog.com', projectId = '269985';
  const error = { id: 'error', name: 'cli-error', description: 'Sign in again', url: `${host}/project/${projectId}/error_tracking/error`, host, projectId };
  const snapshot = { number: null, _eniloo_posthog_issue: error };
  try {
    await pool.query(`INSERT INTO repository_connections
      (github_user_id,github_login,repository_id,repository_name,installation_id,credential,credential_expires_at)
      VALUES ($1,'test',$2,$3,$4,'test',now()+interval '1 hour')`, [user, rag.id, rag.name, rag.installation]);
    await pool.query(`INSERT INTO posthog_connections (github_user_id,host,project_id,credential,repository_id)
      VALUES ($1,$2,$3,'test',$4)`, [user, host, projectId, eniloop.id]);
    await assert.rejects(enqueueRun(user, rag, snapshot, 'a'.repeat(40), randomUUID(), undefined, undefined, false, true), /PostHog connection changed/);
    const id = await enqueueRun(user, eniloop, snapshot, 'a'.repeat(40), key, undefined, undefined, false, true);
    assert.equal((await pool.query('SELECT repository FROM runs WHERE id=$1', [id])).rows[0].repository, eniloop.name);
    await pool.query('UPDATE posthog_connections SET repository_id=$2 WHERE github_user_id=$1', [user, rag.id]);
    await assert.rejects(enqueueRun(user, eniloop, snapshot, 'a'.repeat(40), randomUUID(), undefined, undefined, false, true), /PostHog connection changed/);
  } finally { await pool.end(); }
});

test('Vercel wake-ups claim only the requested run, once', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const oldVercel = process.env.VERCEL;
  const ids: string[] = [];
  try {
    for (let i = 0; i < 2; i++) {
      const { rows } = await pool.query<{ run_id: string }>(`WITH run AS (
        INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha)
        VALUES ($1, $1, 'test/repo', '{}', $2) RETURNING id
      ) INSERT INTO jobs (run_id, max_attempts) SELECT id, 1 FROM run RETURNING run_id::text`, [randomUUID(), 'a'.repeat(40)]);
      ids.push(rows[0].run_id);
    }
    process.env.VERCEL = '1';
    const scheduled: (() => Promise<void>)[] = [];
    scheduleQueuedRun(ids[1], task => { scheduled.push(task); });
    scheduleQueuedRun(ids[1], task => { scheduled.push(task); });
    const attempts = () => pool.query('SELECT attempts FROM jobs WHERE run_id=ANY($1::bigint[]) ORDER BY run_id', [ids]);
    assert.deepEqual((await attempts()).rows.map(row => row.attempts), [0, 0]);
    assert.equal(scheduled.length, 2);
    await Promise.all(scheduled.map(task => task()));
    assert.deepEqual((await attempts()).rows.map(row => row.attempts), [0, 1]);
  } finally {
    if (oldVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = oldVercel;
    await pool.query('DELETE FROM run_events WHERE run_id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM job_attempts WHERE job_id IN (SELECT id FROM jobs WHERE run_id=ANY($1::bigint[]))', [ids]);
    await pool.query('DELETE FROM jobs WHERE run_id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM runs WHERE id=ANY($1::bigint[])', [ids]);
    await pool.end();
  }
});

test('a handoff preserves the last allowed attempt and gives its sandbox one new lease', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  let runId: string | undefined;
  try {
    const { rows } = await pool.query<{ run_id: string }>(`WITH run AS (
      INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha)
      VALUES ($1, $1, 'test/repo', '{}', $2) RETURNING id
    ) INSERT INTO jobs (run_id, max_attempts) SELECT id, 1 FROM run RETURNING run_id::text`, [randomUUID(), 'a'.repeat(40)]);
    runId = rows[0].run_id;
    const first = await claimJob(pool, runId);
    assert.ok(first);
    assert.equal(await continueQueuedRun(pool, runId), true);
    const handoff = { sandboxId: 'saved-sandbox', summary: 'Ready to publish' };
    assert.equal(await saveAgentHandoff(pool, first, handoff), true);
    const claims = await Promise.all([claimJob(pool, runId), claimJob(pool, runId)]);
    const [next] = claims.filter(job => job !== undefined);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.ok(next);
    assert.notEqual(next.lease_token, first.lease_token);
    assert.deepEqual(next.workflow_checkpoint, { agent: handoff });
    assert.equal(await saveAgentHandoff(pool, first, handoff), false);
    await pool.query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [next.id]);
    await expireJobs(pool, runId);
    const recovered = await claimJob(pool, runId);
    assert.ok(recovered);
    assert.notEqual(recovered.lease_token, next.lease_token);
    assert.deepEqual(recovered.workflow_checkpoint, { agent: handoff });
    await finish(pool, next, 'failed');
    await finish(pool, recovered, 'completed');
    const attempts = await pool.query('SELECT attempt,status FROM job_attempts WHERE job_id=$1', [first.id]);
    assert.deepEqual(attempts.rows, [{ attempt: 1, status: 'completed' }]);
    assert.equal(await continueQueuedRun(pool, runId), false);
  } finally {
    if (runId) {
      await pool.query('DELETE FROM run_events WHERE run_id=$1', [runId]);
      await pool.query('DELETE FROM job_attempts WHERE job_id IN (SELECT id FROM jobs WHERE run_id=$1)', [runId]);
      await pool.query('DELETE FROM jobs WHERE run_id=$1', [runId]);
      await pool.query('DELETE FROM runs WHERE id=$1', [runId]);
    }
    await pool.end();
  }
});
