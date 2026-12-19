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
  assert.ok(html.indexOf('Permission requested') < html.indexOf('data-slot="prompt-box-input"'));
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

test('an opening chat shows the sent message and thinking animation with the composer visible', async () => {
  const { ThreadChat } = await import('./thread-chat');
  const { HomeCacheProvider } = await import('./thread-navigation');
  const html = renderToStaticMarkup(createElement(HomeCacheProvider, null, createElement(ThreadChat, {
    endpoint: '/api/chats/1/messages', csrf: 'csrf', initial: [], title: 'Chat', opening: 'Explain the task.',
    suggestions: ['Ask a follow-up…'], workingKey: 'chat-1', onChanged: () => {},
  })));
  assert.match(html, /Explain the task\./);
  assert.match(html, /Thinking…/);
  assert.match(html, /data-slot="streaming-response-caret"/);
  assert.match(html, /data-slot="prompt-box-input"/);
});

test('remote transcript uses the web chat layout, activity and composer', () => {
  const session = { ...machine.snapshot.sessions![0], busy: true, confirm: false, question: undefined, questionId: undefined, runId: 'run-1', entries: [{ kind: 'message', role: 'user', text: 'Check it' }, { kind: 'notice', text: 'npm test', tool: 'shell' }, { kind: 'message', role: 'assistant', text: 'Done' }] };
  const html = renderToStaticMarkup(createElement(RemoteThread, { machine: { ...machine, snapshot: { sessions: [session] } }, sessionId: session.id, csrf: 'csrf', loaded: true }));
  assert.match(html, /class="thread-header"/);
  assert.match(html, /class="thread-ask-log"/);
  assert.match(html, /class="thread-ask-question">Check it/);
  assert.match(html, /data-slot="streaming-response"/);
  assert.match(html, /Execution activity/);
  assert.match(html, /<h2>Run command<\/h2><p>npm test/);
  assert.match(html, /data-slot="prompt-box-input"/);
  assert.match(html, /aria-label="Stop"/);
  assert.doesNotMatch(html, /aria-label="Send, hold to think harder"/);
  const idle = renderToStaticMarkup(createElement(RemoteThread, { machine: { ...machine, snapshot: { sessions: [{ ...session, busy: false }] } }, sessionId: session.id, csrf: 'csrf', loaded: true }));
  assert.match(idle, /aria-label="Send, hold to think harder"/);
});

test('CLI replies preserve GFM in history and show the full live snapshot immediately', () => {
  const markdown = '| Check | Result |\n| --- | --- |\n| Lint | Passed |\n\n- [x] Verified';
  const session = { ...machine.snapshot.sessions![0], confirm: false, question: undefined, questionId: undefined,
    entries: [{ kind: 'message', role: 'assistant', text: markdown }], liveText: 'Latest tool summary' };
  const html = renderToStaticMarkup(createElement(RemoteThread, { machine: { ...machine, snapshot: { sessions: [session] } }, sessionId: session.id, csrf: 'csrf', loaded: true }));
  assert.match(html, /<table>/);
  assert.match(html, /class="task-list-item"/);
  assert.match(html, /Latest tool summary/);
  assert.match(html, /data-slot="streaming-response-caret"/);
});

test('CLI replies only offer retry for prompts that can be sent as text', () => {
  const render = (text: string) => {
    const session = { ...machine.snapshot.sessions![0], busy: false, confirm: false, question: undefined, questionId: undefined, idleId: 'idle',
      entries: [{ kind: 'message', role: 'user', text }, { kind: 'message', role: 'assistant', text: 'Done' }] };
    return renderToStaticMarkup(createElement(RemoteThread, { machine: { ...machine, snapshot: { sessions: [session] } }, sessionId: session.id, csrf: 'csrf', loaded: true }));
  };
  assert.match(render('Check it'), /aria-label="Retry"/);
  assert.doesNotMatch(render('Check it\n[Attached: results.txt]'), /aria-label="Retry"/);
});
