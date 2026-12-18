import { BoxRenderable, TextAttributes, TextRenderable, type CliRenderer } from '@opentui/core';
import { theme } from './theme.ts';

/** One line of the panel. Rows without `change` are read-only (the Status tab). */
export type SettingRow = { label: string; value: string; hint?: string; change?: () => void };
type Tab = { name: string; rows: () => SettingRow[]; searchable?: boolean };
const dark = '#101214';

/** Case-insensitive match on the label, so typing "work" finds "Workflows on this computer". */
export function filterRows(rows: SettingRow[], query: string) {
  const needle = query.trim().toLowerCase();
  return needle ? rows.filter(row => row.label.toLowerCase().includes(needle)) : rows;
}

/** Tabbed settings list: ←/→ or tab switch tabs, ↑/↓ move, typing searches, enter changes the selected value. */
export function createSettingsPanel(renderer: CliRenderer, { tabs, initial = 0 }: { tabs: Tab[]; initial?: number }) {
  const rowCount = Math.max(1, Math.min(10, renderer.height - 12, Math.max(...tabs.map(tab => tab.rows().length))));
  const panel = new BoxRenderable(renderer, { width: '100%', flexShrink: 0, flexDirection: 'column', border: ['top'], borderColor: theme.strongRule, focusable: true });
  const tabBar = new BoxRenderable(renderer, { width: '100%', height: 1, marginTop: 1, flexDirection: 'row' });
  tabBar.add(new TextRenderable(renderer, { content: 'Settings', width: 10, height: 1, attributes: TextAttributes.BOLD }));
  const tabLabels = tabs.map(tab => {
    const label = new TextRenderable(renderer, { content: ` ${tab.name} `, width: tab.name.length + 3, height: 1 });
    tabBar.add(label); return label;
  });
  const search = new TextRenderable(renderer, { content: '', height: 1, marginTop: 1 });
  const list = new BoxRenderable(renderer, { width: '100%', height: rowCount, flexDirection: 'column', marginTop: 1 });
  const cells = Array.from({ length: rowCount }, () => {
    const row = new BoxRenderable(renderer, { width: '100%', height: 1, flexDirection: 'row' });
    const pointer = new TextRenderable(renderer, { width: 2, height: 1, content: '' });
    const label = new TextRenderable(renderer, { width: 36, height: 1, content: '' });
    const value = new TextRenderable(renderer, { flexGrow: 1, height: 1, content: '' });
    row.add(pointer); row.add(label); row.add(value); list.add(row);
    return { pointer, label, value };
  });
  const hint = new TextRenderable(renderer, { content: '', height: 1, marginTop: 1, fg: theme.dim });
  const footer = new TextRenderable(renderer, { content: '', height: 1, marginTop: 1, fg: theme.dim });
  for (const child of [tabBar, search, list, hint, footer]) panel.add(child);

  let tab = Math.max(0, Math.min(initial, tabs.length - 1)), query = '', active = 0;
  const visible = () => { const current = tabs[tab]; const rows = current.rows(); return current.searchable ? filterRows(rows, query) : rows; };
  const draw = () => {
    const rows = visible();
    active = Math.max(0, Math.min(active, rows.length - 1));
    tabLabels.forEach((label, index) => { const on = index === tab; label.fg = on ? dark : theme.dim; label.bg = on ? theme.accent : undefined; });
    const searchable = tabs[tab].searchable === true;
    search.content = searchable ? `⌕ ${query || 'Search settings…'}` : '';
    search.fg = query ? theme.text : theme.dim;
    search.height = searchable ? 1 : 0; search.marginTop = searchable ? 1 : 0;
    const first = Math.max(0, Math.min(active - rowCount + 1, rows.length - rowCount));
    cells.forEach((cell, offset) => {
      const position = first + offset, row = rows[position], on = position === active && row !== undefined;
      cell.pointer.content = on ? '❯' : '';
      cell.label.content = row?.label ?? (offset === 0 && !rows.length ? 'No matching settings' : '');
      cell.value.content = row?.value ?? '';
      cell.pointer.fg = theme.accent;
      cell.label.fg = on ? theme.accent : row ? theme.text : theme.dim;
      cell.value.fg = on ? theme.accent : theme.dim;
    });
    hint.content = rows[active]?.hint ?? '';
    footer.content = rows[active]?.change ? '↑/↓ navigate · enter change · ←/→ switch tab · type to search · esc close' : '↑/↓ navigate · ←/→ switch tab · esc close';
  };
  const switchTab = (step: number) => { tab = (tab + step + tabs.length) % tabs.length; query = ''; active = 0; draw(); };
  panel.onKeyDown = key => {
    if (key.ctrl || key.meta) return;
    const rows = visible();
    if (key.name === 'left' || key.name === 'right') { key.preventDefault(); switchTab(key.name === 'right' ? 1 : -1); }
    else if (key.name === 'tab') { key.preventDefault(); switchTab(key.shift ? -1 : 1); }
    else if ((key.name === 'up' || key.name === 'down') && rows.length) { key.preventDefault(); active = (active + (key.name === 'down' ? 1 : -1) + rows.length) % rows.length; draw(); }
    else if (key.name === 'return' || key.name === 'kpenter' || key.name === 'linefeed') { key.preventDefault(); rows[active]?.change?.(); draw(); }
    else if (tabs[tab].searchable && key.name === 'backspace') { key.preventDefault(); query = query.slice(0, -1); draw(); }
    else if (tabs[tab].searchable && key.sequence.length === 1 && key.sequence >= ' ' && key.sequence !== '\x7f') { key.preventDefault(); query += key.sequence; active = 0; draw(); }
  };
  draw();
  return { panel, focus: () => panel.focus(), redraw: draw };
}
