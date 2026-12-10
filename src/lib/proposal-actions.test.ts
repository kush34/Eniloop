import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import pg from 'pg';

const connectionString = process.env.TEST_DATABASE_URL;
test('proposal decisions require a current reproduced replay only for tests', { skip: !connectionString }, async () => {
  process.env.DATABASE_URL = connectionString;
  const { proposalAction } = await import('./proposal-actions.ts');
  const { claimReplay, processReplay } = await import('../worker/feedback/proposal-replay-worker.ts');
  const { loadRules } = await import('../worker/feedback/rules.ts');
  const db = new pg.Pool({ connectionString });
  const repo = { id: 1234, installation: 5678, name: 'test/repo' };
  const sha = 'a'.repeat(40), buggy = 'b'.repeat(40);
  try {
    await db.query(`INSERT INTO repository_connections (github_user_id,github_login,repository_id,repository_name,installation_id,credential,credential_expires_at) VALUES ('tester','tester',1234,'test/repo',5678,'x',now()+interval '1 hour')`);
    const ruleRun = (await db.query(`INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ('rule','tester','test/repo',$1,$2,'completed') RETURNING id`, [JSON.stringify({ _eniloo_repository_id: 1234 }), sha])).rows[0].id;
    await db.query(`INSERT INTO regression_proposals (run_id,version,rule_title,rule_instructions) VALUES ($1,1,'Test rule','Add tests.')`, [ruleRun]);
    await proposalAction('tester', repo, String(ruleRun), 1, 'approve', '');
    const rule = await db.query('SELECT enabled,source_run_id FROM approved_rules WHERE source_run_id=$1', [ruleRun]);
    assert.equal(rule.rows[0].enabled, true);
    assert.equal((await loadRules(db, repo.id))[0].instructions, 'Add tests.');
    await assert.rejects(proposalAction('tester', repo, String(ruleRun), 1, 'approve', ''), /already decided/);
    const run = (await db.query(`INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ('bug','tester','test/repo',$1,$2,'completed') RETURNING id`, [JSON.stringify({ _eniloo_repository_id: 1234, _eniloo_feedback: { commit: buggy } }), sha])).rows[0].id;
    const event = (await db.query("INSERT INTO run_events (run_id,attempt,kind,message) VALUES ($1,1,'diff','patch') RETURNING id", [run])).rows[0].id;
    await db.query(`INSERT INTO regression_proposals (run_id,version,rule_title,rule_instructions,test_path,test_code,test_command,expected_failure) VALUES ($1,1,'Bug rule','Fix bug.','test.js','code','node test.js','expected')`, [run]);
    await assert.rejects(proposalAction('tester', repo, String(run), 1, 'approve', ''), /Run a replay/);
    await db.query("INSERT INTO proposal_replays (run_id,version,result,buggy_ref,fixed_ref,requested_by) VALUES ($1,1,'reproduced',$2,$3,'tester')", [run, buggy, `${sha}+diff:${event}`]);
    await db.query("INSERT INTO run_events (run_id,attempt,kind,message) VALUES ($1,1,'diff','new patch')", [run]);
    await assert.rejects(proposalAction('tester', repo, String(run), 1, 'approve', ''), /out of date/);
    await proposalAction('tester', repo, String(run), 1, 'replay', '');
    await assert.rejects(proposalAction('tester', repo, String(run), 1, 'approve', ''), /queued replay/);
    const request = await claimReplay(db);
    assert.ok(request);
    await processReplay(db, request, async () => { throw new Error('Credentials unavailable'); });
    const failure = await db.query("SELECT result FROM proposal_replays WHERE run_id=$1 ORDER BY id DESC LIMIT 1", [run]);
    assert.equal(failure.rows[0].result, 'setup_failed');
    assert.equal(Number((await db.query('SELECT count(*) FROM proposal_replay_cases WHERE replay_id=(SELECT max(id) FROM proposal_replays WHERE run_id=$1)', [run])).rows[0].count), 2);
    await proposalAction('tester', repo, String(run), 1, 'replay', '');
    const second = await claimReplay(db);
    assert.ok(second);
    let checkedOut = '';
    await processReplay(db, second, async () => 'token', {
      create: async () => ({ commands: { run: async command => command === 'node test.js' ? { exitCode: checkedOut === buggy ? 1 : 0, stdout: 'test.js expected' } : { exitCode: 0, stdout: '' } }, files: { write: async () => {}, read: async () => '' }, kill: async () => {} }),
      checkout: async (_sandbox, _repo, commit) => { checkedOut = commit; return ''; }
    });
    assert.equal((await db.query('SELECT result FROM proposal_replays WHERE run_id=$1 ORDER BY id DESC LIMIT 1', [run])).rows[0].result, 'reproduced');
    await proposalAction('tester', repo, String(run), 1, 'approve', '');
    assert.equal((await db.query('SELECT decision FROM proposal_decisions WHERE run_id=$1', [run])).rows[0].decision, 'approved');
    const rejectedRun = (await db.query(`INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ('reject','tester','test/repo',$1,$2,'completed') RETURNING id`, [JSON.stringify({ _eniloo_repository_id: 1234 }), sha])).rows[0].id;
    await db.query("INSERT INTO regression_proposals (run_id,version,rule_title,rule_instructions) VALUES ($1,1,'Rule','Instruction')", [rejectedRun]);
    await assert.rejects(proposalAction('tester', repo, String(rejectedRun), 1, 'reject', ''), /reason/);
    await proposalAction('tester', repo, String(rejectedRun), 1, 'reject', 'Needs a better test');
    assert.equal((await db.query('SELECT reason FROM proposal_decisions WHERE run_id=$1', [rejectedRun])).rows[0].reason, 'Needs a better test');
  } finally { await db.end(); }
});
