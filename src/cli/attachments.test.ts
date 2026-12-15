import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachmentContent, readAttachment } from './attachments.ts';
import { runLocalAgent } from './agent.ts';
import type { ChatCompletionRequest } from '@superlinked/sie-sdk';

test('sends attached text and image in the agent request and retains them in history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eniloop-attach-'));
  try {
    const text = join(dir, 'notes.txt'), image = join(dir, 'image.png');
    writeFileSync(text, 'reference text'); writeFileSync(image, Buffer.from([1, 2, 3]));
    const content = attachmentContent('Use these', [readAttachment(text), readAttachment(image)]);
    let request: ChatCompletionRequest | undefined;
    const history: ChatCompletionRequest['messages'] = [];
    await runLocalAgent({ model: 'test', prompt: 'Use these', content, history, cwd: dir, client: { chatCompletions: async value => { request = structuredClone(value); return { choices: [{ message: { role: 'assistant', content: 'Done' } }] }; } } });
    assert.deepEqual(request?.messages.at(-1)?.content, content);
    assert.deepEqual(history[0].content, content);
    assert.match(JSON.stringify(content), /reference text/);
    assert.match(JSON.stringify(content), /data:image\/png;base64,AQID/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rejects oversized and unsupported binary files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eniloop-attach-'));
  try {
    const file = join(dir, 'file');
    writeFileSync(file, Buffer.alloc(512 * 1024 + 1));
    assert.throws(() => readAttachment(file), /512 KiB/);
    writeFileSync(file, Buffer.from([0, 1, 2]));
    assert.throws(() => readAttachment(file), /Unsupported/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
