import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import { agentMode, commandDecision } from '../runtime/agent-controls.ts';
import { listCliThreads, listWebChildren, queueWebMessage, readWebChild, receiveWebMessages, sendCliThread, spawnCliChild, spawnWebThread } from '../runtime/web-threads.ts';
import { claimJob, saveAgentHandoff } from '../runtime/worker.ts';
import type { Job, Pool } from '../runtime/shared.ts';

const database = process.env.TEST_DATABASE_URL;
test('web delegation is bounded, idempotent, fenced, and permission-capped', { skip: !database }, async () => {
  const pool = new pg.Pool({ connectionString: database });
  const run = await pool.query<{ id: string }>(`INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status)
    VALUES ($1,'web-delegation-test','owner/repo',$2,$3,'inspecting') RETURNING id::text`, [randomBytes(32).toString('hex'), JSON.stringify({ _eniloo_repository_id: 42, _eniloo_model: 'model' }), 'a'.repeat(40)]);
  const parentId = run.rows[0].id, lease = randomUUID();
  const machine = randomUUID(), otherMachine = randomUUID();
  const created: string[] = [];
  try {
    const job = await pool.query<{ id: string }>("INSERT INTO jobs (run_id,lease_token,lease_until) VALUES ($1,$2,now()+interval '5 minutes') RETURNING id::text", [parentId, lease]);
    await pool.query("INSERT INTO agent_run_controls (run_id,mode) VALUES ($1,'supervised')", [parentId]);
    const parent = { id: job.rows[0].id, run_id: parentId, lease_token: lease, requester: 'web-delegation-test', repository: 'owner/repo', base_sha: 'a'.repeat(40), issue_snapshot: { _eniloo_repository_id: 42, _eniloo_model: 'model' } } satisfies Pick<Job, 'id' | 'run_id' | 'lease_token' | 'requester' | 'repository' | 'base_sha' | 'issue_snapshot'>;
    const db = pool as unknown as Pool;
    await pool.query('INSERT INTO remote_machines (id,owner,secret_hash,name,snapshot) VALUES ($1,$2,$3,$4,$5),($6,$7,$3,$4,$5)', [machine, parent.requester, 'a'.repeat(64), 'Laptop', JSON.stringify({ project: '/repo', sessions: [{ id: 'abc12345', title: 'Task', mode: 'supervised' }] }), otherMachine, 'other-user']);
    assert.equal((await listCliThreads(db, parent)).length, 1);
    await sendCliThread(db, parent, 'send-1', machine, 'abc12345', 'Inspect tests');
    await sendCliThread(db, parent, 'send-1', machine, 'abc12345', 'Inspect tests');
    const commands = await pool.query<{ payload: { ceiling: string; messageId: string } }>('SELECT payload FROM remote_commands WHERE machine_id=$1', [machine]);
    assert.equal(commands.rows.length, 1);
    assert.equal(commands.rows[0].payload.ceiling, 'supervised');
    assert.match(commands.rows[0].payload.messageId, /^[a-f0-9]{64}$/);
    await assert.rejects(sendCliThread(db, parent, 'send-1', machine, 'abc12345', 'Changed'), /already used/);
    await assert.rejects(sendCliThread(db, parent, 'send-2', otherMachine, 'abc12345', 'No access'), /unavailable/);
    const first = await spawnWebThread(db, parent, 'call-1', 'Inspect README'); created.push(first);
    assert.equal(await spawnWebThread(db, parent, 'call-1', 'Inspect README'), first);
    await assert.rejects(spawnWebThread(db, parent, 'call-1', 'Different task'), /different task/);
    const more = await Promise.all([spawnWebThread(db, parent, 'call-2', 'Inspect tests'), spawnWebThread(db, parent, 'call-3', 'Inspect API')]); created.push(...more);
    await assert.rejects(spawnWebThread(db, parent, 'call-4', 'Extra'), /limit/);
    assert.equal((await readWebChild(db, parentId, first)).status, 'queued');
    await assert.rejects(readWebChild(db, parentId, '999999999'), /not a child/);
    const child = await pool.query<{ issue_snapshot: Job['issue_snapshot']; id: string }>('SELECT r.issue_snapshot,j.id::text FROM runs r JOIN jobs j ON j.run_id=r.id WHERE r.id=$1', [first]);
    assert.equal(child.rows[0].issue_snapshot._eniloo_parent_run, parentId);
    await pool.query("UPDATE agent_run_controls SET mode='auto' WHERE run_id=$1", [first]);
    assert.equal(await agentMode(db, first, child.rows[0].issue_snapshot), 'supervised');
    const messageKey = randomBytes(32).toString('hex');
    await queueWebMessage(db, first, parent.requester, 'Inspect the tests too', messageKey, parent);
    await queueWebMessage(db, first, parent.requester, 'Inspect the tests too', messageKey, parent);
    assert.equal((await pool.query('SELECT mode FROM agent_run_controls WHERE run_id=$1', [first])).rows[0].mode, 'supervised');
    await assert.rejects(queueWebMessage(db, first, 'other-user', 'Not allowed', randomBytes(32).toString('hex')), /unavailable/);
    const childLease = randomUUID();
    await pool.query("UPDATE jobs SET attempts=1,lease_token=$2,lease_until=now()+interval '5 minutes' WHERE run_id=$1", [first, childLease]);
    const childJob = { ...parent, id: child.rows[0].id, run_id: first, lease_token: childLease, issue_snapshot: child.rows[0].issue_snapshot };
    const received = await receiveWebMessages(db, childJob, 'turn-1');
    assert.deepEqual(received.map(item => item.content), ['Inspect the tests too']);
    assert.deepEqual(await receiveWebMessages(db, childJob, 'turn-1'), received);
    assert.deepEqual(await receiveWebMessages(db, childJob, 'turn-2'), []);
    await pool.query('UPDATE jobs SET attempts=2 WHERE run_id=$1', [first]);
    assert.deepEqual(await receiveWebMessages(db, childJob, 'turn-1'), received);
    await pool.query("UPDATE agent_run_controls SET mode='plan' WHERE run_id=$1", [parentId]);
    assert.equal(await agentMode(db, first, child.rows[0].issue_snapshot), 'plan');
    assert.equal(await commandDecision(db, { id: child.rows[0].id, run_id: first, lease_token: childLease, issue_snapshot: child.rows[0].issue_snapshot }, 'command', 'pwd'), 'skip');
    await assert.rejects(spawnWebThread(db, { ...parent, lease_token: randomUUID() }, 'call-5', 'No lease'), /no longer active/);
    assert.equal(await saveAgentHandoff(db, parent, { sandboxId: 'test-sandbox', checkpoint: { model: 'model', turn: 1, messages: [], maxCompletionTokens: 100 }, waitingForChild: true }), true);
    assert.equal(await claimJob(db, parentId), undefined);
  } finally {
    await pool.query('DELETE FROM remote_machines WHERE id=ANY($1::uuid[])', [[machine, otherMachine]]);
    await pool.query('DELETE FROM run_events WHERE run_id=ANY($1::bigint[])', [[parentId, ...created]]);
    await pool.query('DELETE FROM web_thread_delegations WHERE parent_run_id=$1', [parentId]);
    await pool.query('DELETE FROM jobs WHERE run_id=ANY($1::bigint[])', [[parentId, ...created]]);
    await pool.query('DELETE FROM runs WHERE id=ANY($1::bigint[])', [[parentId, ...created]]);
    await pool.end();
  }
});

test('cross-machine children share the budget and return durable results', { skip: !database }, async () => {
  const pool = new pg.Pool({ connectionString: database });
  const machine = randomUUID(), outsider = randomUUID(), lease = randomUUID();
  const run = await pool.query<{ id: string }>(`INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status)
    VALUES ($1,'cross-thread-test','owner/repo',$2,$3,'inspecting') RETURNING id::text`, [randomBytes(32).toString('hex'), JSON.stringify({ _eniloo_repository_id: 42 }), 'b'.repeat(40)]);
  const parentId = run.rows[0].id;
  try {
    const job = await pool.query<{ id: string }>("INSERT INTO jobs (run_id,lease_token,lease_until) VALUES ($1,$2,now()+interval '5 minutes') RETURNING id::text", [parentId, lease]);
    await pool.query("INSERT INTO agent_run_controls (run_id,mode) VALUES ($1,'supervised')", [parentId]);
    const parent = { id: job.rows[0].id, run_id: parentId, lease_token: lease, requester: 'cross-thread-test', repository: 'owner/repo', base_sha: 'b'.repeat(40), issue_snapshot: { _eniloo_repository_id: 42 } };
    await pool.query('INSERT INTO remote_machines (id,owner,secret_hash,name,snapshot) VALUES ($1,$2,$3,$4,$5),($6,$7,$3,$4,$5)', [machine, parent.requester, 'a'.repeat(64), 'Laptop', JSON.stringify({ sessions: [] }), outsider, 'other']);
    const db = pool as unknown as Pool;
    const child = await spawnCliChild(db, parent, 'remote-1', machine, 'Inspect the repo');
    assert.match(child, new RegExp(`^cli:${machine}:[a-f0-9]{8}$`));
    assert.equal(await spawnCliChild(db, parent, 'remote-1', machine, 'Inspect the repo'), child);
    await assert.rejects(spawnCliChild(db, parent, 'remote-1', machine, 'Different'), /different task/);
    await assert.rejects(spawnCliChild(db, parent, 'remote-2', outsider, 'Inspect'), /unavailable/);
    const queued = await pool.query<{ payload: { type: string; parentRunId: string; session: string } }>('SELECT payload FROM remote_commands WHERE machine_id=$1', [machine]);
    assert.equal(queued.rows.length, 1);
    assert.equal(queued.rows[0].payload.type, 'delegate');
    assert.equal(queued.rows[0].payload.parentRunId, parentId);
    const attempts = await Promise.allSettled([spawnWebThread(db, parent, 'web-2', 'Inspect tests'), spawnCliChild(db, parent, 'remote-3', machine, 'Inspect API'), spawnCliChild(db, parent, 'remote-4', machine, 'Extra')]);
    assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 2);
    assert.equal(attempts.filter(item => item.status === 'rejected').length, 1);
    await pool.query("UPDATE web_cli_delegations SET created_at=now()-interval '2 minutes' WHERE parent_run_id=$1 AND call_id<>'remote-1'", [parentId]);
    const timedOut = (await listWebChildren(db, parentId)).find(item => item.id !== child && item.id.startsWith('cli:'));
    assert.equal(timedOut?.status, 'failed');
    await pool.query("UPDATE web_cli_delegations SET status='completed',result='Found it' WHERE parent_run_id=$1 AND call_id='remote-1'", [parentId]);
    assert.deepEqual(await readWebChild(db, parentId, child), { status: 'completed', result: 'Found it', diff: '' });
    await pool.query("UPDATE remote_machines SET seen_at=now()-interval '1 minute' WHERE id=$1", [machine]);
    assert.deepEqual(await readWebChild(db, parentId, child), { status: 'completed', result: 'Found it', diff: '' });
    const disconnected = (await listWebChildren(db, parentId)).find(item => item.id !== child && item.id.startsWith('cli:'));
    if (disconnected) assert.equal(disconnected.status, 'failed');
    await assert.rejects(spawnCliChild(db, { ...parent, lease_token: randomUUID() }, 'bad', machine, 'Inspect'), /no longer active/);
  } finally {
    const children = await pool.query<{ id: string }>('SELECT child_run_id::text AS id FROM web_thread_delegations WHERE parent_run_id=$1', [parentId]);
    const ids = [parentId, ...children.rows.map(item => item.id)];
    await pool.query('DELETE FROM web_thread_delegations WHERE parent_run_id=$1', [parentId]);
    await pool.query('DELETE FROM jobs WHERE run_id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM runs WHERE id=ANY($1::bigint[])', [ids]);
    await pool.query('DELETE FROM remote_machines WHERE id=ANY($1::uuid[])', [[machine, outsider]]);
    await pool.end();
  }
});
