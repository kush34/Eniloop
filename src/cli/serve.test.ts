import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Set by scripts/smoke-cli.sh to run the same checks against the packaged build.
const dist = process.env.ENILOOP_SERVE_DIST;
const script = (name: string) => dist ? join(dist, `${name}.js`) : fileURLToPath(new URL(`./${name}.ts`, import.meta.url));

type Session = { id: string; mode: string; busy: boolean; questionId?: string; question?: string; entries: { text?: string }[] };

test('eniloop serve runs a task with no terminal, asks the web for approval, and disconnects on stop', { timeout: 90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'eniloop-serve-'));
  const folder = join(dir, 'project'), config = join(dir, 'config', 'eniloop');
  await mkdir(folder); await mkdir(config, { recursive: true });

  let snapshot: { project?: string; update?: string; sessions?: Session[] } = {};
  let disconnected = false, reachable = false, refused = false;
  const commands: { id: string; payload: object }[] = [];
  const server = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const reply = (data: object) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(data)); };
    if (request.url === '/api/cli/model') {
      if (request.method === 'GET') return reply({ models: [{ name: 'test-model' }], default: 'test-model' });
      const last = body.messages.at(-1);
      const message = !body.tools ? { role: 'assistant', content: 'Make a file' }
        : last.role === 'tool' ? { role: 'assistant', content: 'All done' }
        : { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command: 'echo hi > made-by-agent.txt' }) } }] };
      return reply({ choices: [{ message }] });
    }
    if (body.action === 'register' && !reachable) { response.statusCode = 503; return reply({ error: 'Down for a moment.' }); }
    if (body.action === 'register' && refused) { response.statusCode = 401; return reply({ error: 'Sign in again.' }); }
    if (body.action === 'register') return reply({ id: '11111111-1111-4111-8111-111111111111', secret: 'secret' });
    if (body.action === 'disconnect') { disconnected = true; return reply({ ok: true }); }
    if (body.action === 'poll') {
      snapshot = body.snapshot;
      return reply({ machines: [], parents: [], commands: commands.filter(item => !body.ack || Number(item.id) > Number(body.ack)) });
    }
    reply({ ok: true });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };

  await writeFile(join(config, 'auth.json'), JSON.stringify({ clientId: 'client', accessToken: 'token', login: 'user', id: 1 }));
  // A terminal default of auto must not carry over to a session nobody is watching.
  const settings = JSON.stringify({ remoteUrl: `http://127.0.0.1:${port}`, model: 'test-model', mode: 'auto' });
  await writeFile(join(config, 'settings.json'), settings);
  // Stands in for GitHub's "who am I" check inside the Bun process.
  await writeFile(join(dir, 'github.ts'), `const real = globalThis.fetch;\nglobalThis.fetch = ((url, init) => String(url) === 'https://api.github.com/user' ? Promise.resolve(Response.json({ login: 'user', id: 1 })) : real(url, init)) as typeof fetch;\n`);
  await writeFile(join(folder, 'bunfig.toml'), `preload = [${JSON.stringify(join(dir, 'github.ts'))}]\n`);

  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: join(dir, 'config'), ENILOOP_TELEMETRY: '0' };
  delete env.SIE_BASE_URL; delete env.SIE_CODE_MODEL;
  let log = '';
  const started: number[] = [];
  const stop = (pid: number, signal: NodeJS.Signals) => { try { process.kill(-pid, signal); } catch { /* Already gone. */ } };
  // Its own process group, so it can be stopped the way a service manager does it: every process at once.
  const start = (name: string, args: string[], command = process.execPath) => {
    const child = spawn(command, [...(command === process.execPath ? ['--experimental-strip-types'] : []), script(name), ...args], { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
    started.push(child.pid!);
    return { child, exit: new Promise<number | null>(resolve => child.on('exit', resolve)) };
  };
  t.after(async () => { for (const pid of started) stop(pid, 'SIGKILL'); server.closeAllConnections(); server.close(); await rm(dir, { recursive: true, force: true }); });
  const thread = () => snapshot.sessions?.find(item => item.id === 'abc12345');

  // If it cannot connect, it must exit with an error so the service manager tries again.
  assert.equal(await start('index', ['serve']).exit, 1, log);
  assert.match(log, /Remote control failed: Down for a moment/);
  reachable = true;
  // A refused sign-in will not fix itself, so it exits cleanly and the service manager leaves it stopped.
  refused = true; log = '';
  assert.equal(await start('index', ['serve']).exit, 0, log);
  assert.match(log, /eniloop serve on/);
  refused = false;

  const serve = start('index', ['serve']);
  const until = async (what: string, check: () => boolean) => {
    for (const end = Date.now() + 30000; !check(); await new Promise(resolve => setTimeout(resolve, 100))) assert.ok(Date.now() < end && serve.child.exitCode === null, `${what}\n${log}`);
  };
  await until('never connected', () => snapshot.project !== undefined);
  assert.ok(snapshot.sessions?.every(item => item.mode === 'supervised'));
  assert.equal(snapshot.update, undefined);

  commands.push({ id: '1', payload: { type: 'new', session: 'abc12345', text: 'make a file' } });
  await until('never asked for approval', () => thread()?.question?.startsWith('Run this command?') === true);
  assert.equal(thread()!.mode, 'supervised');
  assert.equal(existsSync(join(folder, 'made-by-agent.txt')), false);

  commands.push({ id: '2', payload: { type: 'input', session: 'abc12345', text: 'yes', expected: thread()!.questionId } });
  await until('never finished', () => thread()?.busy === false && thread()!.entries.some(entry => entry.text === 'All done'));
  assert.equal((await readFile(join(folder, 'made-by-agent.txt'), 'utf8')).trim(), 'hi');

  // A terminal opened here would overwrite the same saved threads, so it is turned away.
  const { findBun } = await import('./bun-runtime.ts');
  log = '';
  assert.equal(await start('interactive-entry', ['test-model'], findBun()).exit, 1);
  assert.match(log, /eniloop serve off/);

  stop(serve.child.pid!, 'SIGTERM');
  await serve.exit;
  for (const end = Date.now() + 5000; !disconnected && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(disconnected, true, log);
  assert.equal(await readFile(join(config, 'settings.json'), 'utf8'), settings);
});
