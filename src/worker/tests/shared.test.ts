import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { collectPatch, MAX_PATCH_BYTES, type CommandSandbox, type FileSandbox } from '../runtime/shared.ts';

const sandbox = (stdout: string, patch: string): CommandSandbox & FileSandbox => ({
  commands: { run: async () => ({ exitCode: 0, stdout }) },
  files: { read: async () => patch, write: async () => {} }
} as unknown as CommandSandbox & FileSandbox);

test('collectPatch returns patches well above the old 16000 byte cap', async () => {
  const patch = 'x'.repeat(500_000);
  assert.equal(await collectPatch(sandbox('500000\n', patch), '/w', 'a'.repeat(40), 1000), patch);
});

test('collectPatch reports the real size and limit instead of an opaque exit status', async () => {
  await assert.rejects(collectPatch(sandbox(`${MAX_PATCH_BYTES + 1}\n`, ''), '/w', 'a'.repeat(40), 1000),
    new RegExp(`${MAX_PATCH_BYTES + 1} bytes.*limit is ${MAX_PATCH_BYTES}`));
  await assert.rejects(collectPatch(sandbox('', 'x'.repeat(MAX_PATCH_BYTES + 5)), '/w', 'a'.repeat(40), 1000), /limit is/);
});

test('collectPatch accepts a patch exactly at the limit', async () => {
  const patch = 'x'.repeat(MAX_PATCH_BYTES);
  assert.equal(await collectPatch(sandbox(String(MAX_PATCH_BYTES), patch), '/w', 'a'.repeat(40), 1000), patch);
});
