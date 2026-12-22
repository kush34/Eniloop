import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import pg from 'pg';

// Run against a disposable database containing schema.sql.
test('remote relay isolates owners and acknowledges commands', async t => {
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://github.com/login/oauth/access_token') {
      const { device_code } = JSON.parse(String(init?.body));
      return Response.json({ access_token: device_code });
    }
    if (String(url) === 'https://api.github.com/user') {
      const other = new Headers(init?.headers).get('authorization') === 'Bearer other';
      return Response.json({ id: other ? 2 : 1, login: other ? 'other' : 'owner' });
    }
    const data = JSON.parse(String(init?.body)) as { access_token: string };
    return data.access_token === 'invalid' ? new Response('', { status: 401 }) : Response.json({ user: { id: data.access_token === 'other' ? 2 : 1 } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const { GET, POST } = await import('./route.ts');
  const cliRoute = await import('../cli/route.ts');
  const { putSession, deleteSession } = await import('../../../lib/github.ts');
  await putSession('test-cookie', { expires: Date.now() + 600000, token: 'test', userId: '1', csrf: 'csrf-test' });
  await putSession('other-cookie', { expires: Date.now() + 600000, token: 'test', userId: '2', csrf: 'csrf-test' });
  t.after(async () => { await deleteSession('test-cookie'); await deleteSession('other-cookie'); });
  const signIn = async (token: string, deviceId: string) => {
    const response = await cliRoute.POST(new NextRequest('http://localhost:3000/api/cli', {
      method: 'POST', body: JSON.stringify({ deviceId, deviceCode: token, name: 'Physical machine' }),
    }));
    assert.equal(response.status, 200);
    const { cliSession } = await response.json();
    assert.match(cliSession, /^[0-9a-f]{64}$/);
    return cliSession as string;
  };
  const deviceId = crypto.randomUUID(), peerDevice = crypto.randomUUID(), otherDevice = crypto.randomUUID();
  const presenceDb = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  t.after(async () => {
    const ids = [deviceId, peerDevice, otherDevice];
    try {
      await presenceDb.query('DELETE FROM remote_machines WHERE device_id=ANY($1)', [ids]);
      await presenceDb.query('DELETE FROM machine_presence WHERE id=ANY($1)', [ids]);
      await presenceDb.query('DELETE FROM cli_sessions WHERE device_id=ANY($1)', [ids]);
    } finally { await presenceDb.end(); }
  });
  const ownerSession = await signIn('owner', deviceId);
  const peerSession = await signIn('owner', peerDevice);
  const otherSession = await signIn('other', otherDevice);
  const cliHeaders = (token: string, session = token === 'other' ? otherSession : ownerSession) => ({ Authorization: `Bearer ${token}`, 'X-Eniloop-Cli-Session': session });
  const get = (token: string, session?: string) => GET(new NextRequest('http://localhost:3000/api/remote', { headers: cliHeaders(token, session) }));
  const post = (body: object, token?: string, session?: string) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? cliHeaders(token, session) : {}) }, body: JSON.stringify(body) }));
  assert.equal((await get('invalid')).status, 401);
  assert.equal((await get('other', ownerSession)).status, 401);
  assert.equal((await GET(new NextRequest('http://localhost:3000/api/remote', { headers: { Authorization: 'Bearer owner' } }))).status, 401);
  assert.equal((await post({ action: 'heartbeat', id: deviceId, name: 'Physical machine' }, 'owner')).status, 200);
  assert.deepEqual((await (await get('other')).json()).devices.map((device: { id: string }) => device.id), [otherDevice]);
  const device = (await (await get('owner')).json()).devices.find((item: { id: string }) => item.id === deviceId);
  assert.equal(device.online, true);
  assert.equal(device.shelved, false);
  const registered = await (await post({ action: 'register', name: 'test machine', deviceId }, 'owner')).json() as { id: string; secret: string };
  const { id, secret } = registered;
  const peer = await (await post({ action: 'register', name: 'second machine', deviceId: peerDevice }, 'owner', peerSession)).json() as { id: string; secret: string };
  const outsider = await (await post({ action: 'register', name: 'other account', deviceId: otherDevice }, 'other')).json() as { id: string; secret: string };
  await post({ action: 'poll', id: peer.id, secret: peer.secret, snapshot: { sessions: [{ id: 'abcdef34', title: 'Peer session' }] } });
  assert.match(secret, /^[a-f0-9]{64}$/);
  const poll = (extra = {}) => post({ action: 'poll', id, secret, snapshot: { sessions: [{ id: 'abcdef12' }] }, ...extra });
  assert.equal((await poll({ secret: '0'.repeat(64) })).status, 404);
  assert.deepEqual((await (await get('other')).json()).machines.map((item: { id: string }) => item.id), [outsider.id]);
  const command = { type: 'input', session: 'abcdef12', text: 'hello', expected: '11111111-1111-4111-8111-111111111111' };
  const webPost = (origin: string, csrf: string) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: { cookie: 'eniloo=test-cookie', origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'command', id, command, csrf }) }));
  assert.equal((await webPost('https://attacker.invalid', 'csrf-test')).status, 401);
  assert.equal((await webPost('http://localhost:3000', 'wrong')).status, 401);
  assert.equal((await post({ action: 'command', id, command }, 'other')).status, 404);
  const queued = await (await post({ action: 'command', id, command }, 'owner')).json() as { id: string };
  const first = await (await poll()).json() as { commands: { id: string; payload: unknown }[]; machines: { id: string; snapshot: { sessions: { title: string }[] } }[] };
  assert.deepEqual(first.commands, [{ id: queued.id, payload: command }]);
  assert.deepEqual(first.machines.map(machine => machine.id), [peer.id]);
  assert.equal(first.machines[0].snapshot.sessions[0].title, 'Peer session');
  assert.equal((await (await poll()).json()).commands.length, 1);
  assert.equal((await (await poll({ ack: queued.id })).json()).commands.length, 0);
  assert.equal((await post({ action: 'command', id, command: { type: 'new', session: 'abcd1234', text: '/exit' } }, 'owner')).status, 400);
  const newTask = { type: 'new', session: 'abcd1234', text: 'Inspect this project' };
  const newQueued = await (await post({ action: 'command', id, command: newTask }, 'owner')).json() as { id: string };
  assert.deepEqual((await (await poll()).json()).commands, [{ id: newQueued.id, payload: newTask }]);
  for (const extra of [{ version: '9.9.9' }, { session: 'abcd1234' }]) assert.equal((await post({ action: 'command', id, command: { type: 'update', ...extra } }, 'owner')).status, 400);
  assert.equal((await post({ action: 'command', id, command: { type: 'update' } }, 'other')).status, 404);
  const updateQueued = await (await post({ action: 'command', id, command: { type: 'update' } }, 'owner')).json() as { id: string };
  assert.deepEqual((await (await poll({ ack: newQueued.id })).json()).commands, [{ id: updateQueued.id, payload: { type: 'update' } }]);
  await poll({ ack: updateQueued.id });
  const message = { type: 'message', session: 'abcdef12', text: 'continue later' };
  assert.equal((await post({ action: 'command', id, command: { ...message, text: '/exit' } }, 'owner')).status, 400);
  const queuedMessage = await (await post({ action: 'command', id, command: message }, 'owner')).json() as { id: string };
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try { await db.query("UPDATE remote_commands SET created_at=now() - interval '1 minute' WHERE id=$1", [queuedMessage.id]); }
  finally { await db.end(); }
  assert.deepEqual((await (await poll()).json()).commands, [{ id: queuedMessage.id, payload: message }]);
  const crossDb = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const parent = await crossDb.query<{ id: string }>("INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ($1,'1','owner/repo',$2,$3,'inspecting') RETURNING id::text", [crypto.randomUUID(), JSON.stringify({ _eniloo_repository_id: 42 }), 'a'.repeat(40)]);
    const parentId = parent.rows[0].id;
    await crossDb.query("INSERT INTO agent_run_controls (run_id,mode) VALUES ($1,'supervised')", [parentId]);
    await crossDb.query("INSERT INTO web_cli_delegations (parent_run_id,call_id,machine_id,session_id,task_hash) VALUES ($1,'test',$2,'fedcba98','hash')", [parentId, id]);
    const delegate = { type: 'delegate', session: 'fedcba98', parentRunId: parentId, text: 'Inspect' };
    assert.equal((await post({ action: 'command', id, command: delegate }, 'owner')).status, 400);
    await crossDb.query('INSERT INTO remote_commands (machine_id,payload) VALUES ($1,$2)', [id, JSON.stringify(delegate)]);
    const snapshot = (busy: boolean) => ({ sessions: [{ id: 'fedcba98', parentId: `web:${parentId}`, busy, activity: busy ? 'Thinking' : 'Done', entries: busy ? [] : [{ kind: 'message', role: 'assistant', text: 'Finished safely' }] }] });
    const running = await (await post({ action: 'poll', id, secret, ack: queuedMessage.id, snapshot: snapshot(true) })).json();
    assert.equal(running.parents[0].parent_id, parentId);
    assert.equal(running.parents[0].mode, 'supervised');
    assert.deepEqual(running.commands[0].payload, delegate);
    await crossDb.query("UPDATE agent_run_controls SET mode='plan' WHERE run_id=$1", [parentId]);
    const planned = await (await post({ action: 'poll', id, secret, ack: running.commands[0].id, snapshot: snapshot(true) })).json();
    assert.equal(planned.parents[0].mode, 'plan');
    await crossDb.query("UPDATE runs SET status='stopped' WHERE id=$1", [parentId]);
    const stopped = await (await post({ action: 'poll', id, secret, snapshot: snapshot(true) })).json();
    assert.equal(stopped.parents[0].status, 'stopped');
    await crossDb.query("UPDATE runs SET status='inspecting' WHERE id=$1", [parentId]);
    await post({ action: 'poll', id, secret, ack: running.commands[0].id, snapshot: snapshot(false) });
    const result = await crossDb.query('SELECT status,result FROM web_cli_delegations WHERE parent_run_id=$1', [parentId]);
    assert.deepEqual(result.rows[0], { status: 'completed', result: 'Finished safely' });
    await crossDb.query("INSERT INTO web_cli_delegations (parent_run_id,call_id,machine_id,session_id,task_hash,created_at) VALUES ($1,'expired',$2,'feda1234','hash',now()-interval '2 minutes')", [parentId, id]);
    const expired = await (await post({ action: 'poll', id, secret, snapshot: { sessions: [] } })).json();
    assert.equal(expired.parents.some((item: { session_id: string }) => item.session_id === 'feda1234'), false);
    assert.equal((await crossDb.query("SELECT status FROM web_cli_delegations WHERE parent_run_id=$1 AND call_id='expired'", [parentId])).rows[0].status, 'failed');
    await crossDb.query('DELETE FROM runs WHERE id=$1', [parentId]);
  } finally { await crossDb.end(); }
  assert.equal((await post({ action: 'disconnect', id, secret })).status, 200);
  const offline = (await (await get('owner')).json()).machines.find((item: { id: string }) => item.id === id);
  assert.equal(offline.online, false);
  assert.equal(offline.shelved, false);
  await presenceDb.query("UPDATE machine_presence SET seen_at=now()-interval '31 days' WHERE id=$1", [deviceId]);
  assert.equal((await (await get('owner')).json()).devices.find((item: { id: string }) => item.id === deviceId).shelved, true);
  await presenceDb.query("UPDATE remote_machines SET seen_at=now()-interval '31 days' WHERE id=$1", [id]);
  const shelved = (await (await get('owner')).json()).machines.find((item: { id: string }) => item.id === id);
  assert.equal(shelved.shelved, true);
  assert.equal((await poll()).status, 200);
  const reconnected = (await (await get('owner')).json()).machines.find((item: { id: string }) => item.id === id);
  assert.equal(reconnected.online, true);
  assert.equal(reconnected.shelved, false);
  assert.equal((await (await get('owner')).json()).devices.find((item: { id: string }) => item.id === deviceId).online, true);
  const registerAgain = { action: 'register', name: 'Physical machine', deviceId };
  assert.equal((await post(registerAgain, 'owner', peerSession)).status, 401);
  const second = await (await post(registerAgain, 'owner')).json() as { id: string; secret: string };
  const revokeBody = { action: 'revoke', id: deviceId, legacy: false, csrf: 'csrf-test' };
  const manageMachine = (action: 'revoke' | 'remove', cookie: string, origin = 'http://localhost:3000') => POST(new NextRequest('http://localhost:3000/api/remote', {
    method: 'POST', headers: { cookie: `eniloo=${cookie}`, origin }, body: JSON.stringify({ ...revokeBody, action }),
  }));
  assert.equal((await post(revokeBody, 'owner')).status, 401);
  assert.equal((await manageMachine('revoke', 'test-cookie', 'https://attacker.invalid')).status, 401);
  assert.equal((await manageMachine('revoke', 'other-cookie')).status, 200);
  assert.equal((await get('owner')).status, 200);
  const status = (token: string, session: string) => cliRoute.GET(new NextRequest('http://localhost:3000/api/cli', { headers: cliHeaders(token, session) }));
  assert.equal((await status('refreshed-token', ownerSession)).status, 200);
  assert.equal((await manageMachine('revoke', 'test-cookie')).status, 200);
  assert.equal((await status('refreshed-token', ownerSession)).status, 401);
  assert.equal((await get('refreshed-token', ownerSession)).status, 401);
  assert.equal((await post(registerAgain, 'owner')).status, 401);
  assert.equal((await post({ action: 'heartbeat', id: deviceId, name: 'Physical machine' }, 'owner')).status, 401);
  assert.equal((await poll()).status, 404);
  assert.equal((await post({ action: 'poll', ...second, snapshot: {} })).status, 404);
  const remaining = await (await get('owner', peerSession)).json();
  assert.deepEqual(remaining.devices.map((device: { id: string }) => device.id), [peerDevice]);
  assert.deepEqual(remaining.machines.map((machine: { id: string }) => machine.id), [peer.id]);
  const signedInAgain = await signIn('owner', deviceId);
  assert.equal((await get('owner')).status, 401);
  assert.equal((await post(registerAgain, 'owner', signedInAgain)).status, 200);
  assert.equal((await manageMachine('remove', 'test-cookie')).status, 409);
  await presenceDb.query("UPDATE remote_machines SET seen_at=now()-interval '2 minutes' WHERE device_id=$1", [deviceId]);
  assert.equal((await manageMachine('remove', 'test-cookie')).status, 409);
  await presenceDb.query("UPDATE machine_presence SET seen_at=now()-interval '2 minutes' WHERE id=$1", [deviceId]);
  assert.equal((await manageMachine('remove', 'other-cookie')).status, 200);
  assert.equal((await (await get('owner', signedInAgain)).json()).devices.some((device: { id: string }) => device.id === deviceId), true);
  assert.equal((await manageMachine('remove', 'test-cookie')).status, 200);
  const afterRemoval = await (await get('owner', signedInAgain)).json();
  assert.deepEqual(afterRemoval.devices.map((device: { id: string }) => device.id), [peerDevice]);
  assert.deepEqual(afterRemoval.machines.map((machine: { id: string }) => machine.id), [peer.id]);
  assert.equal((await status('owner', signedInAgain)).status, 200);
  assert.equal((await post({ action: 'heartbeat', id: deviceId, name: 'Physical machine' }, 'owner', signedInAgain)).status, 200);
  assert.equal((await (await get('owner', signedInAgain)).json()).devices.some((device: { id: string }) => device.id === deviceId), true);
  await post({ action: 'disconnect', id: peer.id, secret: peer.secret });
  await post({ action: 'disconnect', id: outsider.id, secret: outsider.secret });
});

test('workflow operations are handed only to an opted-in machine and results are accepted once', async t => {
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  globalThis.fetch = async () => Response.json({ user: { id: 1 } });
  t.after(() => { globalThis.fetch = originalFetch; });
  const { POST } = await import('./route.ts');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const { cliSessionHash } = await import('../../../lib/cli-sessions.ts');
  const deviceId = crypto.randomUUID(), otherDevice = crypto.randomUUID();
  t.after(async () => {
    try {
      await db.query('DELETE FROM remote_machines WHERE device_id=ANY($1)', [[deviceId, otherDevice]]);
      await db.query('DELETE FROM machine_presence WHERE id=ANY($1)', [[deviceId, otherDevice]]);
      await db.query('DELETE FROM cli_sessions WHERE device_id=ANY($1)', [[deviceId, otherDevice]]);
    } finally { await db.end(); }
  });
  const session = randomBytes(32).toString('hex'), otherSession = randomBytes(32).toString('hex');
  await db.query("INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,'1',$2), ($3,'1',$4)", [cliSessionHash(session), deviceId, cliSessionHash(otherSession), otherDevice]);
  const post = (body: object, cliSession?: string) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cliSession ? { Authorization: 'Bearer owner', 'X-Eniloop-Cli-Session': cliSession } : {}) }, body: JSON.stringify(body) }));
  const registered = await (await post({ action: 'register', name: 'workflow machine', deviceId }, session)).json() as { id: string; secret: string };
  const { id, secret } = registered;
  const box = crypto.randomUUID();
  const queue = async (op: object) => (await db.query<{ id: string }>('INSERT INTO machine_exec (machine_id, box, op) VALUES ($1,$2,$3) RETURNING id::text', [id, box, JSON.stringify(op)])).rows[0].id;
  const first = await queue({ type: 'run', command: 'echo 1', timeoutMs: 1000 });
  const second = await queue({ type: 'read', path: '/tmp/eniloo.patch', offset: 0, length: 10 });
  const poll = (workflows: boolean) => post({ action: 'poll', id, secret, snapshot: { workflows } });
  assert.equal((await (await poll(false)).json()).exec.length, 0);
  const claimed = (await (await poll(true)).json()).exec as { id: string; box: string; op: { type: string } }[];
  assert.deepEqual(claimed.map(item => [item.id, item.box, item.op.type]), [[first, box, 'run'], [second, box, 'read']]);
  assert.equal((await (await poll(true)).json()).exec.length, 0);
  const result = (op: string, body: unknown, machine = { id, secret }) => post({ action: 'exec-result', ...machine, op, result: body });
  assert.equal((await result(first, 'text')).status, 400);
  assert.equal((await (await result(first, { exitCode: 0, stdout: '1\n', stderr: '' })).json()).ok, true);
  assert.equal((await (await result(first, { exitCode: 9 })).json()).ok, false);
  const other = await (await post({ action: 'register', name: 'other machine', deviceId: otherDevice }, otherSession)).json() as { id: string; secret: string };
  assert.equal((await (await result(second, { data: '' }, other)).json()).ok, false);
  assert.deepEqual((await db.query("SELECT status, result FROM machine_exec WHERE id=$1", [first])).rows[0], { status: 'done', result: { exitCode: 0, stdout: '1\n', stderr: '' } });
  assert.equal((await db.query('SELECT status FROM machine_exec WHERE id=$1', [second])).rows[0].status, 'running');
  await post({ action: 'disconnect', id, secret });
  await post({ action: 'disconnect', id: other.id, secret: other.secret });
});

test('unchanged snapshots are neither sent nor stored again', async t => {
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = 'test-client';
  process.env.GITHUB_CLIENT_SECRET = 'test-secret';
  process.env.GITHUB_APP_SLUG = 'test-app';
  process.env.BASE_URL = 'http://localhost:3000';
  process.env.CREDENTIAL_ENCRYPTION_KEY = 'a'.repeat(64);
  globalThis.fetch = async () => Response.json({ user: { id: 1 } });
  t.after(() => { globalThis.fetch = originalFetch; });
  const { GET, POST } = await import('./route.ts');
  const { cliSessionHash } = await import('../../../lib/cli-sessions.ts');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const devices = [crypto.randomUUID(), crypto.randomUUID()], tokens = devices.map(() => randomBytes(32).toString('hex'));
  t.after(async () => {
    try {
      await db.query("DELETE FROM runs WHERE request_key=$1", [devices[0]]);
      await db.query('DELETE FROM remote_machines WHERE device_id=ANY($1)', [devices]);
      await db.query('DELETE FROM machine_presence WHERE id=ANY($1)', [devices]);
      await db.query('DELETE FROM cli_sessions WHERE device_id=ANY($1)', [devices]);
    } finally { await db.end(); }
  });
  const headers = (index: number) => ({ Authorization: 'Bearer owner', 'X-Eniloop-Cli-Session': tokens[index] });
  const post = (body: object, index?: number) => POST(new NextRequest('http://localhost:3000/api/remote', { method: 'POST', headers: index === undefined ? {} : headers(index), body: JSON.stringify(body) }));
  const [machine, peer] = await Promise.all(devices.map(async (deviceId, index) => {
    await db.query("INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,'1',$2)", [cliSessionHash(tokens[index]), deviceId]);
    return await (await post({ action: 'register', name: `machine ${index}`, deviceId }, index)).json() as { id: string; secret: string };
  }));
  const poll = async (extra: object) => (await post({ action: 'poll', ...machine, ...extra })).json();
  // ctid and xmin move on any update; the TOAST chunk ids only move when the snapshot is rewritten.
  const row = async () => (await db.query<{ seen_at: Date; chunk: number; snapshot: { sessions?: { liveText?: string }[] } }>('SELECT seen_at, pg_column_toast_chunk_id(snapshot) AS chunk, snapshot FROM remote_machines WHERE id=$1', [machine.id])).rows[0];
  const age = () => db.query("UPDATE remote_machines SET seen_at=now()-interval '10 seconds' WHERE id=$1", [machine.id]);
  const big = (liveText: string) => ({ sessions: [{ id: 'abcdef12', liveText: liveText + randomBytes(20000).toString('hex') }] });

  // Unknown version: nothing is touched, so the machine does not look online with a stale snapshot.
  await age();
  const before = await row();
  assert.deepEqual(await poll({ snapshotVersion: 'f'.repeat(32) }), { needSnapshot: true });
  assert.deepEqual(await row(), before);

  // Changed: stored, and named for the next heartbeat.
  const snapshot = big('one');
  const { snapshotVersion } = await poll({ snapshot });
  assert.match(snapshotVersion, /^[a-f0-9]{32}$/);
  const stored = await row();
  assert.ok(stored.chunk);

  // Unchanged: only seen_at moves, for a heartbeat and for an old CLI repeating the whole snapshot.
  for (const extra of [{ snapshotVersion }, { snapshot }]) {
    await age();
    const aged = (await row()).seen_at;
    assert.equal((await poll(extra)).snapshotVersion, snapshotVersion);
    const after = await row();
    assert.ok(after.seen_at > aged);
    assert.equal(after.chunk, stored.chunk);
  }
  const changed = await poll({ snapshot: big('two') });
  assert.notEqual(changed.snapshotVersion, snapshotVersion);
  assert.notEqual((await row()).chunk, stored.chunk);
  assert.equal((await poll({ snapshotVersion })).needSnapshot, true);

  // Old CLI: full peers in the original shape. New CLI: a held peer is named but not repeated.
  const peerSnapshot = { sessions: [{ id: 'abcdef34' }] };
  const peerVersion = (await (await post({ action: 'poll', ...peer, snapshot: peerSnapshot })).json()).snapshotVersion;
  const mine = (await row()).snapshot;
  assert.deepEqual((await poll({ snapshot: mine })).machines, [{ id: peer.id, name: 'machine 1', snapshot: peerSnapshot, online: true }]);
  assert.deepEqual((await poll({ snapshot: mine, peers: {} })).machines, [{ id: peer.id, name: 'machine 1', snapshot: peerSnapshot, online: true, snapshotVersion: peerVersion }]);
  assert.deepEqual((await poll({ snapshot: mine, peers: { [peer.id]: peerVersion } })).machines, [{ id: peer.id, name: 'machine 1', online: true, snapshotVersion: peerVersion }]);
  assert.equal('snapshot' in (await poll({ snapshot: mine, peers: { [peer.id]: snapshotVersion } })).machines[0], true);

  // The browser does the same.
  const get = async (query: string) => GET(new NextRequest(`http://localhost:3000/api/remote${query}`, { headers: headers(0) }));
  const find = async (query: string) => (await (await get(query)).json()).machines.find((item: { id: string }) => item.id === peer.id);
  const plain = await find('');
  assert.deepEqual([plain.snapshot, plain.snapshotVersion], [peerSnapshot, undefined]);
  assert.equal((await find('?known=')).snapshotVersion, peerVersion);
  const held = await find(`?known=${peer.id}:${peerVersion}`);
  assert.deepEqual(['snapshot' in held, held.snapshotVersion, held.online], [false, peerVersion, true]);

  // Invalid new fields are rejected.
  for (const extra of [{ snapshotVersion: 'x' }, { snapshotVersion: 1 }, {}]) assert.equal((await post({ action: 'poll', ...machine, ...extra })).status, 400);
  for (const peers of [[], 'x', { nope: peerVersion }, { [peer.id]: 'x' }]) assert.equal((await post({ action: 'poll', ...machine, snapshot: mine, peers })).status, 400);
  assert.equal((await get('?known=nope')).status, 400);
  assert.equal((await post({ action: 'poll', id: machine.id, secret: '0'.repeat(64), snapshotVersion })).status, 404);

  // A delegation created after the last full snapshot is still updated by a heartbeat.
  const run = await db.query<{ id: string }>("INSERT INTO runs (request_key,requester,repository,issue_snapshot,base_sha,status) VALUES ($1,'1','owner/repo','{}',$2,'inspecting') RETURNING id::text", [devices[0], 'a'.repeat(40)]);
  const parentId = run.rows[0].id;
  const child = { sessions: [{ id: 'other000' }, { id: 'fedcba98', parentId: `web:${parentId}`, busy: false, activity: 'Done', entries: [{ kind: 'message', role: 'assistant', text: 'Finished' }] }] };
  const childVersion = (await poll({ snapshot: child })).snapshotVersion;
  await db.query("INSERT INTO web_cli_delegations (parent_run_id,call_id,machine_id,session_id,task_hash) VALUES ($1,'late',$2,'fedcba98','hash')", [parentId, machine.id]);
  const beat = await poll({ snapshotVersion: childVersion });
  assert.equal(beat.parents.length, 0);
  assert.deepEqual((await db.query('SELECT status,result FROM web_cli_delegations WHERE parent_run_id=$1', [parentId])).rows, [{ status: 'completed', result: 'Finished' }]);

  // Workflow work follows the stored opt-in.
  await db.query("INSERT INTO machine_exec (machine_id, box, op) VALUES ($1,$2,'{}')", [machine.id, crypto.randomUUID()]);
  assert.equal((await poll({ snapshotVersion: childVersion })).exec.length, 0);
  const optedIn = (await poll({ snapshot: { workflows: true } }));
  assert.equal(optedIn.exec.length, 1);
  await db.query("INSERT INTO machine_exec (machine_id, box, op) VALUES ($1,$2,'{}')", [machine.id, crypto.randomUUID()]);
  assert.equal((await poll({ snapshotVersion: optedIn.snapshotVersion })).exec.length, 1);

  // Reconnect: disconnect clears the snapshot, so the old version is no longer accepted.
  await post({ action: 'disconnect', ...machine });
  assert.deepEqual(await poll({ snapshotVersion: optedIn.snapshotVersion }), { needSnapshot: true });
  assert.deepEqual((await row()).snapshot, {});
  assert.ok((await poll({ snapshot: { workflows: true } })).snapshotVersion);
  assert.deepEqual((await row()).snapshot, { workflows: true });
});
