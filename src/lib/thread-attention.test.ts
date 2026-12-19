import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const database = process.env.TEST_DATABASE_URL;
test('thread lists include the latest assistant reply and run update', { skip: !database }, async () => {
  process.env.DATABASE_URL = database;
  const { getChats } = await import('./thread-chat.ts');
  const { getThreadRuns } = await import('./runs.ts');
  const pool = new pg.Pool({ connectionString: database });
  const user = 'attention-test-user', repo = { id: 987, installation: 1, name: 'attention/test' };
  let chatId = '', runId = '';
  try {
    chatId = (await pool.query("INSERT INTO chats (requester, repository, repository_id, model, title, prompt) VALUES ($1,$2,$3,'model','Chat','Hi') RETURNING id::text", [user, repo.name, repo.id])).rows[0].id;
    runId = (await pool.query("INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha) VALUES ($1,$2,$3,$4,$5) RETURNING id::text", [`attention-${Date.now()}`, user, repo.name, { title: 'Task', _eniloo_repository_id: String(repo.id) }, 'a'.repeat(40)])).rows[0].id;
    assert.equal((await getChats(user, repo))[0].last_reply_id, null);
    assert.equal((await getThreadRuns(user, repo))[0].last_reply_id, null);
    const chatReply = (await pool.query("INSERT INTO thread_messages (chat_id, author, role, content) VALUES ($1,$2,'assistant','Hello') RETURNING id::text", [chatId, user])).rows[0].id;
    const runReply = (await pool.query("INSERT INTO thread_messages (run_id, author, role, content) VALUES ($1,$2,'assistant','Done') RETURNING id::text", [runId, user])).rows[0].id;
    await pool.query("INSERT INTO run_events (run_id, attempt, kind, message) VALUES ($1,1,'pull_request',$2), ($1,2,'pull_request',$3)",
      [runId, 'https://github.com/attention/test/pull/70', 'https://github.com/attention/test/pull/71']);
    assert.equal((await getChats(user, repo))[0].last_reply_id, chatReply);
    const run = (await getThreadRuns(user, repo))[0];
    assert.equal(run.last_reply_id, runReply);
    assert.equal(run.has_pull_request, true);
    assert.equal(run.pull_request_number, '71');
    assert.ok(run.updated_at instanceof Date);
  } finally {
    if (chatId || runId) await pool.query('DELETE FROM thread_messages WHERE chat_id=$1 OR run_id=$2', [chatId || null, runId || null]);
    if (chatId) await pool.query('DELETE FROM chats WHERE id=$1', [chatId]);
    if (runId) {
      await pool.query('DELETE FROM run_events WHERE run_id=$1', [runId]);
      await pool.query('DELETE FROM runs WHERE id=$1', [runId]);
    }
    await pool.end();
  }
});

test('runs and chats list across accessible projects only', { skip: !database }, async () => {
  process.env.DATABASE_URL = database;
  const { getChats } = await import('./thread-chat.ts');
  const { attentionRunIds, getThreadRuns, runRepository } = await import('./runs.ts');
  const pool = new pg.Pool({ connectionString: database });
  const user = 'projects-test-user';
  const [one, two, hidden] = [1, 2, 3].map(n => ({ id: 880 + n, installation: n, name: `projects/repo-${n}` }));
  try {
    const ids: string[] = [];
    for (const repo of [one, two, hidden]) {
      ids.push((await pool.query("INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha, status) VALUES ($1,$2,$3,$4,$5,'failed') RETURNING id::text", [`projects-${repo.id}-${Date.now()}`, user, repo.name, { title: 'Task', _eniloo_repository_id: String(repo.id) }, 'a'.repeat(40)])).rows[0].id);
      await pool.query("INSERT INTO chats (requester, repository, repository_id, model, title, prompt) VALUES ($1,$2,$3,'model','Chat','Hi')", [user, repo.name, repo.id]);
    }
    const available = [one, two];
    assert.deepEqual((await getThreadRuns(user, available)).map(run => run.repository).sort(), [one.name, two.name]);
    assert.deepEqual((await getChats(user, available)).map(chat => chat.repository).sort(), [one.name, two.name]);
    assert.deepEqual((await attentionRunIds(user, available)).sort(), [`${user}:${one.id}:${ids[0]}`, `${user}:${two.id}:${ids[1]}`].sort());
    assert.equal((await runRepository(ids[1], available))?.repository.id, two.id);
    assert.equal(await runRepository(ids[2], available), undefined);
  } finally {
    await pool.query('DELETE FROM chats WHERE requester=$1', [user]);
    await pool.query('DELETE FROM runs WHERE requester=$1', [user]);
    await pool.end();
  }
});
