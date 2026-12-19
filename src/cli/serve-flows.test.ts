import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';
import pg from 'pg';
import type { RemoteMachine, RemoteSession } from './remote.ts';

// What a person does with `eniloop serve on`: a signed-in web user on one side, the real CLI on the
// other, and the app's own route handlers and database in between. Only GitHub and the model are
// stand-ins. Run with bun, against a disposable database containing schema.sql. The systemd and
// launchd files are checked in presence.test.ts.
const slow = { timeout: 60000 };

describe('controlling this computer from the web', () => {
  const owner = String(900_000_000 + randomInt(99_000_000));
  const githubToken = randomBytes(16).toString('hex'), cliSession = randomBytes(32).toString('hex');
  const cookie = randomBytes(32).toString('hex'), csrf = randomBytes(32).toString('hex'), device = randomUUID();
  const originalFetch = globalThis.fetch, originalEnv = { ...process.env };
  let db: pg.Pool, server: Server, origin: string, dir: string, folder: string;
  let remote: typeof import('../app/api/remote/route.ts');
  let github: typeof import('../lib/github.ts');
  let service: { child: ChildProcess; exit: Promise<number | null> } | undefined;
  let log = '';

  // The model: "run: <command>" asks for one shell call, then reports what came back.
  const model = (body: { messages: { role: string; content: unknown }[]; tools?: unknown; stream?: boolean }) => {
    const last = body.messages.at(-1)!;
    const asked = [...body.messages].reverse().find(message => message.role === 'user')?.content;
    const command = /run: ([^"\\\n]+)/.exec(typeof asked === 'string' ? asked : JSON.stringify(asked))?.[1];
    const message = !body.tools || !command ? { role: 'assistant', content: 'A local check' }
      : last.role === 'tool' ? { role: 'assistant', content: `Finished: ${String(last.content)}` }
      : { role: 'assistant', content: null, tool_calls: [{ id: `call-${randomUUID()}`, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } }] };
    if (!body.stream) return Response.json({ choices: [{ message }] });
    const delta = { content: message.content ?? undefined, tool_calls: message.tool_calls?.map((call, index) => ({ index, ...call })) };
    return new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  };

  // The web page's two requests.
  const web = async () => (await (await remote.GET(new NextRequest(`${origin}/api/remote`, { headers: { cookie: `eniloo=${cookie}` } }))).json()) as { machines: RemoteMachine[]; devices: { id: string; online: boolean }[] };
  const act = (body: object) => remote.POST(new NextRequest(`${origin}/api/remote`, { method: 'POST', headers: { cookie: `eniloo=${cookie}`, origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, ...body }) }));

  const until = async <T>(what: string, look: () => Promise<T | undefined | false>): Promise<T> => {
    for (const end = Date.now() + 30000; Date.now() < end && service?.child.exitCode === null;) {
      const found = await look();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    assert.fail(`${what}\n${log}`);
  };
  const computer = () => until('the computer never came online', async () => (await web()).machines.find(machine => machine.online && machine.snapshot.project));
  const thread = (id: string, what: string, ready: (session: RemoteSession) => unknown) => until(what, async () => {
    const session = (await computer()).snapshot.sessions?.find(item => item.id === id);
    return session && ready(session) ? session : undefined;
  });
  const command = async (body: object) => {
    const response = await act({ action: 'command', id: (await computer()).id, command: body });
    assert.equal(response.status, 200, await response.text());
  };
  /** Types into a thread, as the web does for both a follow-up and an answer to a question. */
  const say = async (id: string, text: string) => {
    const session = await thread(id, 'the thread never became ready for input', item => item.questionId || (!item.busy && item.idleId));
    await command({ type: 'input', session: id, text, expected: session.questionId ?? session.idleId });
  };
  const asksToRun = (session: RemoteSession) => session.question?.startsWith('Run this command?');
  const answers = (session: RemoteSession) => session.entries.filter(entry => entry.kind === 'message' && entry.text.startsWith('Finished:'));
  const answered = (id: string, count: number) => thread(id, 'no answer reached the web', item => !item.busy && answers(item).length === count);
  const made = (name: string) => existsSync(join(folder, name));

  const startService = () => {
    log = '';
    const env = { PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'), ENILOOP_TELEMETRY: '0' } as unknown as NodeJS.ProcessEnv;
    // Its own process group, so it can be stopped the way a service manager does it: every process at once.
    const child = spawn('node', ['--experimental-strip-types', fileURLToPath(new URL('./index.ts', import.meta.url)), 'serve'], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout!.on('data', data => { log += data; }); child.stderr!.on('data', data => { log += data; });
    service = { child, exit: new Promise(resolve => child.on('exit', resolve)) };
    return service;
  };
  const stopService = async (signal: NodeJS.Signals = 'SIGTERM') => {
    if (!service || service.child.exitCode !== null) return;
    try { process.kill(-service.child.pid!, signal); } catch { /* Already gone. */ }
    await service.exit;
  };

  before(async () => {
    assert.ok(process.env.DATABASE_URL, 'Set DATABASE_URL to a disposable database containing schema.sql.');
    dir = await mkdtemp(join(tmpdir(), 'eniloop-flows-'));
    folder = join(dir, 'project');
    await mkdir(folder); await mkdir(join(dir, 'config', 'eniloop'), { recursive: true });

    let routes: Record<string, Record<string, (request: NextRequest) => Promise<Response>>> = {};
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(chunk as Buffer);
      const url = new URL(request.url!, origin);
      const handler = routes[url.pathname]?.[request.method!];
      const result = handler ? await handler(new NextRequest(url, { method: request.method, headers: request.headers as Record<string, string>, body: chunks.length ? Buffer.concat(chunks) : undefined })) : Response.json({ error: 'Not found.' }, { status: 404 });
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    Object.assign(process.env, { BASE_URL: origin, GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_APP_SLUG: 'test-app', CREDENTIAL_ENCRYPTION_KEY: 'a'.repeat(64), SIE_BASE_URL: 'http://model.test', SIE_CODE_MODEL: 'test-model' });
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url instanceof Request ? url.url : url);
      if (target.startsWith('https://api.github.com/applications/')) return JSON.parse(String(init?.body)).access_token === githubToken ? Response.json({ user: { id: Number(owner) } }) : new Response('', { status: 401 });
      if (target === 'http://model.test/v1/models') return Response.json({ models: [{ name: 'test-model', state: 'ready', outputs: ['tokens'], capabilities: { tools: true }, context_length: 100000 }] });
      if (target === 'http://model.test/v1/chat/completions') return model(JSON.parse(String(init?.body)));
      return originalFetch(url, init);
    }) as typeof fetch;
    remote = await import('../app/api/remote/route.ts');
    routes = { '/api/remote': remote as never, '/api/cli/model': await import('../app/api/cli/model/route.ts') as never };

    // Already signed in: once in the browser, once with `eniloop login` on this computer.
    github = await import('../lib/github.ts');
    await github.putSession(cookie, { expires: Date.now() + 600000, token: githubToken, userId: owner, csrf });
    const { saveConnection } = await import('../lib/connections.ts');
    await saveConnection(owner, 'flow-user', { id: 1, name: 'flow-user/project', installation: 1 }, githubToken, Date.now() + 600000);
    const { cliSessionHash } = await import('../lib/cli-sessions.ts');
    db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await db.query('INSERT INTO cli_sessions (token_hash, owner, device_id) VALUES ($1,$2,$3)', [cliSessionHash(cliSession), owner, device]);

    const config = join(dir, 'config', 'eniloop');
    await writeFile(join(config, 'auth.json'), JSON.stringify({ clientId: 'test-client', accessToken: githubToken, cliSession, login: 'flow-user', id: Number(owner) }));
    await writeFile(join(config, 'machine-id'), device);
    await writeFile(join(config, 'settings.json'), JSON.stringify({ remoteUrl: origin, model: 'test-model' }));
    // Stands in for GitHub's "who am I" check inside the CLI's Bun process.
    await writeFile(join(dir, 'github.ts'), `const real = globalThis.fetch;\nglobalThis.fetch = ((url, init) => String(url) === 'https://api.github.com/user' ? Promise.resolve(Response.json({ login: 'flow-user', id: ${owner} })) : real(url, init)) as typeof fetch;\n`);
    await writeFile(join(folder, 'bunfig.toml'), `preload = [${JSON.stringify(join(dir, 'github.ts'))}]\n`);
  }, slow);

  after(async () => {
    await stopService('SIGKILL');
    globalThis.fetch = originalFetch;
    server?.closeAllConnections(); server?.close();
    if (db) {
      for (const table of ['remote_machines', 'machine_presence', 'cli_sessions']) await db.query(`DELETE FROM ${table} WHERE owner=$1`, [owner]);
      await db.query('DELETE FROM repository_connections WHERE github_user_id=$1', [owner]);
      await db.end();
      await github.deleteSession(cookie);
    }
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env, originalEnv);
    if (dir) await rm(dir, { recursive: true, force: true });
  }, slow);

  const first = 'aaaa1111';

  test('turning it on puts this computer on the web, with no terminal open', slow, async () => {
    startService();
    const machine = await computer();
    assert.equal(machine.snapshot.project, folder);
    assert.equal(machine.device_id, device);
    assert.ok(machine.snapshot.sessions?.every(session => session.mode === 'supervised'));
    assert.equal((await web()).devices.find(item => item.id === device)?.online, true);
  });

  test('a task sent from the web waits for approval, then runs and answers', slow, async () => {
    await command({ type: 'new', session: first, text: 'run: echo hello > approved.txt' });
    await thread(first, 'never asked for approval', asksToRun);
    assert.equal(made('approved.txt'), false);
    await say(first, 'yes');
    await answered(first, 1);
    assert.equal((await readFile(join(folder, 'approved.txt'), 'utf8')).trim(), 'hello');
  });

  test('saying no from the web runs nothing', slow, async () => {
    await say(first, 'run: touch refused.txt');
    await thread(first, 'never asked for approval', asksToRun);
    await say(first, 'no');
    const session = await answered(first, 2);
    assert.match(answers(session)[1].text, /Command denied by user/);
    assert.equal(made('refused.txt'), false);
  });

  test('switching the thread to auto from the web runs without asking', slow, async () => {
    await command({ type: 'mode', session: first, mode: 'auto' });
    await thread(first, 'never switched to auto', item => item.mode === 'auto');
    await say(first, 'run: touch unasked.txt');
    await answered(first, 3);
    assert.equal(made('unasked.txt'), true);
  });

  test('a restart keeps the thread and puts it back to asking first', slow, async () => {
    const before = await computer();
    await stopService();
    // It says goodbye, so the web shows it offline at once and takes nothing it cannot deliver.
    assert.equal((await web()).machines.some(machine => machine.online), false);
    assert.equal((await act({ action: 'command', id: before.id, command: { type: 'mode', session: first, mode: 'auto' } })).status, 404);
    startService();
    const session = await thread(first, 'the thread did not come back', item => !item.busy);
    assert.equal(session.mode, 'supervised');
    assert.equal(answers(session).length, 3);
    await say(first, 'run: touch after-restart.txt');
    await thread(first, 'ran without asking after a restart', asksToRun);
    assert.equal(made('after-restart.txt'), false);
    await say(first, 'yes');
    await answered(first, 4);
    assert.equal(made('after-restart.txt'), true);
  });

  test('revoking the computer on the web stops the service for good', slow, async () => {
    const running = service!;
    assert.equal((await act({ action: 'revoke', id: device, legacy: false })).status, 200);
    // The service manager restarts after an error, and the second try must end cleanly so it stops.
    assert.equal(await running.exit, 1, log);
    assert.equal(await startService().exit, 0, log);
    assert.match(log, /eniloop serve on/);
    assert.deepEqual((await web()).machines, []);
  });
});
