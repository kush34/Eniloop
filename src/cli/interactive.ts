import { BoxRenderable, CliRenderEvents, MarkdownRenderable, RGBA, ScrollBoxRenderable, SelectRenderable, SelectRenderableEvents, SyntaxStyle, TextRenderable, createCliRenderer } from '@opentui/core';
import type { SIEClient } from '@superlinked/sie-sdk';
import { runLocalAgent } from './agent.ts';
import { PromptHistory } from './prompt-history.ts';
import { newSession, SessionStore, type SavedSession } from './sessions.ts';
import { createPromptInput, setPromptText } from './prompt-input.ts';
import { createCommandMenu } from './command-menu.ts';
import { generateSessionTitle } from './session-title.ts';
import { createSessionSelector } from './session-selector.ts';

import { modes, nextMode, type Mode } from './modes.ts';
import { findModelChoice, modelLabel, topModels, type ModelChoice } from './models.ts';
const colors: Record<Mode, string> = { supervised: '#e5b567', auto: '#74c99a', plan: '#73c9e8' };

/** Interactive OpenTUI session. The input and status stay outside the scrollable transcript. */
export async function interactiveSession(client: SIEClient, initialModel: string, initialMode: Mode = 'supervised') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Interactive mode requires a terminal.');
  const renderer = await createCliRenderer({ exitOnCtrlC: true, useMouse: true });
  type Session = SavedSession & { busy: boolean; activity: string; prompts: PromptHistory; pending?: (answer: string) => void; question?: string };
  const store = new SessionStore();
  const sessions: Session[] = store.load().map(item => ({ ...item, busy: false, activity: 'Ready', prompts: new PromptHistory() }));
  const createSession = (): Session => { const session: Session = { ...newSession(), busy: false, activity: 'Ready', prompts: new PromptHistory() }; sessions.unshift(session); return session; };
  let current = createSession();
  let mode = initialMode, model = initialModel, selectingModel = false;
  const persist = () => store.save(sessions.map(({ id, title, history, updatedAt }) => ({ id, title, history, updatedAt })));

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
  const commandMenu = createCommandMenu(renderer, layout, status, input);
  const updateStatus = () => { status.content = `● ${mode.toUpperCase()}  ·  ${modelLabel(model)}  ·  ${current.title} (${current.id}) · ${current.activity}  ·  Shift+Tab to switch mode`; status.fg = colors[mode]; };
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
  const switchSession = (session: Session) => {
    current = session; say(`Switched to ${current.id} · ${current.title}.`);
    for (const item of current.history) if ((item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && item.content) sayMessage(item.role, item.content);
    if (current.pending) say(current.question ?? 'This session is waiting for input.');
    updateStatus();
  };
  const openSessions = () => {
    const { panel, menu } = createSessionSelector(renderer, sessions, current.id, id => {
      const session = sessions.find(item => item.id === id);
      if (session) { closeSelector(); switchSession(session); }
    });
    selector = panel; layout.insertBefore(panel, status); menu.focus();
  };
  const close = () => { if (sessions.some(session => session.busy)) { say('A session is still running. Wait for it to finish before exiting.'); return; } renderer.destroy(); };
  say('Eniloop · /help for commands'); updateStatus(); input.focus();
  renderer.keyInput.on('keypress', key => {
    if (commandMenu.isOpen() && (key.name === 'up' || key.name === 'down')) return;
    if (!selector && !current.pending && !current.busy && (key.name === 'up' || key.name === 'down')) {
      const row = input.scrollY + input.visualCursor.visualRow;
      const atBoundary = key.name === 'up' ? row === 0 : row >= input.editorView.getTotalVirtualLineCount() - 1;
      if (atBoundary && !key.shift && !key.ctrl && !key.meta) {
        key.preventDefault();
        setPromptText(input, key.name === 'up' ? current.prompts.previous(input.plainText) : current.prompts.next(input.plainText));
        return;
      }
    }
    if (selector && key.name === 'escape') { key.preventDefault(); closeSelector(); return; }
    if (key.name === 'tab' && key.shift) { key.preventDefault(); if (!current.busy) { mode = nextMode(mode); updateStatus(); } }
    else if (key.name === 'pageup') { key.preventDefault(); transcript.scrollBy(-1, 'viewport'); }
    else if (key.name === 'pagedown') { key.preventDefault(); transcript.scrollBy(1, 'viewport'); }
  });
  function submitInput() {
    if (commandMenu.accept()) { if (input.plainText === '/sessions') submitInput(); return; }
    const value = input.plainText;
    setPromptText(input, '');
    const message = value.trim();
    if (!message) return;
    if (message === '/sessions') { openSessions(); return; }
    if (message === '/new') { current = createSession(); persist(); say(`New session ${current.id}.`); updateStatus(); return; }
    if (message.startsWith('/switch ')) {
      const key = message.slice(8).trim();
      const matches = sessions.filter(session => session.id.startsWith(key));
      if (!key || matches.length !== 1) { say('Use /sessions, then /switch <session id>.'); return; }
      switchSession(matches[0]); return;
    }
    if (current.pending) { const resolve = current.pending; current.pending = undefined; current.question = undefined; resolve(value); return; }
    if (message === '/exit' || message === '/quit') { close(); return; }
    if (message === '/help') { say('/new  Create a session\n/sessions  Choose a session (● running)\n/switch <id>  Switch sessions\n/model  Select a model\n/mode [supervised|auto|plan]  Change mode\n/clear  Clear conversation\n/exit  Quit'); return; }
    if (current.busy || selectingModel) { say('This session is running. Use /new or /switch to work in another session.'); return; }
    current.prompts.add(message);
    if (message === '/clear') { current.history.length = 0; current.updatedAt = Date.now(); persist(); say('Conversation cleared.'); return; }
    if (message === '/mode' || message.startsWith('/mode ')) {
      const selected = message.slice(5).trim();
      if (!selected) say(`Mode: ${mode}`);
      else if (modes.some(item => item === selected)) { mode = selected as Mode; updateStatus(); }
      else say('Use /mode supervised, /mode auto, or /mode plan.');
      return;
    }
    if (message === '/model' || message.startsWith('/model ')) {
      const selected = message.slice(6).trim();
      selectingModel = true;
      void client.listModels().then(items => {
        const choices = topModels(items);
        if (!choices.length) { say('No tool-capable models are available.'); return; }
        if (selected) {
          const choice = findModelChoice(choices, selected);
          if (!choice) { say('Choose one of the three models using /model <number or name>.'); return; }
          model = choice.id; updateStatus(); say(`Model: ${choice.name}`);
        } else openSelector(choices);
      }).catch(error => say(`Could not list models: ${error instanceof Error ? error.message : 'Unknown error'}`)).finally(() => { selectingModel = false; });
      return;
    }
    if (message.startsWith('/')) { say('Unknown command. Use /help.'); return; }
    const session = current, chosenModel = model, chosenMode = mode;
    session.busy = true; session.activity = 'Thinking…';
    if (session.title === 'New session') {
      const fallback = message.replace(/\s+/g, ' ').slice(0, 60);
      session.title = fallback;
      void generateSessionTitle(client, message, process.env.SIE_TITLE_MODEL).then(title => {
        if (title && session.title === fallback) { session.title = title; persist(); if (session === current) updateStatus(); }
      }).catch(error => say(`Could not save session title: ${error instanceof Error ? error.message : 'Unknown error'}`));
    }
    sayMessage('user', message); updateStatus();
    const sessionSay = (text: string) => say(session === current ? text : `[${session.id}] ${text}`);
    const promptUser = async (question: string) => { session.question = question; sessionSay(question); return new Promise<string>(resolve => { session.pending = resolve; }); };
    void runLocalAgent({ client, model: chosenModel, prompt: message, mode: chosenMode, history: session.history, promptUser,
      onState: state => { session.activity = ({ thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for input', done: 'Done' })[state]; if (session === current) updateStatus(); },
      onCommand: command => { if (chosenMode !== 'supervised') sessionSay(`$ ${command}`); }
    }).then(answer => {
      session.updatedAt = Date.now(); persist();
      if (session === current) sayMessage('assistant', answer, chosenModel); else sessionSay(`Finished: ${answer}`);
    }).catch(error => { session.activity = 'Error'; sessionSay(`Error: ${error instanceof Error ? error.message : 'Agent failed.'}`); }).finally(() => { session.busy = false; if (session === current) updateStatus(); });
  }
  await new Promise<void>(resolve => renderer.once(CliRenderEvents.DESTROY, () => resolve()));
}
