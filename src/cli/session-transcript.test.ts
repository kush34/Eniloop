import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScrollBoxRenderable, TextRenderable } from '@opentui/core';
import { createTestRenderer } from '@opentui/core/testing';
import { SessionTranscript, transcriptFromHistory, messageTimingLabel, type TranscriptEntry } from './session-transcript.ts';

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

test('completed tool notices collapse without removing questions or other sessions', () => {
  const first: { entries: TranscriptEntry[] } = { entries: [] };
  const second: { entries: TranscriptEntry[] } = { entries: [] };
  let rendered: TranscriptEntry[] = [];
  const transcripts = new SessionTranscript(first, () => { rendered = []; }, entry => rendered.push(entry));
  const command: TranscriptEntry = { kind: 'notice', text: '$ pwd' };
  const result: TranscriptEntry = { kind: 'notice', text: 'Command finished with exit code 0.' };
  const question: TranscriptEntry = { kind: 'notice', text: 'Which project?' };
  transcripts.append(first, command);
  transcripts.append(first, question);
  transcripts.append(first, result);
  transcripts.append(second, { kind: 'notice', text: 'Other session' });
  transcripts.discard(first, new Set([command, result]));
  assert.deepEqual(rendered, [question]);
  assert.deepEqual(first.entries, [question]);
  assert.equal(second.entries.length, 1);
  transcripts.append(first, { kind: 'message', role: 'assistant', text: 'Answer' });
  assert.deepEqual(rendered.map(entry => entry.text), ['Which project?', 'Answer']);
});

test('collapsing a background session does not replace the active session', () => {
  const first: { entries: TranscriptEntry[] } = { entries: [] }, second: { entries: TranscriptEntry[] } = { entries: [] };
  let rendered: TranscriptEntry[] = [];
  const transcripts = new SessionTranscript(first, () => { rendered = []; }, entry => rendered.push(entry));
  const command: TranscriptEntry = { kind: 'notice', text: '$ pwd' };
  transcripts.append(first, command);
  transcripts.switchTo(second);
  transcripts.append(second, { kind: 'notice', text: 'Active session' });
  transcripts.discard(first, new Set([command]));
  assert.deepEqual(rendered.map(entry => entry.text), ['Active session']);
  transcripts.switchTo(first);
  assert.deepEqual(rendered, []);
});

test('restored sessions show tool activity only when auto-collapse is disabled', () => {
  const history: Parameters<typeof transcriptFromHistory>[0] = [
    { role: 'user', content: 'Inspect' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'call', type: 'function', function: { name: 'shell', arguments: '{"command":"pwd"}' } }] },
    { role: 'tool', tool_call_id: 'call', content: '{"exitCode":0,"stdout":"/tmp","stderr":""}' },
    { role: 'assistant', content: 'Done' }
  ];
  assert.deepEqual(transcriptFromHistory(history).map(entry => entry.text), ['Inspect', 'Done']);
  assert.deepEqual(transcriptFromHistory(history, false).map(entry => entry.text), ['Inspect', '$ pwd', 'Command finished with exit code 0.', 'Done']);
});


test('message timing survives reconstruction without appearing on old messages or tool notices', () => {
  const history: Parameters<typeof transcriptFromHistory>[0] = [
    { role: 'user', content: 'Question' }, { role: 'assistant', content: 'Answer' }, { role: 'user', content: 'Old' }
  ];
  const entries = transcriptFromHistory(history, true, { 0: { timestamp: 1000 }, 1: { timestamp: 65000, durationMs: 64000 } });
  assert.deepEqual(entries[0], { kind: 'message', role: 'user', text: 'Question', timestamp: 1000 });
  assert.deepEqual(entries[1], { kind: 'message', role: 'assistant', text: 'Answer', timestamp: 65000, durationMs: 64000 });
  assert.equal('timestamp' in entries[2], false);
  assert.equal(messageTimingLabel(), '');
  assert.match(messageTimingLabel(65000, 64000), / · 1m 4s$/);
  assert.match(messageTimingLabel(65000, 3660000), / · 1h 1m$/);
});

test('remote-only tool activity stays in the snapshot without appearing in the CLI', () => {
  const session: { entries: TranscriptEntry[] } = { entries: [] };
  let rendered: TranscriptEntry[] = [];
  const transcripts = new SessionTranscript(session, () => { rendered = []; }, entry => rendered.push(entry));
  transcripts.append(session, { kind: 'notice', text: 'npm test', tool: 'shell', remoteOnly: true });
  transcripts.append(session, { kind: 'message', role: 'assistant', text: 'Done' });
  assert.deepEqual(rendered.map(entry => entry.text), ['Done']);
  transcripts.switchTo(session);
  assert.deepEqual(rendered.map(entry => entry.text), ['Done']);
  assert.equal(session.entries.length, 2);
});
