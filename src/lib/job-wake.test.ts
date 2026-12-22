import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { jobWaker, JOB_CHANNEL } from '../worker/runtime/job-wake.ts';
import { claimJob, finish, jobLoop, renewLease, saveAgentHandoff } from '../worker/runtime/worker.ts';
import type { Job } from '../worker/runtime/shared.ts';

const sql = (name: string) => readFileSync(new URL(`../worker/db/${name}`, import.meta.url), 'utf8');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
// Far longer than any assertion below, so only a notification can explain a prompt wake.
const IDLE = 60000;

async function until<T>(read: () => T | Promise<T>, what: string, ms = 5000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
    const value = await read();
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// Notifications are per database, so a scratch database keeps other test files from waking these loops.
async function scratch(body: (pool: pg.Pool, url: string) => Promise<void>): Promise<void> {
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const name = `wake_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString() });
  try {
    await pool.query(sql('schema.sql'));
    await body(pool, url.toString());
  } finally {
    try {
      await pool.end();
      await admin.query(`DROP DATABASE ${name}`);
    } finally {
      await admin.end();
    }
  }
}

async function enqueue(pool: pg.Pool): Promise<string> {
  const result = await pool.query<{ id: string }>(`WITH run AS (
    INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha) VALUES ($1,'u','o/r','{}',$2) RETURNING id
  ) INSERT INTO jobs (run_id) SELECT id FROM run RETURNING run_id::text AS id`, [randomUUID(), 'a'.repeat(40)]);
  return result.rows[0].id;
}

const listeners = async (pool: pg.Pool) => (await pool.query<{ pid: number }>(
  `SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND query=$1`, [`LISTEN ${JOB_CHANNEL}`])).rows.map(row => row.pid);

/** A job loop that records what it claims and leaves each job finished. */
function startLoop(pool: pg.Pool, url: string, idleMs = IDLE, retryMs = 50) {
  const waker = jobWaker(url, retryMs);
  const claimed: Job[] = [];
  let stopping = false, checks = 0;
  const done = jobLoop(pool, {
    waker: { wait: ms => { checks++; return waker.wait(ms); } }, idleMs, stopping: () => stopping,
    run: async (_, job) => { await finish(pool, job, 'completed'); claimed.push(job); }
  });
  return {
    claimed,
    /** Resolves once the loop has found nothing and is waiting. */
    async idle() {
      await until(async () => (await listeners(pool)).length, 'the listener');
      await sleep(100);
      assert.ok(checks);
    },
    ran: (runId: string, count = 1, ms?: number) => until(() => claimed.filter(job => String(job.run_id) === runId).length === count, `run ${runId}`, ms),
    async stop() { stopping = true; await waker.close(); await done; }
  };
}

const skip = !process.env.TEST_DATABASE_URL;

test('an idle job loop wakes for a new job, a retry and each approval', { skip }, () => scratch(async (pool, url) => {
  const loop = startLoop(pool, url);
  try {
    await loop.idle();
    const id = await enqueue(pool);
    await loop.ran(id);

    // The statements below mirror retryRun, decideRun and the agent-control route.
    await pool.query(`WITH retried AS (UPDATE jobs SET finished_at=NULL, max_attempts=attempts+1 WHERE run_id=$1 RETURNING run_id)
      UPDATE runs SET status='queued' FROM retried WHERE runs.id=retried.run_id`, [id]);
    await loop.ran(id, 2);

    // A workflow approval changes the job and the run; a command approval changes only the run.
    let count = 2;
    for (const changeJob of [true, false]) {
      await pool.query(`WITH parked AS (UPDATE jobs SET finished_at=NULL, max_attempts=attempts+1 WHERE run_id=$1 RETURNING run_id)
        UPDATE runs SET status='awaiting_approval' FROM parked WHERE runs.id=parked.run_id`, [id]);
      await sleep(100);
      assert.equal(loop.claimed.length, count);
      await pool.query(changeJob
        ? `WITH decided AS (UPDATE jobs SET workflow_checkpoint=NULL WHERE run_id=$1 RETURNING run_id)
          UPDATE runs SET status='queued' FROM decided WHERE runs.id=decided.run_id`
        : "UPDATE runs SET status='queued' WHERE id=$1", [id]);
      await loop.ran(id, ++count);
    }
  } finally { await loop.stop(); }
}));

test('releasing a job notifies, while claims, lease renewals and finishing do not', { skip }, () => scratch(async (pool) => {
  const listener = await pool.connect();
  let notices = 0;
  listener.on('notification', () => notices++);
  try {
    await listener.query(`LISTEN ${JOB_CHANNEL}`);
    // Applying the migration over the schema, twice, leaves one set of triggers.
    await pool.query(sql('migrate-job-notify.sql'));
    await pool.query(sql('migrate-job-notify.sql'));
    await enqueue(pool);
    await until(() => notices === 1, 'the new job notification');

    const job = await claimJob(pool);
    assert.ok(job);
    await pool.query("UPDATE runs SET status='inspecting' WHERE id=$1", [job.run_id]);
    const stopRenewal = renewLease(pool, job, 20);
    await sleep(100);
    await stopRenewal();
    assert.equal(notices, 1);

    assert.equal(await saveAgentHandoff(pool, job, { sandboxId: 'box', summary: 'so far' }), true);
    await until(() => notices === 2, 'the handoff notification');

    const resumed = await claimJob(pool);
    assert.ok(resumed);
    await finish(pool, resumed, 'completed');
    await sleep(100);
    assert.equal(notices, 2);
  } finally { listener.release(true); }
}));

test('jobs are still found on the timer when nothing notifies', { skip }, () => scratch(async (pool, url) => {
  await pool.query('DROP FUNCTION notify_job_claimable CASCADE');
  const loop = startLoop(pool, url, 100);
  try {
    await loop.idle();
    await loop.ran(await enqueue(pool));
  } finally { await loop.stop(); }
}));

test('a dropped listener reconnects, catches up and wakes again', { skip }, () => scratch(async (pool, url) => {
  const loop = startLoop(pool, url, IDLE, 300);
  try {
    await loop.idle();
    const [pid] = await listeners(pool);
    await pool.query('SELECT pg_terminate_backend($1)', [pid]);
    await until(async () => !(await listeners(pool)).length, 'the listener to drop');
    const missed = await enqueue(pool);
    await loop.ran(missed);
    await until(async () => (await listeners(pool)).some(next => next !== pid), 'a new listener');
    await sleep(100);
    await loop.ran(await enqueue(pool));
  } finally { await loop.stop(); }
}));

test('an unreachable listener keeps retrying without failing', async () => {
  const waker = jobWaker('postgresql://nobody@127.0.0.1:1/none', 10);
  await sleep(100);
  await waker.wait(10);
  await waker.close();
});

test('a notification that arrives before the wait still wakes it', { skip }, () => scratch(async (pool, url) => {
  const waker = jobWaker(url);
  try {
    await waker.wait(IDLE); // The catch-up wake after connecting.
    await pool.query(`NOTIFY ${JOB_CHANNEL}`);
    await sleep(100);
    const started = Date.now();
    await waker.wait(IDLE);
    assert.ok(Date.now() - started < 1000);
  } finally { await waker.close(); }
}));

test('closing ends an idle loop and its listener', { skip }, () => scratch(async (pool, url) => {
  const loop = startLoop(pool, url);
  await loop.idle();
  await loop.stop();
  await until(async () => !(await listeners(pool)).length, 'the listener to close');
  await enqueue(pool);
  await sleep(100);
  assert.equal(loop.claimed.length, 0);
}));

test('the worker process exits cleanly on SIGTERM', { skip }, () => scratch(async (pool, url) => {
  // Without SIE settings the model gate stays shut, so this process cannot claim anything.
  const child = spawn(process.execPath, [new URL('../worker/runtime/worker.ts', import.meta.url).pathname], {
    env: { NODE_ENV: 'test', PATH: process.env.PATH, DATABASE_URL: url, CREDENTIAL_ENCRYPTION_KEY: '0'.repeat(64) }, stdio: 'ignore'
  });
  const exit = once(child, 'exit');
  try {
    await until(async () => (await listeners(pool)).length, 'the worker to listen');
    child.kill('SIGTERM');
    assert.deepEqual(await Promise.race([exit, sleep(10000).then(() => 'still running')]), [0, null]);
  } finally { child.kill('SIGKILL'); }
}));
