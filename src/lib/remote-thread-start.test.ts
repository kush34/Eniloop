import assert from 'node:assert/strict';
import test from 'node:test';
import { startRemoteThread } from './remote-thread-start.ts';

test('starts the typed task on the selected machine and reports errors', async t => {
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  let sent: Record<string, unknown> = {};
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/remote');
    sent = JSON.parse(String(init?.body));
    return Response.json({ id: '1' });
  };
  const session = await startRemoteThread('csrf', 'machine-id', 'Inspect the project');
  assert.match(session, /^[a-f0-9]{8}$/);
  assert.deepEqual(sent, { action: 'command', id: 'machine-id', csrf: 'csrf', command: { type: 'new', session, text: 'Inspect the project' } });
  globalThis.fetch = async () => Response.json({ error: 'Machine is offline.' }, { status: 404 });
  await assert.rejects(startRemoteThread('csrf', 'machine-id', 'Inspect the project'), /Machine is offline/);
});
