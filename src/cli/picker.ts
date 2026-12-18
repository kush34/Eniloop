import { BoxRenderable, TextAttributes, TextRenderable, type CliRenderer } from '@opentui/core';
import { theme } from './theme.ts';

export type PickerItem = { label: string; description?: string; current?: boolean };
type PickerOptions = { title: string; subtitle?: string; items: PickerItem[]; selected?: number; footer?: string; maxRows?: number; onSelect: (index: number) => void };

/** Numbered list with a top rule, in the same style as the slash-command menu. Call `focus()` to receive keys. */
export function createPicker(renderer: CliRenderer, { title, subtitle, items, selected = 0, footer = '↑/↓ to navigate · enter to select · esc to cancel', maxRows = 8, onSelect }: PickerOptions) {
  const rows = Math.max(1, Math.min(items.length, maxRows, renderer.height - 10));
  const labelWidth = Math.max(...items.map(item => item.label.length + (item.current ? 2 : 0))) + 2;
  const panel = new BoxRenderable(renderer, { width: '100%', flexShrink: 0, flexDirection: 'column', border: ['top'], borderColor: theme.strongRule, focusable: true });
  panel.add(new TextRenderable(renderer, { content: title, height: 1, marginTop: 1, attributes: TextAttributes.BOLD }));
  if (subtitle) panel.add(new TextRenderable(renderer, { content: subtitle, height: 1, fg: theme.dim }));
  const list = new BoxRenderable(renderer, { width: '100%', height: rows, flexDirection: 'column', marginTop: 1 });
  const cells = Array.from({ length: rows }, () => {
    const row = new BoxRenderable(renderer, { width: '100%', height: 1, flexDirection: 'row' });
    const index = new TextRenderable(renderer, { width: 5, height: 1, content: '' });
    const label = new TextRenderable(renderer, { width: labelWidth, height: 1, content: '' });
    const description = new TextRenderable(renderer, { flexGrow: 1, height: 1, content: '' });
    row.add(index); row.add(label); row.add(description); list.add(row);
    return { index, label, description };
  });
  panel.add(list);
  panel.add(new TextRenderable(renderer, { content: footer, height: 1, marginTop: 1, fg: theme.dim }));
  let active = Math.max(0, Math.min(selected, items.length - 1));
  const draw = () => {
    const first = Math.max(0, Math.min(active - rows + 1, items.length - rows));
    cells.forEach((cell, offset) => {
      const position = first + offset, item = items[position], on = position === active;
      cell.index.content = item ? `${on ? '❯' : ' '} ${position < 9 ? `${position + 1}.` : '  '}` : '';
      cell.label.content = item ? `${item.label}${item.current ? ' ✓' : ''}` : '';
      cell.description.content = item?.description ?? '';
      cell.index.fg = on ? theme.accent : theme.dim;
      cell.label.fg = on || item?.current ? theme.accent : theme.text;
      cell.description.fg = on ? theme.accent : theme.dim;
    });
  };
  panel.onKeyDown = key => {
    if (key.ctrl || key.meta || key.shift) return;
    if (key.name === 'up' || key.name === 'down') { key.preventDefault(); active = (active + (key.name === 'down' ? 1 : -1) + items.length) % items.length; draw(); }
    else if (key.name === 'return' || key.name === 'kpenter' || key.name === 'linefeed') { key.preventDefault(); onSelect(active); }
    else if (/^[1-9]$/.test(key.name) && Number(key.name) <= items.length) { key.preventDefault(); onSelect(Number(key.name) - 1); }
  };
  draw();
  return { panel, focus: () => panel.focus() };
}
