import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { loadRules, rulesPrompt, type AppliedRule } from '../feedback/rules.ts';
import { runAgent, type ChatRequest } from '../agent/agent.ts';
import { fakePool } from './test-support.ts';

const rule = (n: number, extra: Partial<AppliedRule> = {}): AppliedRule => ({ id: `id-${n}`, rule_key: `k${n}`, version: 1, title: `Title ${n}`, instructions: `Do thing ${n}.`, ...extra });

test('no rules add nothing to the prompt', () => {
  assert.deepEqual(rulesPrompt([]), { prompt: '', applied: [] });
});

test('rules are delimited, numbered and all reported as applied', () => {
  const { prompt, applied } = rulesPrompt([rule(1), rule(2)]);
  assert.equal(applied.length, 2);
  assert.match(prompt, /<approved_rules>\n\[1\] Title 1\nDo thing 1\.\n\n\[2\] Title 2\nDo thing 2\.\n<\/approved_rules>/);
});

test('a run is blocked when enabled rules exceed the prompt limit', () => {
  const big = (n: number) => rule(n, { instructions: 'x'.repeat(4000) });
  assert.throws(() => rulesPrompt([big(1), big(2), big(3), rule(4)]), /Enabled repository rules exceed/);
});

test('loadRules asks for the latest version per key, then enabled, for the repository', async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const pool = fakePool((sql, values) => { calls.push({ sql, values }); return { rows: [rule(1)] }; });
  assert.deepEqual(await loadRules(pool, 42), [rule(1)]);
  assert.deepEqual(calls[0].values, [42]);
  assert.match(calls[0].sql, /DISTINCT ON \(rule_key\)[\s\S]*ORDER BY rule_key, version DESC[\s\S]*\) latest WHERE enabled/);
});

test('the agent system prompt includes the rules block', async () => {
  const sent: string[] = [];
  const client = { chatCompletions: async ({ messages }: ChatRequest) => { sent.push(String(messages[0].content)); return { choices: [{ finish_reason: 'stop' as const, message: { role: 'assistant' as const, content: 'Done.' } }] }; } };
  const idle = { commands: { run: async () => ({ exitCode: 0, stdout: '', stderr: '' }) } };
  await runAgent(client, idle, { title: 'Fix' }, undefined, 'model');
  await runAgent(client, idle, { title: 'Fix' }, undefined, 'model', undefined, [], rulesPrompt([rule(1)]).prompt);
  assert.ok(!sent[0].includes('approved_rules'));
  assert.match(sent[1], /<approved_rules>\n\[1\] Title 1\nDo thing 1\./);
});
