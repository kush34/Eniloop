import { theme } from './theme.ts';
import { BoxRenderable, TextRenderable, type CliRenderer } from '@opentui/core';

export type ConfirmChoice = 'yes' | 'no';

export function moveConfirmChoice(key: { name: string; ctrl: boolean; meta: boolean; shift: boolean; preventDefault(): void }, choice: ConfirmChoice | undefined): ConfirmChoice | undefined {
  if (!choice || key.ctrl || key.meta || key.shift || (key.name !== 'left' && key.name !== 'right')) return choice;
  key.preventDefault();
  return key.name === 'left' ? 'yes' : 'no';
}

export function createConfirmSelector(renderer: CliRenderer) {
  const panel = new BoxRenderable(renderer, { width: '100%', height: 0, flexDirection: 'row', flexShrink: 0 });
  const yes = new TextRenderable(renderer, { content: ' Yes ', width: 5, height: 1 });
  const no = new TextRenderable(renderer, { content: ' No ', width: 4, height: 1 });
  const hint = new TextRenderable(renderer, { content: '  ←/→ select · Enter confirm', height: 1, flexGrow: 1 });
  panel.add(yes); panel.add(no); panel.add(hint);
  const update = (choice?: ConfirmChoice) => {
    panel.height = choice ? 1 : 0; panel.visible = !!choice;
    yes.bg = choice === 'yes' ? theme.accent : 'transparent'; yes.fg = choice === 'yes' ? '#111112' : theme.dim;
    no.bg = choice === 'no' ? theme.accent : 'transparent'; no.fg = choice === 'no' ? '#111112' : theme.dim;
  };
  update();
  return { panel, update };
}
