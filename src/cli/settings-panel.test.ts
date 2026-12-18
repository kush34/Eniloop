import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestRenderer } from '@opentui/core/testing';
import { createSettingsPanel, filterRows } from './settings-panel.ts';

test('filterRows matches labels case-insensitively', () => {
  const rows = [{ label: 'Auto-collapse tool calls', value: 'on' }, { label: 'Workflows on this computer', value: 'off' }];
  assert.deepEqual(filterRows(rows, ' WORK ').map(row => row.label), ['Workflows on this computer']);
  assert.equal(filterRows(rows, '').length, 2);
});

test('settings panel switches tabs, searches, and changes a value with enter', async () => {
  const screen = await createTestRenderer({ width: 100, height: 30 });
  let collapse = true;
  const { panel, focus } = createSettingsPanel(screen.renderer, { initial: 1, tabs: [
    { name: 'Status', rows: () => [{ label: 'Version', value: '1.2.3' }] },
    { name: 'Config', searchable: true, rows: () => [
      { label: 'Permission mode', value: 'auto', hint: 'Mode hint.', change: () => {} },
      { label: 'Auto-collapse tool calls', value: collapse ? 'on' : 'off', hint: 'Collapse hint.', change: () => { collapse = !collapse; } },
    ] },
  ] });
  screen.renderer.root.add(panel); focus();
  try {
    await screen.renderOnce();
    let frame = screen.captureCharFrame();
    assert.match(frame, /Settings\s+Status\s+Config/);
    assert.match(frame, /Search settings…/);
    assert.match(frame, /❯ Permission mode\s+auto/);
    assert.match(frame, /Mode hint\./);
    screen.mockInput.pressArrow('down'); await screen.renderOnce();
    assert.match(screen.captureCharFrame(), /❯ Auto-collapse tool calls\s+on/);
    screen.mockInput.pressEnter(); await screen.renderOnce();
    assert.equal(collapse, false);
    assert.match(screen.captureCharFrame(), /Auto-collapse tool calls\s+off/);
    await screen.mockInput.typeText('perm'); await screen.renderOnce();
    frame = screen.captureCharFrame();
    assert.match(frame, /⌕ perm/);
    assert.doesNotMatch(frame, /Auto-collapse/);
    await screen.mockInput.typeText('zzz'); await screen.renderOnce();
    assert.match(screen.captureCharFrame(), /No matching settings/);
    screen.mockInput.pressArrow('left'); await screen.renderOnce();
    frame = screen.captureCharFrame();
    assert.match(frame, /Version\s+1\.2\.3/);
    assert.doesNotMatch(frame, /Search settings/);
  } finally { await screen.dispose(); }
});
