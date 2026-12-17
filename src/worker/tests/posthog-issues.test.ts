import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { fetchPostHogIssues } from '../posthog/issues.ts';
import { classifyDecision, classifyIssue } from '../posthog/classifier.ts';
import { createPostHogIssue } from '../posthog/github-issue.ts';
import type { ChatClient } from '../agent/agent.ts';

const config = { host: 'https://us.posthog.com', projectId: '123', apiKey: 'secret' };
const issue = { id: 'abc', name: 'TypeError', description: 'Broken checkout', status: 'active' };

test('imports a bounded page of PostHog issues using bearer authentication', async () => {
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://us.posthog.com/api/projects/123/error_tracking/issues/?limit=50&offset=0');
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer secret');
    assert.equal(init?.redirect, 'error');
    return Response.json({ results: [issue], next: 'https://elsewhere.test/' });
  };
  assert.deepEqual(await fetchPostHogIssues(config, fetcher), { issues: [issue], hasMore: true });
  const dated = await fetchPostHogIssues(config, async () => Response.json({ results: [{ ...issue, first_seen: '2026-12-17T02:47:12Z' }] }));
  assert.equal(dated.issues[0].firstSeen, '2026-12-17T02:47:12Z');
  await assert.rejects(fetchPostHogIssues({ ...config, host: 'http://example.test' }, fetcher), /cloud origin/);
  await assert.rejects(fetchPostHogIssues(config, async () => new Response('', { status: 401 })), /401/);
  await assert.rejects(fetchPostHogIssues(config, async () => Response.json({ results: [{}] })), /Unexpected PostHog issue/);
});

test('classifies issue data and rejects incomplete or malformed model output', async () => {
  const answer = { verdict: 'needs_context', reason: 'Missing reproduction', missing: ['reproduction'], complexity: 3, human_input: 'required' };
  const client: ChatClient = { chatCompletions: async request => {
    assert.match(String(request.messages[1].content), /Broken checkout/);
    return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer) } }] };
  } };
  assert.deepEqual(await classifyIssue(issue, 'owner/repo', client, 'model'), { verdict: 'needs_context', reason: 'Missing reproduction', missing: ['reproduction'], complexity: 3, humanInput: 'required' });
  await assert.rejects(classifyIssue(issue, 'owner/repo', { chatCompletions: async () => ({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '{}' } }] }) }, 'model'), /incomplete/);
  await assert.rejects(classifyIssue(issue, 'owner/repo', { chatCompletions: async () => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"verdict":"suitable"}' } }] }) }, 'model'), /invalid/);
  for (const invalid of [{ ...answer, complexity: 6 }, { ...answer, complexity: 1.5 }, { ...answer, human_input: 'some' }]) {
    await assert.rejects(classifyIssue(issue, 'owner/repo', { chatCompletions: async () => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(invalid) } }] }) }, 'model'), /invalid/);
  }
});

test('classification policy gates issue creation and auto-merge', () => {
  const simple = { verdict: 'suitable' as const, reason: 'Small fix', missing: [], complexity: 2, humanInput: 'none' as const };
  assert.deepEqual(classifyDecision(simple, { maxComplexity: 2, autoMerge: true }), { ...simple, pass: true, autoMerge: true });
  assert.equal(classifyDecision(simple, { maxComplexity: 2, autoMerge: false }).autoMerge, false);
  assert.equal(classifyDecision({ ...simple, complexity: 3 }, { maxComplexity: 2, autoMerge: true }).pass, false);
  assert.equal(classifyDecision({ ...simple, humanInput: 'review' }, { maxComplexity: 2, autoMerge: true }).pass, true);
  assert.equal(classifyDecision({ ...simple, humanInput: 'review' }, { maxComplexity: 2, autoMerge: true }).autoMerge, false);
  assert.equal(classifyDecision({ ...simple, humanInput: 'required' }, { maxComplexity: 2, autoMerge: true }).pass, false);
  assert.equal(classifyDecision({ ...simple, verdict: 'unsuitable' }, { maxComplexity: 2, autoMerge: true }).pass, false);
});

test('assesses active issues only and propagates classifier errors', async () => {
  const { assessPostHogIssues } = await import('../posthog/assess.ts');
  const fetcher: typeof fetch = async () => Response.json({ results: [issue, { ...issue, id: 'resolved', status: 'resolved' }] });
  let calls = 0;
  const client: ChatClient = { chatCompletions: async () => { calls++; return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"verdict":"needs_context","reason":"Need a trace","missing":["stack trace"],"complexity":1,"human_input":"review"}' } }] }; } };
  const result = await assessPostHogIssues(config, 'owner/repo', client, 'model', fetcher);
  assert.equal(result.length, 1);
  assert.equal(result[0].issue.id, 'abc');
  assert.equal(result[0].assessment.humanInput, 'review');
  assert.equal(calls, 1);
  await assert.rejects(assessPostHogIssues(config, 'owner/repo', { chatCompletions: async () => { throw new Error('model unavailable'); } }, 'model', fetcher), /model unavailable/);
});

test('creates a GitHub issue from a PostHog error with labels and classification context', async () => {
  const created = await createPostHogIssue('owner/repo', { id: 'err-1', name: 'TypeError\non checkout', description: 'Boom', url: 'https://us.posthog.com/project/1/error_tracking/err-1' }, ['bug', 'bug', ''], 'token', async (url, init) => {
    assert.equal(url, 'https://api.github.com/repos/owner/repo/issues');
    assert.equal(init?.method, 'POST');
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer token');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.title, 'TypeError on checkout');
    assert.deepEqual(body.labels, ['bug']);
    assert.match(body.body, /Classification: suitable · complexity 2\/5 · human input: none/);
    assert.match(body.body, /PostHog error: https:\/\/us\.posthog\.com/);
    return Response.json({ number: 4, html_url: 'https://github.com/owner/repo/issues/4' });
  }, { verdict: 'suitable', reason: 'Small fix', missing: [], complexity: 2, humanInput: 'none', pass: true, autoMerge: true });
  assert.deepEqual(created, { number: 4, url: 'https://github.com/owner/repo/issues/4' });
  await assert.rejects(createPostHogIssue('owner/repo', { id: 'x', name: '', description: '', url: 'https://x' }, [], 'token', async () => Response.json({})), /Invalid PostHog error/);
  await assert.rejects(createPostHogIssue('owner/repo', { id: 'x', name: 'n', description: 'd', url: 'https://x' }, [], 'token', async () => new Response('', { status: 403 })), /HTTP 403/);
});
