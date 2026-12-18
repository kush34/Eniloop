import { BoxRenderable, TextRenderable, type CliRenderer, type Renderable, type TextareaRenderable } from '@opentui/core';
import { setPromptText } from './prompt-input.ts';
import { theme } from './theme.ts';

const commands = [
  { name: '/new', description: 'Start a session' },
  { name: '/sessions', description: 'List sessions' },
  { name: '/switch', description: 'Switch session' },
  { name: '/cancel', description: 'Cancel current task' },
  { name: '/context', description: 'Show context budget and summary' },
  { name: '/settings', description: 'Open settings' },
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
export function createCommandMenu(renderer: CliRenderer, layout: BoxRenderable, before: Renderable, input: TextareaRenderable) {
  const panel = new BoxRenderable(renderer, { width: '100%', height: 0, flexShrink: 0, flexDirection: 'column' });
  const nameWidth = Math.max(...commands.map(item => item.name.length)) + 5;
  const rows = Array.from({ length: 6 }, () => {
    const row = new BoxRenderable(renderer, { width: '100%', height: 0, flexDirection: 'row' });
    const name = new TextRenderable(renderer, { width: nameWidth, height: 1, content: '' });
    const description = new TextRenderable(renderer, { flexGrow: 1, height: 1, content: '' });
    row.add(name); row.add(description); panel.add(row);
    return { row, name, description };
  });
  layout.insertBefore(panel, before);
  let options: typeof commands = [], selected = 0, dismissed: string | undefined;
  const draw = () => {
    const first = Math.max(0, Math.min(selected - 5, options.length - 6));
    const visible = options.slice(first, first + 6);
    panel.height = visible.length;
    rows.forEach(({ row, name, description }, index) => {
      const item = visible[index];
      const active = first + index === selected;
      row.height = item ? 1 : 0;
      name.content = item ? `${active ? '❯' : ' '} ${item.name}` : '';
      description.content = item?.description ?? '';
      name.fg = active ? theme.accent : theme.text;
      description.fg = active ? theme.accent : theme.dim;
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
