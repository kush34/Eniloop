import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { commandDecision } from '../worker/runtime/agent-controls.ts';
import { claimJob, saveAgentHandoff } from '../worker/runtime/worker.ts';

test('supervised commands remain paused until an exact decision and the saved job resumes', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const token = randomUUID();
  try {
    const run = await pool.query<{ id: string }>("INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ($1,'agent-test','owner/repo','{}',$2,'inspecting') RETURNING id::text", [randomUUID(), 'a'.repeat(40)]);
    const runId = run.rows[0].id;
    const jobs = await pool.query<{ id: string }>("INSERT INTO jobs (run_id,attempts,lease_token,lease_until) VALUES ($1,1,$2,now()+interval '2 minutes') RETURNING id::text", [runId, token]);
    await pool.query("INSERT INTO agent_run_controls (run_id,mode) VALUES ($1,'supervised')", [runId]);
    const job = { id: jobs.rows[0].id, run_id: runId, lease_token: token };
    assert.equal(await commandDecision(pool, job, 'call-1', 'npm test'), 'pause');
    await assert.rejects(commandDecision(pool, job, 'call-1', 'other command'), /does not match/);
    const saved = await saveAgentHandoff(pool, job, { sandboxId: 'sandbox', checkpoint: { model: 'model', turn: 0, messages: [], maxCompletionTokens: 100 } });
    assert.equal(saved, true);
    assert.equal((await pool.query('SELECT status FROM runs WHERE id=$1', [runId])).rows[0].status, 'awaiting_approval');
    await pool.query("UPDATE agent_run_controls SET mode='auto' WHERE run_id=$1", [runId]);
    assert.equal(await claimJob(pool, runId), undefined);
    await pool.query("UPDATE agent_run_controls SET decision='approve' WHERE run_id=$1 AND pending_call_id='call-1'", [runId]);
    await pool.query("UPDATE runs SET status='queued' WHERE id=$1", [runId]);
    const resumed = await claimJob(pool, runId);
    assert.ok(resumed);
    assert.equal(await commandDecision(pool, resumed, 'call-1', 'npm test'), 'run');
    assert.equal((await pool.query('SELECT pending_call_id FROM agent_run_controls WHERE run_id=$1', [runId])).rows[0].pending_call_id, null);
    await pool.query("UPDATE agent_run_controls SET mode='plan' WHERE run_id=$1", [runId]);
    assert.equal(await commandDecision(pool, resumed, 'call-2', 'touch x'), 'skip');
    await pool.query("UPDATE agent_run_controls SET mode='supervised' WHERE run_id=$1", [runId]);
    assert.equal(await commandDecision(pool, resumed, 'call-3', 'touch x'), 'pause');
    await pool.query("UPDATE agent_run_controls SET decision='reject' WHERE run_id=$1", [runId]);
    assert.equal(await commandDecision(pool, resumed, 'call-3', 'touch x'), 'skip');
    await assert.rejects(commandDecision(pool, { ...resumed, lease_token: randomUUID() }, 'call-4', 'true'), /lease/);
  } finally { await pool.end(); }
});
