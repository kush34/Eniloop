import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { isShallowWorkspaceDestination, isWorkspaceTab } from './workspace-tabs.ts';

test('all main workspace sections support instant navigation', () => {
  for (const tab of ['home', 'loops', 'executions', 'tickets', 'rules', 'connectors', 'machines', 'settings']) {
    assert.equal(isWorkspaceTab(tab), true);
    assert.equal(isShallowWorkspaceDestination(`/?tab=${tab}`), true);
  }
  assert.equal(isWorkspaceTab('unknown'), false);
});

test('server-rendered detail and filter links still load their own data', () => {
  for (const url of ['/?tab=loops&workflow=new', '/?tab=tickets&repo=1', '/?tab=connectors&category=business', '/?tab=connectors&refresh=1', '/feedback/1']) {
    assert.equal(isShallowWorkspaceDestination(url), false, url);
  }
  assert.equal(isShallowWorkspaceDestination('/?tab=home&chat=1'), true);
  assert.equal(isShallowWorkspaceDestination('/?tab=executions&run=1'), true);
});
