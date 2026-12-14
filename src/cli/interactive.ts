import { BoxRenderable, CliRenderEvents, MarkdownRenderable, RGBA, ScrollBoxRenderable, SelectRenderable, SelectRenderableEvents, SyntaxStyle, TextRenderable, createCliRenderer } from '@opentui/core';
import type { SIEClient } from '@superlinked/sie-sdk';
import { AgentCancelledError, runLocalAgent } from './agent.ts';
import { PromptHistory } from './prompt-history.ts';
import { newSession, SessionStore, type SavedSession } from './sessions.ts';
import { createPromptInput, setPromptText } from './prompt-input.ts';
import { createCommandMenu } from './command-menu.ts';
import { generateSessionTitle } from './session-title.ts';
import { createSessionSelector } from './session-selector.ts';
import { handleEscape } from './escape-key.ts';
import { createConfirmSelector, moveConfirmChoice, type ConfirmChoice } from './confirm-selector.ts';
import { SessionTranscript, transcriptFromHistory, type TranscriptEntry } from './session-transcript.ts';

import { modes, nextMode, type Mode } from './modes.ts';
import { findModelChoice, modelLabel, topModels, type ModelChoice } from './models.ts';
const colors: Record<Mode, string> = { supervised: '#e5b567', auto: '#74c99a', plan: '#73c9e8' };

/** Interactive OpenTUI session. The input and status stay outside the scrollable transcript. */
export async function interactiveSession(client: SIEClient, initialModel: string, initialMode: Mode = 'supervised') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Interactive mode requires a terminal.');
  const renderer = await createCliRenderer({ exitOnCtrlC: true, useMouse: true });
  type Session = SavedSession & { mode: Mode; entries: TranscriptEntry[]; busy: boolean; activity: string; prompts: PromptHistory; pending?: (answer: string) => void; question?: string; confirm?: ConfirmChoice; controller?: AbortController };
  const store = new SessionStore();
  const sessions: Session[] = store.load().map(item => ({ ...item, mode: item.mode && modes.includes(item.mode) ? item.mode : initialMode, entries: transcriptFromHistory(item.history), busy: false, activity: 'Ready', prompts: new PromptHistory() }));
  const createSession = (): Session => { const session: Session = { ...newSession(), mode: initialMode, entries: [], busy: false, activity: 'Ready', prompts: new PromptHistory() }; sessions.unshift(session); return session; };
  let current = createSession();
  let closing = false;
  let model = initialModel, selectingModel = false;
  const persist = () => store.save(sessions.map(({ id, title, history, updatedAt, mode }) => ({ id, title, history, updatedAt, mode })));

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
  const confirmSelector = createConfirmSelector(renderer);
  layout.insertBefore(confirmSelector.panel, status);
  const commandMenu = createCommandMenu(renderer, layout, status, input);
  const updateStatus = () => { status.content = `● ${current.mode.toUpperCase()}  ·  ${modelLabel(model)}  ·  ${current.title} (${current.id}) · ${current.activity}  ·  Shift+Tab to switch mode`; status.fg = colors[current.mode]; };
  let id = 0;
  const renderNotice = (text: string) => {
    transcript.add(new TextRenderable(renderer, { id: `message-${id++}`, width: '100%', content: text, wrapMode: 'word' }));
  };
  const renderMessage = (role: 'user' | 'assistant', text: string, modelName?: string) => {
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
  const transcripts = new SessionTranscript(current, () => {
    for (const child of transcript.getChildren()) { transcript.remove(child); child.destroyRecursively(); }
  }, entry => { if (entry.kind === 'notice') renderNotice(entry.text); else renderMessage(entry.role, entry.text, entry.model); });
  const say = (text: string) => transcripts.append(current, { kind: 'notice', text });
  const sayMessage = (session: Session, role: 'user' | 'assistant', text: string, modelName?: string) => transcripts.append(session, { kind: 'message', role, text, model: modelName });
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
    current = session; transcripts.switchTo(session); confirmSelector.update(current.pending ? current.confirm : undefined);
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
  const cancelCurrent = () => {
    if (!current.controller || current.controller.signal.aborted) return false;
    current.activity = 'Cancelling…'; current.pending = undefined; current.question = undefined; current.confirm = undefined; confirmSelector.update(); current.controller.abort(); updateStatus(); return true;
  };
  const setMode = (mode: Mode) => {
    current.mode = mode; current.updatedAt = Date.now(); persist(); updateStatus();
    say(`Mode: ${mode}${current.busy ? ' (applies to upcoming actions; running commands and pending approvals remain in effect)' : ''}`);
  };
  say('Eniloop · /help for commands'); updateStatus(); input.focus();
  renderer.keyInput.on('keypress', key => {
    if (!selector && current.pending && current.confirm && !input.plainText && !key.ctrl && !key.meta && !key.shift && (key.name === 'left' || key.name === 'right')) {
      current.confirm = moveConfirmChoice(key, current.confirm); confirmSelector.update(current.confirm); return;
    }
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
    if (key.name === 'escape') { handleEscape(key, selector ? closeSelector : undefined, cancelCurrent); return; }
    if (key.name === 'tab' && key.shift) { key.preventDefault(); setMode(nextMode(current.mode)); }
    else if (key.name === 'pageup') { key.preventDefault(); transcript.scrollBy(-1, 'viewport'); }
    else if (key.name === 'pagedown') { key.preventDefault(); transcript.scrollBy(1, 'viewport'); }
  });
  function submitInput() {
    if (commandMenu.accept()) { if (input.plainText === '/sessions' || input.plainText === '/cancel') submitInput(); return; }
    const value = input.plainText;
    setPromptText(input, '');
    const message = value.trim();
    if (!message && current.pending && current.confirm) {
      const answer = current.confirm, resolve = current.pending;
      current.pending = undefined; current.question = undefined; current.confirm = undefined; confirmSelector.update(); say(`Selected: ${answer}`); resolve(answer); return;
    }
    if (!message) return;
    if (message === '/sessions') { openSessions(); return; }
    if (message === '/new') { switchSession(createSession()); persist(); say(`New session ${current.id}.`); return; }
    if (message.startsWith('/switch ')) {
      const key = message.slice(8).trim();
      const matches = sessions.filter(session => session.id.startsWith(key));
      if (!key || matches.length !== 1) { say('Use /sessions, then /switch <session id>.'); return; }
      switchSession(matches[0]); return;
    }
    if (message === '/cancel') {
      if (!cancelCurrent()) say('No active task to cancel.');
      return;
    }
    if (message === '/mode' || message.startsWith('/mode ')) {
      const selected = message.slice(5).trim();
      if (!selected) say(`Mode: ${current.mode}`);
      else if (modes.some(item => item === selected)) setMode(selected as Mode);
      else say('Use /mode supervised, /mode auto, or /mode plan.');
      return;
    }
    if (current.pending) {
      if (current.confirm && !/^(y|yes|n|no)$/i.test(message)) { say('Choose Yes or No with the arrow keys, or enter yes or no.'); return; }
      const resolve = current.pending; current.pending = undefined; current.question = undefined; current.confirm = undefined; confirmSelector.update(); resolve(value); return;
    }
    if (message === '/exit' || message === '/quit') { close(); return; }
    if (message === '/help') { say('/new  Create a session\n/sessions  Choose a session (● running)\n/switch <id>  Switch sessions\n/cancel or Esc  Cancel the current task\n/model  Select a model\n/mode [supervised|auto|plan]  Change mode\n/clear  Clear conversation\n/exit  Quit'); return; }
    if (current.busy || selectingModel) { say('This session is running. Use /new or /switch to work in another session.'); return; }
    current.prompts.add(message);
    if (message === '/clear') { current.history.length = 0; transcripts.clear(current); current.updatedAt = Date.now(); persist(); say('Conversation cleared.'); return; }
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
    const session = current, chosenModel = model;
    session.busy = true; session.activity = 'Thinking…'; session.controller = new AbortController();
    if (session.title === 'New session') {
      const fallback = message.replace(/\s+/g, ' ').slice(0, 60);
      session.title = fallback;
      void generateSessionTitle(client, message, process.env.SIE_TITLE_MODEL).then(title => {
        if (!closing && title && session.title === fallback) { session.title = title; persist(); if (session === current) updateStatus(); }
      }).catch(error => { if (!closing) transcripts.append(session, { kind: 'notice', text: `Could not save session title: ${error instanceof Error ? error.message : 'Unknown error'}` }); });
    }
    sayMessage(session, 'user', message); updateStatus();
    const sessionSay = (text: string) => { if (!closing) transcripts.append(session, { kind: 'notice', text }); };
    const promptUser = async (question: string, kind?: 'text' | 'confirm') => { session.question = question; sessionSay(question); return new Promise<string>(resolve => { session.pending = resolve; session.confirm = kind === 'confirm' ? 'yes' : undefined; if (session === current) confirmSelector.update(session.confirm); }); };
    void runLocalAgent({ client, model: chosenModel, prompt: message, getMode: () => session.mode, history: session.history, promptUser, signal: session.controller.signal,
      onState: state => { session.activity = ({ thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for input', done: 'Done' })[state]; if (!closing && session === current) updateStatus(); },
      onCommand: command => { if (session.mode !== 'supervised') sessionSay(`$ ${command}`); },
      onCommandResult: result => sessionSay(`Command finished with exit code ${result.exitCode}.`)
    }).then(answer => {
      if (closing) return;
      session.updatedAt = Date.now(); persist();
      sayMessage(session, 'assistant', answer, chosenModel);
    }).catch(error => { session.activity = error instanceof AgentCancelledError ? 'Cancelled' : 'Error'; sessionSay(error instanceof AgentCancelledError ? 'Task cancelled.' : `Error: ${error instanceof Error ? error.message : 'Agent failed.'}`); }).finally(() => { session.busy = false; session.pending = undefined; session.question = undefined; session.confirm = undefined; session.controller = undefined; if (!closing && session === current) { confirmSelector.update(); updateStatus(); } });
  }
  await new Promise<void>(resolve => renderer.once(CliRenderEvents.DESTROY, () => {
    closing = true;
    for (const session of sessions) session.controller?.abort();
    resolve();
  }));
  await renderer.closed;
}
