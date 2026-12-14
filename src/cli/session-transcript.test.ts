import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScrollBoxRenderable, TextRenderable } from '@opentui/core';
import { createTestRenderer } from '@opentui/core/testing';
import { SessionTranscript, transcriptFromHistory, type TranscriptEntry } from './session-transcript.ts';

test('switching sessions replaces the view and retains background output', async () => {
  const screen = await createTestRenderer({ width: 60, height: 12 });
  const box = new ScrollBoxRenderable(screen.renderer, { width: '100%', height: 10 });
  screen.renderer.root.add(box);
  const first = { entries: transcriptFromHistory([{ role: 'user', content: 'First task' }]) };
  const second: { entries: TranscriptEntry[] } = { entries: [] };
  let id = 0;
  const transcripts = new SessionTranscript(first, () => {
    for (const child of box.getChildren()) { box.remove(child); child.destroyRecursively(); }
  }, entry => { box.add(new TextRenderable(screen.renderer, { id: `entry-${id++}`, content: entry.text, height: 1 })); });
  const contents = () => screen.captureSpans().lines.flatMap(line => line.spans).map(span => span.text).join(' ');
  try {
    transcripts.switchTo(first); await screen.renderOnce();
    assert.match(contents(), /First task/);
    transcripts.switchTo(second);
    transcripts.append(second, { kind: 'message', role: 'user', text: 'Second task' });
    transcripts.append(first, { kind: 'notice', text: 'Background completed' });
    await screen.renderOnce();
    assert.match(contents(), /Second task/);
    assert.doesNotMatch(contents(), /First task|Background completed/);
    transcripts.switchTo(first); await screen.renderOnce();
    assert.match(contents(), /First task/);
    assert.match(contents(), /Background completed/);
    assert.doesNotMatch(contents(), /Second task/);
    transcripts.switchTo(first); await screen.renderOnce();
    assert.equal(box.getChildren().length, 2);
    transcripts.clear(first); await screen.renderOnce();
    assert.doesNotMatch(contents(), /First task|Background completed/);
  } finally { await screen.dispose(); }
});
