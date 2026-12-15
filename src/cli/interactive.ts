import { randomUUID } from 'node:crypto';
import { BoxRenderable, CliRenderEvents, MarkdownRenderable, RGBA, ScrollBoxRenderable, SelectRenderable, SelectRenderableEvents, SyntaxStyle, TextRenderable, createCliRenderer } from '@opentui/core';
import type { ModelClient } from './model-client.ts';
import { AgentCancelledError, runLocalAgent } from './agent.ts';
import { contextUsageLabel, contextTokenLabel, type ContextUsage } from './context.ts';
import { attachmentContent, readAttachment, type Attachment } from './attachments.ts';
import { PromptHistory } from './prompt-history.ts';
import { newSession, SessionStore, type SavedSession } from './sessions.ts';
import { createPromptInput, setPromptText } from './prompt-input.ts';
import { createCommandMenu } from './command-menu.ts';
import { generateSessionTitle } from './session-title.ts';
import { createSessionSelector } from './session-selector.ts';
import { handleEscape } from './escape-key.ts';
import { createConfirmSelector, moveConfirmChoice, type ConfirmChoice } from './confirm-selector.ts';
import { SessionTranscript, transcriptFromHistory, messageTimingLabel, type TranscriptEntry } from './session-transcript.ts';
import { startRemote, type RemoteMachine } from './remote.ts';
import type { RemoteCommand } from './remote-commands.ts';
import { canApplyRemoteCommand } from './remote-commands.ts';
import { remoteSnapshot } from './remote-snapshot.ts';
import { assertCanUpdate, availableUpdate, cliVersion } from './update.ts';

import { modes, nextMode, type Mode } from './modes.ts';
import { loadSettings, saveSettings } from './settings.ts';
import { findModelChoice, modelLabel, topModels, type ModelChoice } from './models.ts';
const colors: Record<Mode, string> = { supervised: '#e5b567', auto: '#74c99a', plan: '#73c9e8' };

/** Interactive OpenTUI session. The input and status stay outside the scrollable transcript. */
export async function interactiveSession(client: ModelClient, initialModel: string, initialMode: Mode = 'supervised') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Interactive mode requires a terminal.');
  const renderer = await createCliRenderer({ exitOnCtrlC: true, useMouse: true });
  type Session = SavedSession & { idleId: string; mode: Mode; entries: TranscriptEntry[]; busy: boolean; activity: string; prompts: PromptHistory; attachments: Attachment[]; contextUsage?: ContextUsage; promptTokens?: number; contextModel?: string; pending?: (answer: string) => void; question?: string; questionId?: string; runId?: string; confirm?: ConfirmChoice; controller?: AbortController };
  const store = new SessionStore();
  let settings = loadSettings();
  let defaultMode = settings.mode ?? initialMode;
  const saveDefaults = (change: typeof settings) => { settings = { ...settings, ...change }; saveSettings(settings); };
  const sessions: Session[] = store.load().map(item => ({ ...item, idleId: randomUUID(), mode: item.mode && modes.includes(item.mode) ? item.mode : initialMode, entries: transcriptFromHistory(item.history, settings.autoCollapse !== false, item.messageTimings), busy: false, activity: 'Ready', prompts: new PromptHistory(), attachments: [] }));
  const createSession = (sessionId?: string): Session => { const session: Session = { ...newSession(), ...(sessionId ? { id: sessionId } : {}), idleId: randomUUID(), mode: defaultMode, entries: [], busy: false, activity: 'Ready', prompts: new PromptHistory(), attachments: [] }; sessions.unshift(session); return session; };
  // After an update, return to the session that was open.
  const resumed = !!process.env.ENILOOP_RESUME;
  // The timestamp lets the web tell a new failure from the previous one.
  const failedUpdate = (message: string) => ({ message, at: Date.now() });
  let updateError = process.env.ENILOOP_UPDATE_ERROR ? failedUpdate(process.env.ENILOOP_UPDATE_ERROR) : undefined;
  delete process.env.ENILOOP_RESUME; delete process.env.ENILOOP_UPDATE_ERROR;
  let current = (resumed ? [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0] : undefined) ?? createSession();
  let closing = false, updating = false, restart = false;
  let newVersion: string | undefined;
  const checkForUpdate = () => { void availableUpdate().then(version => { newVersion = version; }).catch(() => { /* Offline: try again later. */ }); };
  let remoteConnection: Awaited<ReturnType<typeof startRemote>> | undefined;
  let remoteMachines: RemoteMachine[] = [];
  let selectedRemote: { machineId: string; sessionId: string } | undefined;
  const remoteView: { entries: TranscriptEntry[] } = { entries: [] };
  let remoteRendered = '';
  let connectingRemote = false;
  let model = initialModel, selectingModel = false;
  let modelInfo: Awaited<ReturnType<ModelClient['listModels']>> = [];
  // Model metadata is optional and must never prevent the session from starting.
  void client.listModels().then(items => { modelInfo = items; if (!closing) updateStatus(); }).catch(() => {});
  const contextLimit = (id: string | undefined) => {
    if (!id || id.includes('@')) return undefined; // Profiles may override the route's window.
    const value = modelInfo.find(item => item.name === id || item.aliases?.includes(id))?.contextLength;
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
  };
  const persist = () => store.save(sessions.map(({ id, title, history, updatedAt, mode, messageTimings, context }) => ({ id, title, history, updatedAt, mode, messageTimings, context })));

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
  const contextStatus = new TextRenderable(renderer, { width: '100%', height: 1, flexShrink: 0, fg: '#aab6c7', content: '' });
  const input = createPromptInput(renderer, () => submitInput());
  layout.add(transcript); layout.add(contextStatus); layout.add(status); layout.add(input); renderer.root.add(layout);
  const confirmSelector = createConfirmSelector(renderer);
  layout.insertBefore(confirmSelector.panel, status);
  const commandMenu = createCommandMenu(renderer, layout, status, input);
  const remoteSession = () => { const machine = remoteMachines.find(item => item.id === selectedRemote?.machineId); const session = machine?.snapshot.sessions?.find(item => item.id === selectedRemote?.sessionId); return machine && session ? { machine, session } : undefined; };
  const updateStatus = () => { contextStatus.content = selectedRemote ? 'Context: available on the remote machine' : contextTokenLabel(current.promptTokens, contextLimit(current.contextModel)); const remote = remoteSession(); if (selectedRemote) { status.content = remote ? `● ${remote.session.mode.toUpperCase()} · ${remote.machine.name} · ${remote.session.title} · ${remote.session.activity}` : 'Remote session unavailable · /sessions to switch'; status.fg = remote ? colors[remote.session.mode] : colors.supervised; return; } status.content = `● ${current.mode.toUpperCase()}  ·  ${modelLabel(model)}  ·  ${current.title} (${current.id}) · ${current.activity}  ·  Shift+Tab to switch mode`; status.fg = colors[current.mode]; };
  let id = 0;
  const renderNotice = (text: string) => {
    transcript.add(new TextRenderable(renderer, { id: `message-${id++}`, width: '100%', content: text, wrapMode: 'word' }));
  };
  const renderMessage = (role: 'user' | 'assistant', text: string, modelName?: string, timestamp?: number, durationMs?: number) => {
    const user = role === 'user';
    const block = new BoxRenderable(renderer, {
      id: `message-${id++}`, width: '100%', flexDirection: 'column',
      border: ['left'], borderColor: user ? '#73c9e8' : '#74c99a', paddingLeft: 1, marginBottom: 1
    });
    const header = new BoxRenderable(renderer, { width: '100%', flexDirection: 'row', justifyContent: 'space-between' });
    header.add(new TextRenderable(renderer, { content: user ? 'YOU' : `ENILOOP · ${modelLabel(modelName ?? model)}`, fg: user ? '#73c9e8' : '#74c99a', flexShrink: 1 }));
    const timing = messageTimingLabel(timestamp, durationMs);
    if (timing) header.add(new TextRenderable(renderer, { content: timing, fg: '#aab6c7', flexShrink: 0 }));
    block.add(header);
    if (user) block.add(new TextRenderable(renderer, { width: '100%', content: text, wrapMode: 'word' }));
    else block.add(new MarkdownRenderable(renderer, { width: '100%', content: text, syntaxStyle: style, conceal: true }));
    transcript.add(block);
  };
  const transcripts = new SessionTranscript<{ entries: TranscriptEntry[] }>(current, () => {
    for (const child of transcript.getChildren()) { transcript.remove(child); child.destroyRecursively(); }
  }, entry => { if (entry.kind === 'notice') renderNotice(entry.text); else renderMessage(entry.role, entry.text, entry.model, entry.timestamp, entry.durationMs); });
  const say = (text: string) => transcripts.append(current, { kind: 'notice', text });
  const sayMessage = (session: Session, role: 'user' | 'assistant', text: string, timestamp: number, modelName?: string, durationMs?: number) => transcripts.append(session, { kind: 'message', role, text, model: modelName, timestamp, durationMs });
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
      model = choice.id; saveDefaults({ model }); closeSelector(); updateStatus(); say(`Model: ${choice.name}`);
    });
    panel.add(menu); selector = panel; layout.insertBefore(panel, status); menu.focus();
  };
  const switchSession = (session: Session) => {
    selectedRemote = undefined; current = session; transcripts.switchTo(session); confirmSelector.update(current.pending ? current.confirm : undefined);
    updateStatus();
  };
  const openSessions = () => {
    const remoteOptions = remoteMachines.flatMap(machine => (machine.snapshot.sessions ?? []).map(session => ({ id: `${machine.id}:${session.id}`, title: `${session.title} · ${machine.name}`, displayId: session.id, busy: session.busy, activity: session.activity })));
    const { panel, menu } = createSessionSelector(renderer, [...sessions, ...remoteOptions], selectedRemote ? `${selectedRemote.machineId}:${selectedRemote.sessionId}` : current.id, id => {
      const session = sessions.find(item => item.id === id);
      if (session) { closeSelector(); switchSession(session); return; }
      const [machineId, sessionId] = id.split(':');
      if (remoteMachines.some(machine => machine.id === machineId && machine.snapshot.sessions?.some(item => item.id === sessionId))) {
        closeSelector(); selectedRemote = { machineId, sessionId }; remoteRendered = ''; confirmSelector.update(); renderRemote();
      }
    });
    selector = panel; layout.insertBefore(panel, status); menu.focus();
  };
  const renderRemote = () => {
    const remote = remoteSession();
    const entries = remote?.session.entries ?? [];
    const revision = JSON.stringify(entries);
    if (revision !== remoteRendered) { remoteRendered = revision; remoteView.entries = entries; transcripts.switchTo(remoteView); }
    updateStatus();
  };
  const sendRemote = (command: RemoteCommand) => {
    if (!selectedRemote || !remoteConnection) return;
    void remoteConnection.send(selectedRemote.machineId, command).catch(error => renderNotice(`Remote command failed: ${error instanceof Error ? error.message : 'Unknown error'}`));
  };
  const close = () => { if (sessions.some(session => session.busy)) { say('A session is still running. Wait for it to finish before exiting.'); return; } renderer.destroy(); };
  const cancelCurrent = () => {
    if (!current.controller || current.controller.signal.aborted) return false;
    current.activity = 'Cancelling…'; current.pending = undefined; current.question = undefined; current.questionId = undefined; current.confirm = undefined; confirmSelector.update(); current.controller.abort(); updateStatus(); return true;
  };
  const update = async () => {
    if (updating) return;
    if (sessions.some(session => session.busy)) { updateError = failedUpdate('A session is still running. Update after it finishes.'); say(updateError.message); return; }
    updating = true; updateError = undefined; say('Checking for updates…');
    try {
      await assertCanUpdate();
      newVersion = await availableUpdate();
      if (closing) return;
      if (!newVersion) { say(`Eniloop ${cliVersion} is up to date.`); return; }
      restart = true; current.updatedAt = Date.now(); persist(); renderer.destroy();
    } catch (error) { updateError = failedUpdate(error instanceof Error ? error.message : 'Unknown error'); say(`Update failed: ${updateError.message}`); }
    finally { updating = false; }
  };
  const setMode = (mode: Mode) => {
    current.mode = mode; defaultMode = mode; saveDefaults({ mode }); current.updatedAt = Date.now(); persist(); updateStatus();
    say(`Mode: ${mode}${current.busy ? ' (applies to upcoming actions; running commands and pending approvals remain in effect)' : ''}`);
  };
  if (resumed) transcripts.switchTo(current);
  say('Eniloop · /help for commands'); updateStatus(); input.focus();
  if (updateError) say(`Update failed: ${updateError.message}`);
  else if (resumed) say(`Restarted with Eniloop ${cliVersion}.`);
  checkForUpdate();
  const updateTimer = setInterval(checkForUpdate, 60 * 60 * 1000);
  renderer.keyInput.on('keypress', key => {
    if (!selectedRemote && !selector && current.pending && current.confirm && !input.plainText && !key.ctrl && !key.meta && !key.shift && (key.name === 'left' || key.name === 'right')) {
      current.confirm = moveConfirmChoice(key, current.confirm); confirmSelector.update(current.confirm); return;
    }
    if (commandMenu.isOpen() && (key.name === 'up' || key.name === 'down')) return;
    if (!selectedRemote && !selector && !current.pending && !current.busy && (key.name === 'up' || key.name === 'down')) {
      const row = input.scrollY + input.visualCursor.visualRow;
      const atBoundary = key.name === 'up' ? row === 0 : row >= input.editorView.getTotalVirtualLineCount() - 1;
      if (atBoundary && !key.shift && !key.ctrl && !key.meta) {
        key.preventDefault();
        setPromptText(input, key.name === 'up' ? current.prompts.previous(input.plainText) : current.prompts.next(input.plainText));
        return;
      }
    }
    if (key.name === 'escape') { if (selectedRemote && !selector) { const session = remoteSession()?.session; if (session?.runId) sendRemote({ type: 'cancel', session: session.id, expected: session.runId }); return; } handleEscape(key, selector ? closeSelector : undefined, cancelCurrent); return; }
    if (key.name === 'tab' && key.shift) { key.preventDefault(); const session = remoteSession()?.session; if (selectedRemote && session) sendRemote({ type: 'mode', session: session.id, mode: nextMode(session.mode) }); else if (!selectedRemote) setMode(nextMode(current.mode)); }
    else if (key.name === 'pageup') { key.preventDefault(); transcript.scrollBy(-1, 'viewport'); }
    else if (key.name === 'pagedown') { key.preventDefault(); transcript.scrollBy(1, 'viewport'); }
  });
  function submitInput() {
    if (commandMenu.accept()) { if (input.plainText === '/sessions' || input.plainText === '/cancel') submitInput(); return; }
    const value = input.plainText;
    setPromptText(input, '');
    submitMessage(value);
  }
  function submitMessage(value: string, fromRemote = false) {
    const message = value.trim();
    if (!selectedRemote && !message && current.pending && current.confirm) {
      const answer = current.confirm, resolve = current.pending;
      current.pending = undefined; current.question = undefined; current.questionId = undefined; current.confirm = undefined; confirmSelector.update(); say(`Selected: ${answer}`); resolve(answer); return;
    }
    if (!message) return;
    if (message === '/remote') {
      if (remoteConnection) { remoteConnection.stop(); remoteConnection = undefined; remoteMachines = []; selectedRemote = undefined; transcripts.switchTo(current); saveDefaults({ remoteEnabled: false }); updateStatus(); say('Remote mode disabled.'); return; }
      if (connectingRemote) return;
      connectingRemote = true;
      void startRemote(() => ({ ...remoteSnapshot(sessions), version: cliVersion, update: newVersion, updateError }), command => {
        if (command.type === 'update') { switchSession(current); void update(); return; }
        if (command.type === 'new') { if (command.session && sessions.some(item => item.id === command.session)) return; switchSession(createSession(command.session)); persist(); if (command.text) submitMessage(command.text, true); return; }
        const session = sessions.find(item => item.id === command.session);
        if (!session) return;
        if (!canApplyRemoteCommand(command, session)) { transcripts.append(session, { kind: 'notice', text: 'Remote command was not applied because the session changed.' }); return; }
        switchSession(session);
        if (command.type === 'cancel') cancelCurrent();
        else if (command.type === 'mode' && modes.includes(command.mode as Mode)) setMode(command.mode as Mode);
        else if (command.type === 'input' && command.text) submitMessage(command.text, true);
      }, error => { if (!closing) say(`Remote connection: ${error}`); }, machines => { remoteMachines = machines; if (!closing && selectedRemote) renderRemote(); }).then(connection => { if (closing) connection.stop(); else { remoteConnection = connection; saveDefaults({ remoteEnabled: true }); say('Remote mode enabled. Sessions appear in /sessions.'); } }).catch(error => say(`Remote control failed: ${error instanceof Error ? error.message : 'Unknown error'}`)).finally(() => { connectingRemote = false; });
      return;
    }
    if (message === '/sessions') { openSessions(); return; }
    if (message === '/update') { switchSession(current); void update(); return; }
    if (selectedRemote && (message === '/exit' || message === '/quit')) { close(); return; }
    if (selectedRemote && message === '/help') { renderNotice('/sessions  Choose a session\n/new  Create a local session\n/cancel or Esc  Cancel the task\n/mode [supervised|auto|plan]  Change mode\n/remote  Disable remote mode\n/update  Update Eniloop and restart\n/exit  Quit'); return; }
    if (selectedRemote && message !== '/new' && message !== '/exit' && message !== '/quit' && message !== '/help') {
      const target = remoteSession()?.session;
      if (!target) { renderNotice('Remote session is unavailable. Use /sessions to switch.'); return; }
      if (message === '/cancel') { if (target.runId) sendRemote({ type: 'cancel', session: target.id, expected: target.runId }); else renderNotice('No active task to cancel.'); return; }
      if (message.startsWith('/mode ')) { const mode = message.slice(6).trim(); if (modes.includes(mode as Mode)) sendRemote({ type: 'mode', session: target.id, mode }); else renderNotice('Use /mode supervised, /mode auto, or /mode plan.'); return; }
      if (message.startsWith('/')) { renderNotice('Use /sessions to switch, /new to start a local session, or /cancel.'); return; }
      const expected = target.questionId ?? (!target.busy ? target.idleId : undefined);
      if (!expected) { renderNotice('This session is busy or cannot accept remote input.'); return; }
      sendRemote({ type: 'input', session: target.id, text: value, expected }); return;
    }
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
      const resolve = current.pending; current.pending = undefined; current.question = undefined; current.questionId = undefined; current.confirm = undefined; confirmSelector.update(); resolve(value); return;
    }
    if (message === '/exit' || message === '/quit') { close(); return; }
    if (message === '/help') { say('/new  Create a session\n/sessions  Choose a session (● running)\n/switch <id>  Switch sessions\n/cancel or Esc  Cancel the current task\n/model  Select a model\n/attach <path>  Attach a file to the next message\n/settings auto-collapse [on|off]  Set tool call display\n/context  Show context budget and saved summary\n/remote  Connect or disconnect remote control\n/mode [supervised|auto|plan]  Change mode\n/clear  Clear conversation\n/update  Update Eniloop and restart\n/exit  Quit'); return; }
    if (updating) { say('Checking for updates. Try again in a moment.'); return; }
    if (current.busy || (selectingModel && !fromRemote)) { say('This session is running. Use /new or /switch to work in another session.'); return; }
    current.prompts.add(message);
    if (message === '/clear') { current.attachments = []; current.history.length = 0; current.messageTimings = {}; current.context = undefined; current.contextUsage = undefined; current.promptTokens = undefined; current.contextModel = undefined; transcripts.clear(current); current.updatedAt = Date.now(); persist(); updateStatus(); say('Conversation cleared.'); return; }
    if (message === '/context') { say(`${contextTokenLabel(current.promptTokens, contextLimit(current.contextModel))}\n${contextUsageLabel(current.contextUsage)}\n${current.context ? `Saved summary (${current.context.through} messages compacted):\n${current.context.summary}` : 'No saved context summary yet.'}`); return; }
    if (message === '/settings' || message.startsWith('/settings ')) {
      const choice = message.slice(9).trim();
      if (!choice || choice === 'auto-collapse') { say(`Auto-collapse tool calls: ${settings.autoCollapse !== false ? 'on' : 'off'}. Use /settings auto-collapse on|off to change.`); return; }
      if (choice === 'auto-collapse on' || choice === 'auto-collapse off') {
        const autoCollapse = choice.endsWith(' on'); saveDefaults({ autoCollapse }); say(`Auto-collapse tool calls: ${autoCollapse ? 'on' : 'off'}.`); return;
      }
      say('Use /settings auto-collapse [on|off].'); return;
    }
    if (message === '/attach' || message.startsWith('/attach ')) {
      const path = message.slice(7).trim();
      if (!path) { say('Use /attach <file path>.'); return; }
      try {
        const attachment = readAttachment(path);
        if (current.attachments.reduce((sum, item) => sum + item.size, 0) + attachment.size > 512 * 1024) throw new Error('Attachments together must be at most 512 KiB.');
        if (attachment.parts.some(part => part.type === 'video_url') && current.attachments.some(item => item.parts.some(part => part.type === 'video_url'))) throw new Error('Only one video can be attached per message.');
        current.attachments.push(attachment); say(`Attached ${attachment.name} to your next message.`);
      } catch (error) { say(`Could not attach file: ${error instanceof Error ? error.message : 'Unknown error'}`); }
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
          model = choice.id; saveDefaults({ model }); updateStatus(); say(`Model: ${choice.name}`);
        } else openSelector(choices);
      }).catch(error => say(`Could not list models: ${error instanceof Error ? error.message : 'Unknown error'}`)).finally(() => { selectingModel = false; });
      return;
    }
    if (message.startsWith('/')) { say('Unknown command. Use /help.'); return; }
    const session = current, chosenModel = model;
    const startedAt = Date.now(), startedMonotonic = performance.now(), userIndex = session.history.length;
    const attachments = session.attachments; session.attachments = [];
    session.busy = true; session.updatedAt = Date.now(); session.runId = randomUUID(); session.activity = 'Thinking…'; session.controller = new AbortController(); persist();
    if (session.title === 'New session') {
      const fallback = message.replace(/\s+/g, ' ').slice(0, 60);
      session.title = fallback;
      void generateSessionTitle(client, message, process.env.SIE_TITLE_MODEL).then(title => {
        if (!closing && title && session.title === fallback) { session.title = title; persist(); if (session === current) updateStatus(); }
      }).catch(error => { if (!closing) transcripts.append(session, { kind: 'notice', text: `Could not save session title: ${error instanceof Error ? error.message : 'Unknown error'}` }); });
    }
    sayMessage(session, 'user', message + attachments.map(item => `\n[Attached: ${item.name}]`).join(''), startedAt); updateStatus();
    const toolEntries = new Set<TranscriptEntry>();
    const sessionSay = (text: string, tool = false) => { if (!closing) { const entry: TranscriptEntry = { kind: 'notice', text }; if (tool) toolEntries.add(entry); transcripts.append(session, entry); } };
    const promptUser = async (question: string, kind?: 'text' | 'confirm') => { session.question = question; session.questionId = randomUUID(); sessionSay(question, question.startsWith('Run this command?\n')); return new Promise<string>(resolve => { session.pending = resolve; session.confirm = kind === 'confirm' ? 'yes' : undefined; if (session === current) confirmSelector.update(session.confirm); }); };
    void runLocalAgent({ client, model: chosenModel, prompt: message, content: attachmentContent(message, attachments), getMode: () => session.mode, history: session.history, context: session.context, onContext: context => { session.context = context; }, onPromptTokens: tokens => { session.promptTokens = tokens; session.contextModel = chosenModel; if (!closing && session === current) updateStatus(); }, onContextUsage: usage => { session.contextUsage = usage; if (!closing && session === current) updateStatus(); }, onCompacted: () => { session.activity = 'Thinking…'; sessionSay('Context compaction complete.'); if (!closing && session === current) updateStatus(); }, promptUser, signal: session.controller.signal,
      onState: state => { if (state === 'compacting') sessionSay('Compacting conversation context…'); session.activity = ({ thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for input', compacting: 'Compacting context…', done: 'Done' })[state]; if (!closing && session === current) updateStatus(); },
      onCommand: command => { if (session.mode !== 'supervised') sessionSay(`$ ${command}`, true); },
      onCommandResult: result => sessionSay(`Command finished with exit code ${result.exitCode}.`, true)
    }).then(answer => {
      if (closing) return;
      const finishedAt = Date.now(), durationMs = Math.max(0, Math.round(performance.now() - startedMonotonic));
      session.messageTimings ??= {};
      session.messageTimings[userIndex] = { timestamp: startedAt };
      session.messageTimings[session.history.length - 1] = { timestamp: finishedAt, durationMs };
      session.updatedAt = finishedAt; persist();
      if (settings.autoCollapse !== false) transcripts.discard(session, toolEntries);
      sayMessage(session, 'assistant', answer, finishedAt, chosenModel, durationMs);
    }).catch(error => { session.attachments.unshift(...attachments); session.activity = error instanceof AgentCancelledError ? 'Cancelled' : 'Error'; sessionSay(error instanceof AgentCancelledError ? 'Task cancelled.' : `Error: ${error instanceof Error ? error.message : 'Agent failed.'}`); }).finally(() => { session.busy = false; session.idleId = randomUUID(); session.pending = undefined; session.question = undefined; session.questionId = undefined; session.runId = undefined; session.confirm = undefined; session.controller = undefined; if (!closing && session === current) { confirmSelector.update(); updateStatus(); } });
  }
  if (settings.remoteEnabled) submitMessage('/remote');
  await new Promise<void>(resolve => renderer.once(CliRenderEvents.DESTROY, () => {
    closing = true;
    clearInterval(updateTimer);
    for (const session of sessions) session.controller?.abort();
    resolve();
  }));
  await renderer.closed;
  await Promise.race([remoteConnection?.stop(), new Promise(resolve => setTimeout(resolve, 2000))]);
  return restart;
}
