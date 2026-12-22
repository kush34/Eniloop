import { limit, threadTextLimit } from '../../../worker/limits.ts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { NextResponse, type NextRequest } from 'next/server';
import { cliIdentity } from '../../../lib/cli-sessions';
import { config, equal, getSession } from '../../../lib/github';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const digest = (secret: string) => createHash('sha256').update(secret).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const version = /^[a-f0-9]{32}$/;
/** Snapshot versions the caller already holds, keyed by machine id. */
const validHeld = (value: unknown): value is Record<string, string> => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length <= 100 && Object.entries(value).every(([id, held]) => uuid.test(id) && typeof held === 'string' && version.test(held));
// Callers that send no versions get the response they always did.
const machineRows = (rows: Record<string, unknown>[], held: unknown) => rows.map(({ snapshot, snapshotVersion, ...row }) => ({ ...row, ...(snapshot !== null && { snapshot }), ...(held !== undefined && { snapshotVersion }) }));
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers });

async function webOwner(request: NextRequest, csrf?: unknown) {
  const session = await getSession(request.cookies.get('eniloo')?.value);
  if (!session?.token || !session.userId || !session.csrf) return null;
  if (request.method !== 'GET' && (request.headers.get('origin') !== config().origin || !equal(csrf, session.csrf))) return null;
  return session.userId;
}

export async function GET(request: NextRequest) {
  try {
    const user = request.headers.has('authorization') ? (await cliIdentity(request))?.owner : await webOwner(request);
    if (!user) return reply({ error: 'Unauthorized' }, 401);
    const known = request.nextUrl.searchParams.get('known');
    const held: unknown = known === null ? undefined : Object.fromEntries(known.split(',').filter(Boolean).map(item => item.split(':')));
    if (held !== undefined && !validHeld(held)) return reply({ error: 'Invalid request.' }, 400);
    const rows = await pool.query(`SELECT id, name, device_id, snapshot_version AS "snapshotVersion", CASE WHEN $2::jsonb->>(id::text) = snapshot_version THEN NULL ELSE snapshot END AS snapshot, seen_at, seen_at > now() - interval '20 seconds' AS online, seen_at < now() - interval '30 days' AS shelved
      FROM remote_machines WHERE owner=$1 ORDER BY seen_at DESC LIMIT 100`, [user, JSON.stringify(held ?? {})]);
    const devices = await pool.query(`SELECT id, name, seen_at, seen_at > now() - interval '90 seconds' AS online, seen_at < now() - interval '30 days' AS shelved
      FROM machine_presence WHERE owner=$1 ORDER BY seen_at DESC LIMIT 100`, [user]);
    return reply({ machines: machineRows(rows.rows, held), devices: devices.rows, threadTextMaxChars: threadTextLimit() });
  } catch { return reply({ error: 'Unable to load remote machines.' }, 500); }
}

export async function POST(request: NextRequest) {
  try {
    if (Number(request.headers.get('content-length') || 0) > 1024 * 1024) return reply({ error: 'Request too large.' }, 413);
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 1024 * 1024) return reply({ error: 'Request too large.' }, 413);
    const body: Record<string, unknown> = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ error: 'Invalid request.' }, 400);
    if (body.action === 'poll' || body.action === 'disconnect' || body.action === 'exec-result') {
      if (typeof body.id !== 'string' || !uuid.test(body.id) || typeof body.secret !== 'string' || !/^[a-f0-9]{64}$/.test(body.secret)) return reply({ error: 'Invalid machine.' }, 400);
      const machine = await pool.query('SELECT id, owner, device_id, name FROM remote_machines WHERE id=$1 AND secret_hash=$2', [body.id, digest(body.secret)]);
      if (!machine.rowCount) return reply({ error: 'Machine not found.' }, 404);
      if (body.action === 'exec-result') {
        const result = body.result;
        if (typeof body.op !== 'string' || !/^\d{1,18}$/.test(body.op) || !result || typeof result !== 'object' || Array.isArray(result)) return reply({ error: 'Invalid result.' }, 400);
        const done = await pool.query("UPDATE machine_exec SET status='done', result=$3, updated_at=now() WHERE id=$2 AND machine_id=$1 AND status='running'", [body.id, body.op, JSON.stringify(result)]);
        return reply({ ok: done.rowCount === 1 });
      }
      if (body.action === 'disconnect') { await pool.query("UPDATE remote_machines SET seen_at=LEAST(seen_at, now() - interval '21 seconds'), snapshot='{}'::jsonb WHERE id=$1 AND secret_hash=$2", [body.id, digest(body.secret)]); return reply({ ok: true }); }
      // A heartbeat names the stored snapshot version instead of sending the snapshot again.
      const heartbeat = body.snapshot === undefined && typeof body.snapshotVersion === 'string' && version.test(body.snapshotVersion);
      if (!heartbeat && (!body.snapshot || typeof body.snapshot !== 'object' || Array.isArray(body.snapshot))) return reply({ error: 'Invalid snapshot.' }, 400);
      if (body.peers !== undefined && !validHeld(body.peers)) return reply({ error: 'Invalid request.' }, 400);
      const snapshot = body.snapshot as { sessions?: unknown; workflows?: unknown } | undefined;
      if (body.ack !== undefined && (typeof body.ack !== 'string' || !/^\d{1,18}$/.test(body.ack))) return reply({ error: 'Invalid acknowledgment.' }, 400);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Assigning the snapshot rewrites all of it, so only do that when it changed.
        const match = heartbeat ? 'snapshot_version=$3' : 'snapshot=$3::jsonb';
        const params = [body.id, digest(body.secret), heartbeat ? body.snapshotVersion : JSON.stringify(snapshot)];
        let updated = await client.query<{ snapshot_version: string }>(`UPDATE remote_machines SET seen_at=now() WHERE id=$1 AND secret_hash=$2 AND ${match} RETURNING snapshot_version`, params);
        if (!updated.rowCount && !heartbeat) updated = await client.query('UPDATE remote_machines SET seen_at=now(), snapshot=$3 WHERE id=$1 AND secret_hash=$2 RETURNING snapshot_version', params);
        if (!updated.rowCount) {
          await client.query('ROLLBACK');
          return heartbeat ? reply({ needSnapshot: true }) : reply({ error: 'Machine not found.' }, 404);
        }
        if (machine.rows[0].device_id) await client.query('INSERT INTO machine_presence (id, owner, name) VALUES ($1,$2,$3) ON CONFLICT (owner,id) DO UPDATE SET name=EXCLUDED.name, seen_at=now()', [machine.rows[0].device_id, machine.rows[0].owner, machine.rows[0].name]);
        if (body.ack) await client.query('DELETE FROM remote_commands WHERE machine_id=$1 AND id <= $2', [body.id, body.ack]);
        const commands = await client.query("SELECT id::text, payload FROM remote_commands WHERE machine_id=$1 AND (created_at > now() - interval '30 seconds' OR (payload->>'type' IN ('message','delegate') AND created_at > now() - interval '1 day')) ORDER BY id LIMIT 100", [body.id]);
        await client.query("DELETE FROM remote_commands WHERE machine_id=$1 AND created_at <= now() - interval '30 seconds' AND (COALESCE(payload->>'type','') NOT IN ('message','delegate') OR created_at <= now() - interval '1 day')", [body.id]);
        const peers = await client.query(`SELECT id, name, snapshot_version AS "snapshotVersion", CASE WHEN $3::jsonb->>(id::text) = snapshot_version THEN NULL ELSE snapshot END AS snapshot, true AS online
          FROM remote_machines WHERE owner=$1 AND id<>$2 AND seen_at > now() - interval '20 seconds' ORDER BY seen_at DESC LIMIT 100`, [machine.rows[0].owner, body.id, JSON.stringify(body.peers ?? {})]);
        const table = await client.query<{ available: boolean }>("SELECT to_regclass('public.web_cli_delegations') IS NOT NULL AS available");
        let parents: unknown[] = [];
        if (table.rows[0].available) {
          await client.query("UPDATE web_cli_delegations SET status='failed',result='The remote machine did not start the child within one minute.' WHERE machine_id=$1 AND status='queued' AND created_at < now() - interval '1 minute'", [body.id]);
          type Session = { id?: unknown; parentId?: unknown; busy?: unknown; activity?: unknown; entries?: { kind?: unknown; role?: unknown; text?: unknown }[] };
          let sessions: unknown = snapshot?.sessions;
          // A delegation can be newer than the last full snapshot, so a heartbeat reads its sessions from the stored one.
          if (heartbeat && (await client.query("SELECT 1 FROM web_cli_delegations WHERE machine_id=$1 AND status IN ('queued','running') LIMIT 1", [body.id])).rowCount) {
            sessions = (await client.query(`SELECT jsonb_agg(s.value ORDER BY s.position) AS sessions FROM remote_machines m
              CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.snapshot->'sessions')='array' THEN m.snapshot->'sessions' ELSE '[]'::jsonb END) WITH ORDINALITY s(value, position)
              WHERE m.id=$1 AND s.position <= 30 AND s.value->>'id' IN (SELECT session_id FROM web_cli_delegations WHERE machine_id=$1 AND status IN ('queued','running'))`, [body.id])).rows[0].sessions;
          }
          for (const session of Array.isArray(sessions) ? (sessions as Session[]).slice(0, 30) : []) {
            if (!session || typeof session.id !== 'string' || typeof session.parentId !== 'string' || !/^web:[1-9]\d{0,17}$/.test(session.parentId) || typeof session.busy !== 'boolean') continue;
            const entries = Array.isArray(session.entries) ? session.entries : [];
            const answer = [...entries].reverse().find(entry => entry && entry.kind === 'message' && entry.role === 'assistant' && typeof entry.text === 'string');
            const status = session.busy ? 'running' : session.activity === 'Cancelled' ? 'stopped' : session.activity === 'Error' ? 'failed' : session.activity === 'Done' ? 'completed' : 'queued';
            const text = typeof answer?.text === 'string' ? answer.text.slice(0, limit('ENILOO_CHILD_RESULT_MAX_CHARS', 12000)) : status === 'failed' ? 'Remote child failed; inspect its session for details.' : '';
            await client.query("UPDATE web_cli_delegations SET status=$4,result=$5 WHERE machine_id=$1 AND session_id=$2 AND parent_run_id=$3 AND status IN ('queued','running')", [body.id, session.id, session.parentId.slice(4), status, text]);
          }
          const rows = await client.query(`SELECT d.session_id,d.parent_run_id::text AS parent_id,r.status,COALESCE(c.mode,'auto') AS mode,r.issue_snapshot->>'_eniloo_repository_id' AS repository_id
            FROM web_cli_delegations d JOIN runs r ON r.id=d.parent_run_id LEFT JOIN agent_run_controls c ON c.run_id=r.id
            WHERE d.machine_id=$1 AND r.requester=$2 AND d.status IN ('queued','running')`, [body.id, machine.rows[0].owner]);
          parents = rows.rows;
        }
        // Workflow operations are only handed to a CLI that opted in, and only while they are fresh.
        let exec: { id: string; box: string; op: unknown }[] = [];
        const execTable = await client.query<{ available: boolean }>("SELECT to_regclass('public.machine_exec') IS NOT NULL AS available");
        let workflows = snapshot?.workflows === true;
        // Reading the stored flag loads the whole snapshot, so a heartbeat only does it when work is waiting.
        if (heartbeat && execTable.rows[0].available && (await client.query("SELECT 1 FROM machine_exec WHERE machine_id=$1 AND status='pending' AND created_at > now() - interval '10 minutes' LIMIT 1", [body.id])).rowCount) {
          workflows = (await client.query("SELECT 1 FROM remote_machines WHERE id=$1 AND snapshot->'workflows'='true'::jsonb", [body.id])).rowCount === 1;
        }
        if (execTable.rows[0].available && workflows) {
          const claimed = await client.query<{ id: string; box: string; op: unknown }>(`UPDATE machine_exec SET status='running', updated_at=now() WHERE id IN (
            SELECT id FROM machine_exec WHERE machine_id=$1 AND status='pending' AND created_at > now() - interval '10 minutes' ORDER BY id LIMIT 4 FOR UPDATE SKIP LOCKED)
            RETURNING id::text, box, op`, [body.id]);
          exec = claimed.rows.sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)));
        }
        await client.query('COMMIT');
        return reply({ commands: commands.rows, machines: machineRows(peers.rows, body.peers), parents, exec, snapshotVersion: updated.rows[0].snapshot_version });
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
    if (body.action === 'revoke' || body.action === 'remove') {
      const user = await webOwner(request, body.csrf);
      if (!user || request.headers.has('authorization')) return reply({ error: 'Unauthorized' }, 401);
      if (typeof body.id !== 'string' || !uuid.test(body.id) || typeof body.legacy !== 'boolean') return reply({ error: 'Invalid machine.' }, 400);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const params = [user, body.id];
        const target = body.legacy ? 'id=$2 AND device_id IS NULL' : 'device_id=$2';
        if (body.action === 'remove') {
          // Keep heartbeats and reconnects from changing the machine while checking and removing it.
          if (!body.legacy) await client.query('SELECT 1 FROM cli_sessions WHERE owner=$1 AND device_id=$2 FOR UPDATE', params);
          const connections = await client.query<{ online: boolean }>(`SELECT seen_at > now() - interval '20 seconds' AS online
            FROM remote_machines WHERE owner=$1 AND ${target} FOR UPDATE`, params);
          const presence = body.legacy ? null : await client.query("SELECT 1 FROM machine_presence WHERE owner=$1 AND id=$2 AND seen_at > now() - interval '90 seconds'", params);
          if (connections.rows.some(connection => connection.online) || presence?.rowCount) {
            await client.query('ROLLBACK');
            return reply({ error: 'This machine is online. Disconnect it before removing it.' }, 409);
          }
        } else if (!body.legacy) {
          await client.query('DELETE FROM cli_sessions WHERE owner=$1 AND device_id=$2', params);
        }
        await client.query(`DELETE FROM remote_machines WHERE owner=$1 AND ${target}`, params);
        if (!body.legacy) await client.query('DELETE FROM machine_presence WHERE owner=$1 AND id=$2', params);
        await client.query('COMMIT');
        return reply({ ok: true });
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
    const cli = request.headers.has('authorization') ? await cliIdentity(request) : null;
    const user = request.headers.has('authorization') ? cli?.owner : await webOwner(request, body.csrf);
    if (!user) return reply({ error: 'Unauthorized' }, 401);
    if (body.action === 'heartbeat') {
      if (typeof body.id !== 'string' || !uuid.test(body.id) || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 200) return reply({ error: 'Invalid machine.' }, 400);
      if (!cli || body.id.toLowerCase() !== cli.device_id) return reply({ error: 'Sign in again on this machine with eniloop login.' }, 401);
      const updated = await pool.query(`INSERT INTO machine_presence (id, owner, name)
        SELECT device_id, owner, $2 FROM cli_sessions WHERE token_hash=$1 FOR SHARE
        ON CONFLICT (owner,id) DO UPDATE SET name=EXCLUDED.name, seen_at=now()`, [cli.hash, body.name.trim()]);
      return updated.rowCount ? reply({ ok: true }) : reply({ error: 'CLI sign-in was revoked. Run eniloop login again.' }, 401);
    }
    if (body.action === 'register') {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 200) return reply({ error: 'Invalid name.' }, 400);
      if (!cli || typeof body.deviceId !== 'string' || body.deviceId.toLowerCase() !== cli.device_id) return reply({ error: 'Sign in again on this machine with eniloop login.' }, 401);
      const id = randomUUID(), secret = randomBytes(32).toString('hex');
      const created = await pool.query(`INSERT INTO remote_machines (id, owner, secret_hash, name, device_id)
        SELECT $2, owner, $3, $4, device_id FROM cli_sessions WHERE token_hash=$1 FOR SHARE`, [cli.hash, id, digest(secret), body.name.trim()]);
      return created.rowCount ? reply({ id, secret }) : reply({ error: 'CLI sign-in was revoked. Run eniloop login again.' }, 401);
    }
    if (body.action === 'command') {
      if (typeof body.id !== 'string' || !uuid.test(body.id) || !body.command || typeof body.command !== 'object' || Array.isArray(body.command)) return reply({ error: 'Invalid command.' }, 400);
      const command = body.command as Record<string, unknown>;
      if (command.type === 'new' && ((command.model !== undefined && (typeof command.model !== 'string' || !command.model.trim() || command.model.length > 300)) || (command.project !== undefined && (typeof command.project !== 'string' || !command.project || command.project.length > 4096 || command.project.includes('\0'))))) return reply({ error: 'Invalid command.' }, 400);
      if (command.type === 'message' && ((command.ceiling !== undefined && !['auto', 'supervised'].includes(String(command.ceiling))) || (command.messageId !== undefined && (typeof command.messageId !== 'string' || !/^[a-f0-9]{64}$/.test(command.messageId))))) return reply({ error: 'Invalid command.' }, 400);
      if (command.type === 'new' && ((command.session !== undefined && (typeof command.session !== 'string' || !/^[a-f0-9]{8}$/.test(command.session))) || (command.text !== undefined && (typeof command.session !== 'string' || typeof command.text !== 'string' || !command.text.trim() || command.text.trim().startsWith('/') || command.text.length > threadTextLimit())))) return reply({ error: 'Invalid command.' }, 400);
      if (!['new', 'input', 'message', 'cancel', 'mode', 'model', 'update'].includes(String(command.type)) || (command.type === 'update' && Object.keys(command).length !== 1) || (!['new', 'update'].includes(String(command.type)) && (typeof command.session !== 'string' || !/^[a-f0-9]{8}$/.test(command.session))) || (['input', 'message'].includes(String(command.type)) && (typeof command.text !== 'string' || !command.text.trim() || command.text.length > threadTextLimit() || command.text.trim().startsWith('/'))) || (['input', 'cancel'].includes(String(command.type)) && (typeof command.expected !== 'string' || !uuid.test(command.expected))) || (command.type === 'model' && (typeof command.model !== 'string' || !command.model.trim() || command.model.length > 300)) || (command.type === 'mode' && !['supervised', 'plan', 'auto'].includes(String(command.mode)))) return reply({ error: 'Invalid command.' }, 400);
      const result = await pool.query(`INSERT INTO remote_commands (machine_id, payload)
        SELECT id, $3 FROM remote_machines WHERE id=$1 AND owner=$2 AND seen_at > now() - interval '20 seconds' RETURNING id::text`, [body.id, user, JSON.stringify(command)]);
      if (!result.rowCount) return reply({ error: 'Machine is offline or unavailable.' }, 404);
      return reply({ id: result.rows[0].id });
    }
    return reply({ error: 'Unknown action.' }, 400);
  } catch { return reply({ error: 'Remote control request failed.' }, 500); }
}
