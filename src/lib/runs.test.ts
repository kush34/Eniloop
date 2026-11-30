import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';
import { snapshotIssue } from './github.ts';
import { enqueueRun } from './runs.ts';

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
    const rows = await pool.query('SELECT runs.base_sha, count(jobs.id)::int AS jobs FROM runs JOIN jobs ON jobs.run_id=runs.id GROUP BY runs.id');
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].base_sha, 'a'.repeat(40));
    assert.equal(rows.rows[0].jobs, 1);
    await assert.rejects(enqueueRun('42', { ...repo, id: 8 }, { number: 5 }, 'a'.repeat(40), 'other'), /changed/);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM runs')).rows[0].n, 1);
  } finally { await pool.end(); }
});
