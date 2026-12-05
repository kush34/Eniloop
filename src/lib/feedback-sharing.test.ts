import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';

const connectionString = process.env.TEST_DATABASE_URL;
test('shared feedback is repository-scoped and visible to the run owner and submitter', { skip: !connectionString }, async () => {
  process.env.DATABASE_URL = connectionString;
  const { feedbackSource, getRuns } = await import('./runs.ts');
  const db = new pg.Pool({ connectionString });
  const repo = { id: 4321, installation: 9, name: 'sharing/repo' };
  try {
    const source = (await db.query(`INSERT INTO runs (request_key,requester,repository,issue_number,issue_snapshot,base_sha,status) VALUES ('sharing-source','owner',$1,2,$2,$3,'completed') RETURNING id`, [repo.name, JSON.stringify({ _eniloo_repository_id: repo.id, _eniloo_workflow: { name: 'Saved workflow' }, title: 'Button' }), 'a'.repeat(40)])).rows[0].id;
    assert.equal((await feedbackSource(repo, String(source)))?.title, 'Button');
    assert.equal(await feedbackSource({ ...repo, id: 99 }, String(source)), undefined);
    const followup = (await db.query(`INSERT INTO runs (request_key,requester,repository,issue_number,issue_snapshot,base_sha,status) VALUES ('sharing-followup','colleague',$1,2,$2,$3,'queued') RETURNING id`, [repo.name, JSON.stringify({ _eniloo_repository_id: repo.id, _eniloo_feedback: { run: String(source), notes: 'Move the button', author: 'Designer', submitted_by: 'colleague' } }), 'a'.repeat(40)])).rows[0].id;
    const owner = await getRuns('owner', repo.name);
    const item = owner.find(run => run.id === String(followup));
    assert.equal(item?.feedback_author, 'Designer');
    assert.equal(item?.feedback_submitted_by, 'colleague');
    assert.ok((await getRuns('colleague', repo.name)).some(run => run.id === String(followup)));
    assert.ok(!(await getRuns('unrelated', repo.name)).some(run => run.id === String(followup)));
  } finally { await db.end(); }
});
