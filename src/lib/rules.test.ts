import { strict as assert } from 'node:assert';
import { randomInt, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { addManualRule, getApprovedRules, setRuleEnabled } from './rules.ts';

test('approved versions are repository-scoped and only the current version can change enablement', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const user = randomUUID();
  const repo = { id: randomInt(1, 1_000_000_000), name: 'test/rules', installation: 1 };
  let runId: string | undefined;

  try {
    const { rows: [run] } = await pool.query(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1, $1, $2, 1, '{}', $3) RETURNING id`, [user, repo.name, 'a'.repeat(40)]);
    runId = run.id;
    await pool.query(`INSERT INTO repository_connections (github_user_id, github_login, repository_id, repository_name,
      installation_id, credential, credential_expires_at) VALUES ($1, 'test', $2, $3, $4, 'test', now() + interval '1 hour')`,
    [user, repo.id, repo.name, repo.installation]);

    const { rows: [old, current, other] } = await pool.query(`INSERT INTO approved_rules (repository_id, rule_key, version,
      title, instructions, trigger, source_run_id, replay_summary, approved_by, approved_at)
      VALUES ($1, 'navigation', 1, 'Older rule', 'Check state', 'Routing', $3, 'Passed replay', 'maintainer', now()),
             ($1, 'navigation', 2, 'Current rule', 'Check state', 'Routing', $3, 'Passed replay', 'maintainer', now()),
             ($2, 'navigation', 1, 'Other repository', 'Check state', 'Routing', $3, 'Passed replay', 'maintainer', now()) RETURNING id`,
    [repo.id, repo.id + 1, runId]);

    const [rule, ...extra] = await getApprovedRules(repo.id);
    assert.equal(extra.length, 0);
    assert.equal(rule.id, current.id);
    assert.deepEqual(rule.earlier_approvals.map(approval => approval.version), [1]);
    assert.equal(await setRuleEnabled(user, repo, old.id, true, 0), undefined);
    assert.equal(await setRuleEnabled(user, repo, other.id, true, 0), undefined);
    assert.equal(await setRuleEnabled('another-user', repo, current.id, true, 0), undefined);

    const changes = await Promise.all([
      setRuleEnabled(user, repo, current.id, true, 0),
      setRuleEnabled(user, repo, current.id, true, 0),
    ]);
    assert.deepEqual(changes.filter(Boolean), [{ enabled: true, activation_revision: 1 }]);
    assert.equal(await setRuleEnabled(user, repo, current.id, false, 0), undefined);
    assert.equal((await getApprovedRules(repo.id))[0].enabled, true);
    assert.deepEqual(await setRuleEnabled(user, repo, current.id, false, 1), { enabled: false, activation_revision: 2 });

    const { rows: events } = await pool.query('SELECT actor, enabled, revision FROM rule_activation_events WHERE rule_id=$1 ORDER BY revision', [current.id]);
    assert.deepEqual(events, [{ actor: user, enabled: true, revision: 1 }, { actor: user, enabled: false, revision: 2 }]);
  } finally {
    if (runId) {
      await pool.query('DELETE FROM rule_activation_events WHERE rule_id IN (SELECT id FROM approved_rules WHERE source_run_id=$1)', [runId]);
      await pool.query('DELETE FROM approved_rules WHERE source_run_id=$1', [runId]);
      await pool.query('DELETE FROM runs WHERE id=$1', [runId]);
    }
    await pool.query('DELETE FROM repository_connections WHERE github_user_id=$1', [user]);
    await pool.end();
  }
});

test('maintainers can add a disabled rule without a replay and safely retry the save', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const user = randomUUID();
  const repo = { id: randomInt(1, 1_000_000_000), name: 'test/manual-rules', installation: 1 };
  const rule = { id: randomUUID(), title: 'Check documentation', trigger: 'Public API changes', instructions: 'Update the examples.' };
  try {
    assert.equal(await addManualRule(user, repo, rule), undefined);
    await pool.query(`INSERT INTO repository_connections (github_user_id, github_login, repository_id, repository_name,
      installation_id, credential, credential_expires_at) VALUES ($1, 'test', $2, $3, $4, 'test', now() + interval '1 hour')`,
    [user, repo.id, repo.name, repo.installation]);

    const [first, retry] = await Promise.all([addManualRule(user, repo, rule), addManualRule(user, repo, rule)]);
    assert(first);
    assert.deepEqual(first, retry);
    assert.equal(first.source_run_id, null);
    assert.equal(first.replay_summary, null);
    assert.equal(first.enabled, false);
    assert.equal(first.approved_by, user);
    assert.equal(await addManualRule(user, repo, { ...rule, title: 'Changed title' }), undefined);
    assert.deepEqual(await getApprovedRules(repo.id), [first]);
    assert.deepEqual(await setRuleEnabled(user, repo, first.id, true, 0), { enabled: true, activation_revision: 1 });
  } finally {
    await pool.query('DELETE FROM rule_activation_events WHERE rule_id=$1', [rule.id]);
    await pool.query('DELETE FROM approved_rules WHERE id=$1', [rule.id]);
    await pool.query('DELETE FROM repository_connections WHERE github_user_id=$1', [user]);
    await pool.end();
  }
});
