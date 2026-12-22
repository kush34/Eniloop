import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RunDetail } from './run-detail';
import type { ExecutionRun } from '../lib/execution-data';

test('run duration counts to now while working, then stops at the last event', () => {
  const at = (seconds: number) => new Date(Date.now() - (754 - seconds) * 1000).toISOString();
  const took = (status: string) => {
    const run = { id: 1, status, title: 'Task', prompt: '', issue_number: null, created_at: at(0), events: [{ id: '1', kind: 'agent', message: 'Done.', attempt: 1, created_at: at(610) }] } as unknown as ExecutionRun;
    const html = renderToStaticMarkup(createElement(RunDetail, { run, onRefresh: () => {}, refreshing: false, refreshFailed: false }));
    return html.match(/<dt>Duration<\/dt><dd>(.*?)<\/dd>/)?.[1];
  };
  assert.match(took('inspecting')!, /^12m 3\ds$/);
  assert.equal(took('awaiting_approval'), '10m 10s');
  assert.equal(took('completed'), '10m 10s');
});
