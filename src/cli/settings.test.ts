import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadSettings, saveSettings } from './settings.ts';

test('CLI defaults persist and reject invalid settings', t => {
  const directory = mkdtempSync(join(tmpdir(), 'eniloop-settings-'));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = directory;
  t.after(() => { if (previous === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = previous; rmSync(directory, { recursive: true, force: true }); });
  assert.deepEqual(loadSettings(), {});
  saveSettings({ mode: 'plan', model: 'example-model', remoteUrl: 'https://example.com', remoteEnabled: true });
  assert.deepEqual(loadSettings(), { mode: 'plan', model: 'example-model', remoteUrl: 'https://example.com', remoteEnabled: true });
  saveSettings({ autoCollapse: false });
  assert.equal(loadSettings().autoCollapse, false);
  saveSettings({ autoCollapse: true, model: 'example-model' });
  assert.equal(loadSettings().autoCollapse, true);
  const path = join(directory, 'eniloop', 'settings.json');
  assert.match(readFileSync(path, 'utf8'), /example-model/);
  writeFileSync(path, '{"autoCollapse":"false"}');
  assert.throws(() => loadSettings(), /Invalid CLI settings/);
  writeFileSync(path, '{"mode":"invalid"}');
  assert.throws(() => loadSettings(), /Invalid CLI settings/);
});
