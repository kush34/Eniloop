import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { appendEvents, eventsCursor } from './run-events.ts';
import { isOlderRead } from './view-cache.ts';

const events = (...ids: string[]) => ids.map(id => ({ id }));
const ids = (list: { id: string }[]) => list.map(event => event.id);

test('the cursor is the last held event, and absent without cached events', () => {
  assert.deepEqual(eventsCursor(events('4', '9')), { after: '9', have: 2 });
  assert.equal(eventsCursor([]), undefined);
  assert.equal(eventsCursor(undefined), undefined);
});

test('new events are appended in numeric order without duplicates', () => {
  const held = events('8', '9');
  assert.equal(appendEvents(held, []), held);
  assert.deepEqual(ids(appendEvents(held, events('10', '11'))), ['8', '9', '10', '11']);
  // A late response repeats events that are already held.
  assert.deepEqual(ids(appendEvents(events('8', '9', '10', '11'), events('9', '10'))), ['8', '9', '10', '11']);
});

test('a response to an older request does not replace a newer one', () => {
  const at = (readAt: number) => ({ revision: 0, readAt });
  assert.equal(isOlderRead(at(1), at(2)), true);
  assert.equal(isOlderRead(at(3), at(2)), false);
  assert.equal(isOlderRead(at(1), undefined), false);
});

const database = process.env.TEST_DATABASE_URL;
test('a cursor returns only later events and falls back to all when events are missing', { skip: !database }, async () => {
  if (database !== process.env.DATABASE_URL) throw new Error('The test and application database must match.');
  const { getRuns, getThreadRun } = await import('./runs.ts');
  const pool = new pg.Pool({ connectionString: database });
  const user = randomUUID(), repo = { id: 654, installation: 1, name: 'delta/test' };
  const url = 'https://github.com/delta/test/pull/1';
  let run = '';
  const add = async (kind: string, message: string) => (await pool.query<{ id: string }>('INSERT INTO run_events (run_id, attempt, kind, message) VALUES ($1,1,$2,$3) RETURNING id::text', [run, kind, message])).rows[0].id;
  try {
    run = (await pool.query("INSERT INTO runs (request_key, requester, repository, issue_snapshot, base_sha) VALUES ($1,$2,$3,$4,$5) RETURNING id::text",
      [randomUUID(), user, repo.name, { _eniloo_repository_id: String(repo.id) }, 'a'.repeat(40)])).rows[0].id;
    const first = await add('approval', 'one'), second = await add('pull_request', url);

    const full = await getThreadRun(user, repo, run);
    assert.deepEqual(ids(full.events), [first, second]);
    assert.equal(full.events_after, null);

    const unchanged = await getThreadRun(user, repo, run, { after: second, have: 2 });
    assert.deepEqual(unchanged.events, []);
    assert.equal(unchanged.events_after, second);
    assert.equal(unchanged.pull_request_url, url);

    const third = await add('progress', 'three');
    assert.deepEqual(ids((await getThreadRun(user, repo, run, { after: second, have: 2 })).events), [third]);

    // The browser saw the third event but not the second, which committed later.
    const missed = await getThreadRun(user, repo, run, { after: third, have: 2 });
    assert.deepEqual(ids(missed.events), [first, second, third]);
    assert.equal(missed.events_after, null);

    // Access rules are the same with a cursor.
    const cursor = { after: second, have: 2 };
    assert.equal(await getThreadRun('another-user', repo, run, cursor), undefined);
    assert.deepEqual(await getRuns('another-user', repo.name, undefined, cursor), []);
    assert.deepEqual(ids((await getRuns('reviewer', repo.name, { id: run, repositoryId: repo.id }, cursor))[0].events), [third]);
  } finally {
    if (run) {
      await pool.query('DELETE FROM run_events WHERE run_id=$1', [run]);
      await pool.query('DELETE FROM runs WHERE id=$1', [run]);
    }
    await pool.end();
  }
});
