import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { SANDBOX_CONTEXT, writeSandboxContext } from '../sandbox/sandbox-context.ts';

test('sandbox context contains observed tools and run-specific setup outside the checkout', async () => {
  let path = '', contents = '';
  await writeSandboxContext({
    commands: { run: async () => ({ exitCode: 0, stdout: 'node: v22.0.0\nnpm: unavailable' }) },
    files: { read: async () => '', write: async (name, data) => { path = name; contents = String(data); } }
  }, 'Dependencies could not be installed: ENOTFOUND', 'Eniloop records the patch.', 'Run focused tests.');
  assert.equal(path, SANDBOX_CONTEXT);
  assert.match(contents, /node: v22\.0\.0/);
  assert.match(contents, /Dependencies could not be installed: ENOTFOUND/);
  assert.match(contents, /Eniloop records the patch/);
  assert.match(contents, /Run focused tests/);
  assert.match(contents, /120-second limit/);
});

test('sandbox context remains useful when tool inspection fails', async () => {
  let contents = '';
  await writeSandboxContext({
    commands: { run: async () => { throw new Error('probe failed'); } },
    files: { read: async () => '', write: async (_name, data) => { contents = String(data); } }
  }, 'No package-lock.json.', 'Workflow controls publication.');
  assert.match(contents, /Tool inventory unavailable/);
  assert.match(contents, /No package-lock\.json/);
});
