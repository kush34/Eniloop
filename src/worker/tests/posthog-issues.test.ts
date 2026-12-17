import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { fetchPostHogIssues } from '../posthog/issues.ts';
import { classifyIssue } from '../posthog/classifier.ts';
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
  const client: ChatClient = { chatCompletions: async request => {
    assert.match(String(request.messages[1].content), /Broken checkout/);
    return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ verdict: 'needs_context', reason: 'Missing reproduction', missing: ['reproduction'] }) } }] };
  } };
  assert.deepEqual(await classifyIssue(issue, 'owner/repo', client, 'model'), { verdict: 'needs_context', reason: 'Missing reproduction', missing: ['reproduction'] });
  await assert.rejects(classifyIssue(issue, 'owner/repo', { chatCompletions: async () => ({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '{}' } }] }) }, 'model'), /incomplete/);
  await assert.rejects(classifyIssue(issue, 'owner/repo', { chatCompletions: async () => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"verdict":"suitable"}' } }] }) }, 'model'), /invalid/);
});

test('assesses active issues only and propagates classifier errors', async () => {
  const { assessPostHogIssues } = await import('../posthog/assess.ts');
  const fetcher: typeof fetch = async () => Response.json({ results: [issue, { ...issue, id: 'resolved', status: 'resolved' }] });
  let calls = 0;
  const client: ChatClient = { chatCompletions: async () => { calls++; return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"verdict":"needs_context","reason":"Need a trace","missing":["stack trace"]}' } }] }; } };
  const result = await assessPostHogIssues(config, 'owner/repo', client, 'model', fetcher);
  assert.equal(result.length, 1);
  assert.equal(result[0].issue.id, 'abc');
  assert.equal(calls, 1);
  await assert.rejects(assessPostHogIssues(config, 'owner/repo', { chatCompletions: async () => { throw new Error('model unavailable'); } }, 'model', fetcher), /model unavailable/);
});
