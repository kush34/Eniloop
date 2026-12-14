import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RemoteThread, type RemoteMachine } from './remote-machines';

const machine: RemoteMachine = { id: 'machine', name: 'Laptop', online: true, snapshot: { sessions: [{ id: 'abcd1234', title: 'Task', mode: 'supervised', activity: 'Waiting', busy: true, confirm: true, question: 'Run this command?\nnpm test', questionId: 'question-1', entries: [] }] } };

test('CLI permission choices appear above the composer', () => {
  const html = renderToStaticMarkup(createElement(RemoteThread, { machine, sessionId: 'abcd1234', csrf: 'csrf', loaded: true }));
  assert.match(html, /Permission requested/);
  assert.match(html, /Yes, allow/);
  assert.match(html, /No, deny/);
  assert.ok(html.indexOf('Permission requested') < html.indexOf('id="remote-reply"'));
  assert.match(html, /↑ ↓ choose · Enter confirm/);
});

test('free-text questions keep the reply input rather than showing permission choices', () => {
  const session = { ...machine.snapshot.sessions![0], confirm: false, question: 'Which file?' };
  const html = renderToStaticMarkup(createElement(RemoteThread, { machine: { ...machine, snapshot: { sessions: [session] } }, sessionId: session.id, csrf: 'csrf', loaded: true }));
  assert.match(html, /Which file\?/);
  assert.doesNotMatch(html, /Permission requested/);
  assert.match(html, /Reply to the question/);
});

test('sandbox approvals render before the thread input', async () => {
  const { ThreadChat } = await import('./thread-chat');
  const { HomeCacheProvider } = await import('./thread-navigation');
  const { ApprovalPrompt } = await import('./approval-prompt');
  const html = renderToStaticMarkup(createElement(HomeCacheProvider, null, createElement(ThreadChat, {
    endpoint: '/api/runs/1/chat', csrf: 'csrf', initial: [], title: 'Ask about this run', suggestions: [], workingKey: 'run-1', onChanged: () => {},
    aboveInput: createElement(ApprovalPrompt, { question: 'npm test', onDecision: async () => true }),
  })));
  assert.ok(html.indexOf('Permission requested') < html.indexOf('data-slot="prompt-box-input"'));
});
