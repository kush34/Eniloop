import { BoxRenderable, TextRenderable, type CliRenderer, type TextareaRenderable } from '@opentui/core';
import { setPromptText } from './prompt-input.ts';

const commands = [
  { name: '/new', description: 'Start a session' },
  { name: '/sessions', description: 'List sessions' },
  { name: '/switch', description: 'Switch session' },
  { name: '/cancel', description: 'Cancel current task' },
  { name: '/context', description: 'Show context budget and summary' },
  { name: '/settings', description: 'Configure tool call display' },
  { name: '/attach', description: 'Attach a file to the next message' },
  { name: '/model', description: 'Choose a model' },
  { name: '/mode', description: 'Change permission mode' },
  { name: '/remote', description: 'Connect remote control' },
  { name: '/clear', description: 'Clear conversation context' },
  { name: '/update', description: 'Update Eniloop and restart' },
  { name: '/help', description: 'Show help' },
  { name: '/exit', description: 'Exit Eniloop' },
  { name: '/quit', description: 'Exit Eniloop' },
];

/** Keep focus in the editor so typing continues to filter the command menu. */
export function createCommandMenu(renderer: CliRenderer, layout: BoxRenderable, before: TextRenderable, input: TextareaRenderable) {
  const panel = new BoxRenderable(renderer, { width: '100%', height: 0, flexShrink: 0, flexDirection: 'column' });
  const rows = Array.from({ length: 6 }, () => new TextRenderable(renderer, { width: '100%', height: 0, content: '' }));
  for (const row of rows) panel.add(row);
  layout.insertBefore(panel, before);
  let options: typeof commands = [], selected = 0, dismissed: string | undefined;
  const draw = () => {
    const first = Math.max(0, Math.min(selected - 5, options.length - 6));
    const visible = options.slice(first, first + 6);
    panel.height = visible.length;
    rows.forEach((row, index) => {
      const item = visible[index];
      const active = first + index === selected;
      row.height = item ? 1 : 0;
      row.content = item ? `${active ? '›' : ' '} ${item.name}  ${item.description}` : '';
      row.bg = active && item ? '#314155' : 'transparent';
      row.fg = active && item ? '#ffffff' : '#aab6c7';
    });
  };
  const previousChange = input.onContentChange;
  input.onContentChange = event => {
    previousChange?.(event);
    const value = input.plainText;
    if (dismissed !== value) dismissed = undefined;
    options = dismissed === value || !/^\/[a-z]*$/i.test(value) ? [] : commands.filter(item => item.name.startsWith(value.toLowerCase()));
    selected = 0; draw();
  };
  renderer.keyInput.on('keypress', key => {
    if (!options.length || key.shift || key.ctrl || key.meta) return;
    if (key.name === 'up' || key.name === 'down') {
      key.preventDefault();
      selected = (selected + (key.name === 'down' ? 1 : -1) + options.length) % options.length;
      draw();
    } else if (key.name === 'escape') {
      key.preventDefault(); dismissed = input.plainText; options = []; draw();
    }
  });
  return {
    isOpen: () => options.length > 0,
    accept: () => {
      const choice = options[selected];
      if (!choice) return false;
      dismissed = choice.name;
      setPromptText(input, choice.name);
      options = []; draw();
      return true;
    },
  };
}
