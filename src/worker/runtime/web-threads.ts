import { createHash } from 'node:crypto';
import type { Job, Pool } from './shared.ts';
import { agentMode, type AgentMode } from './agent-controls.ts';

type Parent = Pick<Job, 'id' | 'run_id' | 'lease_token' | 'requester' | 'repository' | 'base_sha' | 'issue_snapshot'>;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** Fence each call to the parent lease and serialize the three-child budget. */
export async function spawnWebThread(pool: Pool, parent: Parent, callId: string, task: string): Promise<string> {
  if (!callId || callId.length > 200 || !task.trim() || task.length > 16000) throw new Error('Invalid thread task.');
  const hash = digest(task);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(`SELECT r.id FROM runs r JOIN jobs j ON j.run_id=r.id
      WHERE r.id=$1 AND r.requester=$2 AND r.status='inspecting' AND j.id=$3 AND j.lease_token=$4 AND j.lease_until > now() AND j.finished_at IS NULL FOR UPDATE OF r,j`, [parent.run_id, parent.requester, parent.id, parent.lease_token]);
    if (!locked.rowCount) throw new Error('Parent run is no longer active.');
    const previous = await client.query<{ child_run_id: string; task_hash: string }>('SELECT child_run_id::text, task_hash FROM web_thread_delegations WHERE parent_run_id=$1 AND call_id=$2', [parent.run_id, callId]);
    if (previous.rowCount) {
      if (previous.rows[0].task_hash !== hash) throw new Error('Thread call was already used for a different task.');
      await client.query('COMMIT');
      return previous.rows[0].child_run_id;
    }
    const parentOfParent = await client.query('SELECT 1 FROM web_thread_delegations WHERE child_run_id=$1', [parent.run_id]);
    if (parentOfParent.rowCount) throw new Error('Child threads cannot spawn more threads.');
    const count = await client.query<{ count: string }>('SELECT count(*)::text AS count FROM web_thread_delegations WHERE parent_run_id=$1', [parent.run_id]);
    if (Number(count.rows[0].count) >= 3) throw new Error('Thread limit reached for this run.');
    const controls = await client.query<{ mode: AgentMode }>('SELECT mode FROM agent_run_controls WHERE run_id=$1 FOR SHARE', [parent.run_id]);
    const mode = controls.rows[0]?.mode ?? 'auto';
    if (mode === 'plan') throw new Error('Thread spawning is unavailable in plan mode.');
    const issue = parent.issue_snapshot;
    const snapshot = { title: task.replace(/\s+/g, ' ').trim().slice(0, 120), body: task, _eniloo_prompt: task, _eniloo_direct_task: true, _eniloo_no_pr: true, _eniloo_agent_mode: mode, _eniloo_parent_run: String(parent.run_id), _eniloo_parent_ceiling: mode, _eniloo_model: issue._eniloo_model, _eniloo_repository_id: issue._eniloo_repository_id, _eniloo_installation_id: issue._eniloo_installation_id };
    const child = await client.query<{ id: string }>(`INSERT INTO runs (request_key, requester, repository, issue_number, issue_snapshot, base_sha)
      VALUES ($1,$2,$3,NULL,$4,$5) RETURNING id::text`, [digest(`web-thread:${parent.run_id}:${callId}`), parent.requester, parent.repository, JSON.stringify(snapshot), parent.base_sha]);
    const childId = child.rows[0].id;
    await client.query('INSERT INTO jobs (run_id) VALUES ($1)', [childId]);
    await client.query('INSERT INTO agent_run_controls (run_id,mode) VALUES ($1,$2)', [childId, mode]);
    await client.query('INSERT INTO web_thread_delegations (parent_run_id,call_id,child_run_id,task_hash,permission_ceiling) VALUES ($1,$2,$3,$4,$5)', [parent.run_id, callId, childId, hash, mode]);
    await client.query('COMMIT');
    return childId;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function readWebChild(pool: Pool, parentId: string | number, childId: string): Promise<{ status: string; result: string; diff: string }> {
  if (!/^[1-9]\d{0,17}$/.test(childId)) throw new Error('Invalid child thread.');
  const result = await pool.query<{ status: string; result: string | null; diff: string | null }>(`SELECT r.status,
    (SELECT message FROM run_events WHERE run_id=r.id AND kind IN ('agent','error') ORDER BY id DESC LIMIT 1) AS result,
    (SELECT message FROM run_events WHERE run_id=r.id AND kind='diff' ORDER BY id DESC LIMIT 1) AS diff
    FROM web_thread_delegations d JOIN runs r ON r.id=d.child_run_id WHERE d.parent_run_id=$1 AND d.child_run_id=$2`, [parentId, childId]);
  if (!result.rowCount) throw new Error('Thread is not a child of this run.');
  return { status: result.rows[0].status, result: (result.rows[0].result ?? '').slice(0, 12000), diff: (result.rows[0].diff ?? '').slice(0, 12000) };
}

export async function listWebChildren(pool: Pool, parentId: string | number) {
  const children = await pool.query<{ id: string }>('SELECT child_run_id::text AS id FROM web_thread_delegations WHERE parent_run_id=$1 ORDER BY child_run_id', [parentId]);
  return Promise.all(children.rows.map(async ({ id }) => ({ id, ...await readWebChild(pool, parentId, id) })));
}

/** The recipient lock bounds its queue and makes retried request keys idempotent. */
export async function queueWebMessage(pool: Pool, recipient: string, owner: string, content: string, requestKey: string, sender?: Parent, ceiling?: AgentMode): Promise<void> {
  if (!/^[1-9]\d{0,17}$/.test(recipient) || !content.trim() || content.length > 16000 || content.trim().startsWith('/') || !/^[a-f0-9]{64}$/.test(requestKey)) throw new Error('Invalid thread message.');
  const senderMode = sender ? await agentMode(pool, sender.run_id, sender.issue_snapshot) : ceiling;
  if (senderMode === 'plan') throw new Error('Thread messaging is unavailable in plan mode.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const target = await client.query<{ agent_mode: string | null }>(`SELECT issue_snapshot->>'_eniloo_agent_mode' AS agent_mode FROM runs
      WHERE id=$1 AND requester=$2 AND status IN ('queued','inspecting','awaiting_approval') FOR UPDATE`, [recipient, owner]);
    if (!target.rowCount) throw new Error('Thread is not active or is unavailable.');
    if (sender) {
      const relationship = await client.query(`SELECT 1 FROM web_thread_delegations d JOIN jobs j ON j.run_id=$1
        WHERE ((d.parent_run_id=$1 AND d.child_run_id=$2) OR (d.child_run_id=$1 AND d.parent_run_id=$2))
        AND j.id=$3 AND j.lease_token=$4 AND j.lease_until > now() AND j.finished_at IS NULL`, [sender.run_id, recipient, sender.id, sender.lease_token]);
      if (!relationship.rowCount) throw new Error('Target must be an active parent or child thread.');
    }
    if (senderMode === 'supervised' && !target.rows[0].agent_mode) throw new Error('Target does not support bounded agent messaging.');
    if (senderMode === 'supervised') await client.query("UPDATE agent_run_controls SET mode='supervised' WHERE run_id=$1 AND mode='auto'", [recipient]);
    const existing = await client.query<{ recipient_run_id: string; content: string }>('SELECT recipient_run_id::text,content FROM web_thread_inbox WHERE request_key=$1', [requestKey]);
    if (existing.rowCount) {
      if (existing.rows[0].recipient_run_id !== recipient || existing.rows[0].content !== content) throw new Error('Message request key was already used.');
      await client.query('COMMIT'); return;
    }
    const pending = await client.query<{ count: string }>('SELECT count(*)::text AS count FROM web_thread_inbox WHERE recipient_run_id=$1 AND delivered_attempt IS NULL', [recipient]);
    if (Number(pending.rows[0].count) >= 10) throw new Error('Thread message queue is full.');
    await client.query('INSERT INTO web_thread_inbox (recipient_run_id,sender_run_id,request_key,content) VALUES ($1,$2,$3,$4)', [recipient, sender?.run_id ?? null, requestKey, content]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function receiveWebMessages(pool: Pool, job: Parent, callId: string) {
  const result = await pool.query<{ id: string; sender: string | null; content: string }>(`WITH active AS (
    SELECT attempts FROM jobs WHERE id=$1 AND run_id=$2 AND lease_token=$3 AND lease_until > now() AND finished_at IS NULL
  ), selected AS (
    SELECT m.id FROM web_thread_inbox m, active WHERE m.recipient_run_id=$2
      AND (m.delivered_attempt IS NULL OR m.delivered_attempt < active.attempts OR (m.delivered_attempt=active.attempts AND m.delivery_call_id=$4))
    ORDER BY m.id FOR UPDATE OF m SKIP LOCKED LIMIT 10
  ) UPDATE web_thread_inbox m SET delivered_attempt=active.attempts, delivery_call_id=$4 FROM selected,active
    WHERE m.id=selected.id RETURNING m.id::text,m.sender_run_id::text AS sender,m.content`, [job.id, job.run_id, job.lease_token, callId]);
  return result.rows.sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0);
}

/** Send to one of the requester's connected CLI machines without exposing machine credentials. */
export async function sendCliThread(pool: Pool, sender: Parent, callId: string, machineId: string, sessionId: string, content: string) {
  if (!callId || callId.length > 200 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(machineId) || !/^[a-f0-9]{8}$/.test(sessionId) || !content.trim() || content.length > 16000 || content.trim().startsWith('/')) throw new Error('Invalid CLI thread message.');
  const ceiling = await agentMode(pool, sender.run_id, sender.issue_snapshot);
  if (ceiling === 'plan') throw new Error('Thread messaging is unavailable in plan mode.');
  const requestKey = digest(`web-to-cli:${sender.run_id}:${callId}`);
  const payload = { type: 'message', session: sessionId, text: content, ceiling, messageId: requestKey };
  const result = await pool.query(`INSERT INTO remote_commands (machine_id,payload,request_key)
    SELECT m.id,$4::jsonb,$5 FROM remote_machines m WHERE m.id=$1 AND m.owner=$2 AND m.seen_at > now() - interval '20 seconds'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(m.snapshot->'sessions')='array' THEN m.snapshot->'sessions' ELSE '[]'::jsonb END) s WHERE s->>'id'=$3)
      AND EXISTS (SELECT 1 FROM jobs j WHERE j.id=$6 AND j.run_id=$7 AND j.lease_token=$8 AND j.lease_until > now() AND j.finished_at IS NULL)
    ON CONFLICT (machine_id,request_key) WHERE request_key IS NOT NULL DO UPDATE SET request_key=EXCLUDED.request_key
      WHERE remote_commands.payload=EXCLUDED.payload RETURNING id`, [machineId, sender.requester, sessionId, JSON.stringify(payload), requestKey, sender.id, sender.run_id, sender.lease_token]);
  if (!result.rowCount) throw new Error('CLI thread is unavailable or the request key was already used.');
}

export async function listCliThreads(pool: Pool, sender: Parent) {
  const result = await pool.query<{ id: string; name: string; snapshot: { project?: unknown; sessions?: { id?: unknown; title?: unknown; mode?: unknown; activity?: unknown }[] } }>(`SELECT m.id::text,m.name,m.snapshot FROM remote_machines m
    WHERE m.owner=$1 AND m.seen_at > now() - interval '20 seconds'
      AND EXISTS (SELECT 1 FROM jobs j WHERE j.id=$2 AND j.run_id=$3 AND j.lease_token=$4 AND j.lease_until > now() AND j.finished_at IS NULL)
    ORDER BY m.seen_at DESC LIMIT 100`, [sender.requester, sender.id, sender.run_id, sender.lease_token]);
  return result.rows.map(machine => ({ machine_id: machine.id, machine_name: machine.name, project: typeof machine.snapshot.project === 'string' ? machine.snapshot.project : undefined,
    sessions: Array.isArray(machine.snapshot.sessions) ? machine.snapshot.sessions.filter(session => session && typeof session === 'object' && typeof session.id === 'string').slice(0, 30).map(session => ({ id: session.id, title: session.title, mode: session.mode, activity: session.activity })) : [] }));
}
