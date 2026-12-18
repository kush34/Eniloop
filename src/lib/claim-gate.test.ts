import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { claimJob } from '../worker/runtime/worker.ts';
import { claimReplay } from '../worker/feedback/proposal-replay-worker.ts';
import { processOneGithubDelivery } from '../worker/github/github-events.ts';
import { DRAIN_LOCK_ID } from '../worker/runtime/shared.ts';

// Advisory locks are per database, so a scratch database keeps the drain lock from stalling the other test files.
test('no work is claimed while a scaler holds the drain lock', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  const name = `gate_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString() });
  try {
    await pool.query(readFileSync(new URL('../../src/worker/db/schema.sql', import.meta.url), 'utf8'));
    const run = (await pool.query<{ id: string }>("INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ('gate','u','o/r','{}',$1,'queued') RETURNING id::text", ['a'.repeat(40)])).rows[0].id;
    await pool.query('INSERT INTO jobs (run_id) VALUES ($1)', [run]);
    await pool.query("INSERT INTO regression_proposals (run_id,version,rule_title,rule_instructions) VALUES ($1,1,'Rule','Do it.')", [run]);
    await pool.query("INSERT INTO proposal_replay_requests (run_id,version,requested_by) VALUES ($1,1,'u')", [run]);
    await pool.query("INSERT INTO github_deliveries (delivery_id,payload) VALUES ($1,'{\"kind\":\"unknown\"}')", [randomUUID()]);

    const scaler = await pool.connect();
    try {
      await scaler.query('BEGIN');
      assert.equal((await scaler.query('SELECT pg_try_advisory_xact_lock($1) AS locked', [DRAIN_LOCK_ID])).rows[0].locked, true);
      assert.equal(await claimJob(pool), undefined);
      assert.equal(await claimReplay(pool), undefined);
      assert.equal(await processOneGithubDelivery(pool), false);
      await scaler.query('ROLLBACK');
    } finally {
      scaler.release(true);
    }

    assert.ok(await claimJob(pool));
    assert.ok(await claimReplay(pool));
    assert.equal(await processOneGithubDelivery(pool, async () => { throw new Error('offline'); }), true);

    // Claims in flight do not block each other, and a scaler cannot take the lock while one runs.
    const claim = await pool.connect();
    try {
      await claim.query('BEGIN');
      await claim.query('SELECT pg_try_advisory_xact_lock_shared($1)', [DRAIN_LOCK_ID]);
      assert.equal((await pool.query('SELECT pg_try_advisory_lock($1) AS locked', [DRAIN_LOCK_ID])).rows[0].locked, false);
      await claim.query('ROLLBACK');
    } finally {
      claim.release(true);
    }
  } finally {
    try {
      await pool.end();
      // A normal drop lets PostgreSQL finish closing the pool's connections.
      await admin.query(`DROP DATABASE ${name}`);
    } finally {
      await admin.end();
    }
  }
});
