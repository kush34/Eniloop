import { BoxRenderable, CliRenderEvents, MarkdownRenderable, RGBA, ScrollBoxRenderable, SelectRenderable, SelectRenderableEvents, SyntaxStyle, TextRenderable, createCliRenderer } from '@opentui/core';
import type { ChatMessage, SIEClient } from '@superlinked/sie-sdk';
import { runLocalAgent } from './agent.ts';
import { PromptHistory } from './prompt-history.ts';
import { createPromptInput, setPromptText } from './prompt-input.ts';

import { modes, nextMode, type Mode } from './modes.ts';
import { findModelChoice, modelLabel, topModels, type ModelChoice } from './models.ts';
const colors: Record<Mode, string> = { supervised: '#e5b567', auto: '#74c99a', plan: '#73c9e8' };

/** Interactive OpenTUI session. The input and status stay outside the scrollable transcript. */
export async function interactiveSession(client: SIEClient, initialModel: string, initialMode: Mode = 'supervised') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Interactive mode requires a terminal.');
  const renderer = await createCliRenderer({ exitOnCtrlC: true, useMouse: true });
  const history: ChatMessage[] = [];
  const prompts = new PromptHistory();
  let mode = initialMode, model = initialModel, activity = 'Ready', busy = false;
  let pending: ((answer: string) => void) | undefined;
  let selector: BoxRenderable | undefined;
  const style = SyntaxStyle.fromStyles({
    'markup.heading.1': { fg: RGBA.fromHex('#73c9e8'), bold: true },
    'markup.list': { fg: RGBA.fromHex('#74c99a') },
    'markup.raw': { fg: RGBA.fromHex('#e5b567') },
    default: { fg: RGBA.fromHex('#e7e7e7') }
  }, renderer.nativeScene);
  const layout = new BoxRenderable(renderer, { width: '100%', height: '100%', flexDirection: 'column', paddingX: 2, paddingY: 1 });
  const transcript = new ScrollBoxRenderable(renderer, { width: '100%', flexGrow: 1, flexBasis: 0, minHeight: 0, stickyScroll: true, stickyStart: 'bottom' });
  const status = new TextRenderable(renderer, { width: '100%', height: 1, flexShrink: 0, marginTop: 1, content: '' });
  const input = createPromptInput(renderer, () => submitInput());
  layout.add(transcript); layout.add(status); layout.add(input); renderer.root.add(layout);
  const updateStatus = () => { status.content = `● ${mode.toUpperCase()}  ·  ${modelLabel(model)}  ·  ${activity}  ·  Shift+Tab to switch`; status.fg = colors[mode]; };
  let id = 0;
  const say = (text: string) => {
    transcript.add(new TextRenderable(renderer, { id: `message-${id++}`, width: '100%', content: text, wrapMode: 'word' }));
  };
  const sayMessage = (role: 'user' | 'assistant', text: string, modelName?: string) => {
    const user = role === 'user';
    const block = new BoxRenderable(renderer, {
      id: `message-${id++}`, width: '100%', flexDirection: 'column',
      border: ['left'], borderColor: user ? '#73c9e8' : '#74c99a', paddingLeft: 1, marginBottom: 1
    });
    block.add(new TextRenderable(renderer, {
      width: '100%', content: user ? 'YOU' : `ENILOOP · ${modelLabel(modelName ?? model)}`,
      fg: user ? '#73c9e8' : '#74c99a'
    }));
    if (user) block.add(new TextRenderable(renderer, { width: '100%', content: text, wrapMode: 'word' }));
    else block.add(new MarkdownRenderable(renderer, { width: '100%', content: text, syntaxStyle: style, conceal: true }));
    transcript.add(block);
  };
  const closeSelector = () => {
    if (!selector) return;
    const previous = selector; selector = undefined;
    layout.remove(previous); previous.destroy(); input.focus();
  };
  const openSelector = (choices: ModelChoice[]) => {
    const panel = new BoxRenderable(renderer, { width: '100%', height: choices.length + 1, flexDirection: 'column', flexShrink: 0 });
    panel.add(new TextRenderable(renderer, { width: '100%', height: 1, content: 'Choose a model · ↑/↓ select · Enter confirm · Esc cancel' }));
    const menu = new SelectRenderable(renderer, {
      width: '100%', height: choices.length, options: choices.map(choice => ({ name: choice.name, description: '', value: choice.id })),
      selectedIndex: Math.max(0, choices.findIndex(choice => choice.id === model)), showDescription: false,
      selectedBackgroundColor: '#314155', selectedTextColor: '#ffffff'
    });
    menu.on(SelectRenderableEvents.ITEM_SELECTED, (index: number) => {
      const choice = choices[index];
      if (!choice) return;
      model = choice.id; closeSelector(); updateStatus(); say(`Model: ${choice.name}`);
    });
    panel.add(menu); selector = panel; layout.insertBefore(panel, status); menu.focus();
  };
  const close = () => { if (pending) { pending(''); pending = undefined; } renderer.destroy(); };
  say('Eniloop · /help for commands'); updateStatus(); input.focus();
  renderer.keyInput.on('keypress', key => {
    if (!selector && !pending && !busy && (key.name === 'up' || key.name === 'down')) {
      const row = input.scrollY + input.visualCursor.visualRow;
      const atBoundary = key.name === 'up' ? row === 0 : row >= input.editorView.getTotalVirtualLineCount() - 1;
      if (atBoundary && !key.shift && !key.ctrl && !key.meta) {
        key.preventDefault();
        setPromptText(input, key.name === 'up' ? prompts.previous(input.plainText) : prompts.next(input.plainText));
        return;
      }
    }
    if (selector && key.name === 'escape') { key.preventDefault(); closeSelector(); return; }
    if (key.name === 'tab' && key.shift) { key.preventDefault(); if (!busy) { mode = nextMode(mode); updateStatus(); } }
    else if (key.name === 'pageup') { key.preventDefault(); transcript.scrollBy(-1, 'viewport'); }
    else if (key.name === 'pagedown') { key.preventDefault(); transcript.scrollBy(1, 'viewport'); }
  });
  function submitInput() {
    const value = input.plainText;
    setPromptText(input, '');
    if (pending) { const resolve = pending; pending = undefined; resolve(value); return; }
    if (busy) return;
    const message = value.trim();
    if (!message) return;
    prompts.add(message);
    if (message === '/exit' || message === '/quit') { close(); return; }
    if (message === '/help') { say('/model  Select a model with arrow keys\n/mode [supervised|auto|plan]  Change mode\n/clear  Clear conversation\n/exit  Quit\nShift+Tab  Cycle modes · Page Up/Down or mouse wheel  Scroll'); return; }
    if (message === '/clear') { history.length = 0; say('Conversation cleared.'); return; }
    if (message === '/mode' || message.startsWith('/mode ')) {
      const selected = message.slice(5).trim();
      if (!selected) say(`Mode: ${mode}`);
      else if (modes.some(item => item === selected)) { mode = selected as Mode; updateStatus(); }
      else say('Use /mode supervised, /mode auto, or /mode plan.');
      return;
    }
    if (message === '/model' || message.startsWith('/model ')) {
      const selected = message.slice(6).trim();
      busy = true;
      void client.listModels().then(items => {
        const choices = topModels(items);
        if (!choices.length) { say('No tool-capable models are available.'); return; }
        if (selected) {
          const choice = findModelChoice(choices, selected);
          if (!choice) { say('Choose one of the three models using /model <number or name>.'); return; }
          model = choice.id; updateStatus(); say(`Model: ${choice.name}`);
        } else openSelector(choices);
      }).catch(error => say(`Could not list models: ${error instanceof Error ? error.message : 'Unknown error'}`)).finally(() => { busy = false; });
      return;
    }
    if (message.startsWith('/')) { say('Unknown command. Use /help.'); return; }
    busy = true; sayMessage('user', message);
    const promptUser = async (question: string) => { say(question); return new Promise<string>(resolve => { pending = resolve; }); };
    void runLocalAgent({ client, model, prompt: message, mode, history, promptUser,
      onState: state => { activity = ({ thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for input', done: 'Done' })[state]; updateStatus(); },
      onCommand: command => { if (mode !== 'supervised') say(`$ ${command}`); }
    }).then(answer => sayMessage('assistant', answer, model)).catch(error => { activity = 'Error'; updateStatus(); say(`Error: ${error instanceof Error ? error.message : 'Agent failed.'}`); }).finally(() => { busy = false; });
  }
  await new Promise<void>(resolve => renderer.once(CliRenderEvents.DESTROY, () => resolve()));
}
