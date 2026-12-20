import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { ThreadMessages } from './thread-messages.ts';
import { BoxRenderable, CliRenderEvents, MarkdownRenderable, RGBA, ScrollBoxRenderable, SyntaxStyle, TextAttributes, TextRenderable, createCliRenderer } from '@opentui/core';
import type { ModelClient } from './model-client.ts';
import { AgentCancelledError, runLocalAgent } from './agent.ts';
import { contextUsageLabel, contextTokenLabel, type ContextUsage } from './context.ts';
import { attachmentContent, attachmentMaxBytes, attachmentSizeLabel, readAttachment, type Attachment } from './attachments.ts';
import { PromptHistory } from './prompt-history.ts';
import { newSession, SessionStore, type SavedSession } from './sessions.ts';
import { createPromptInput, setPromptText } from './prompt-input.ts';
import { createCommandMenu } from './command-menu.ts';
import { createPicker } from './picker.ts';
import { createSettingsPanel } from './settings-panel.ts';
import { theme } from './theme.ts';
import { createThinking } from './thinking.ts';
import { generateSessionTitle } from './session-title.ts';
import { createSessionSelector } from './session-selector.ts';
import { handleEscape } from './escape-key.ts';
import { createConfirmSelector, moveConfirmChoice, type ConfirmChoice } from './confirm-selector.ts';
import { SessionTranscript, transcriptFromHistory, messageTimingLabel, type TranscriptEntry } from './session-transcript.ts';
import { startRemote, webThreadsRequest, type RemoteMachine, type RemoteParent } from './remote.ts';
import { signedIn } from './auth.ts';
import type { RemoteCommand } from './remote-commands.ts';
import { canApplyRemoteCommand } from './remote-commands.ts';
import { remoteSnapshot } from './remote-snapshot.ts';
import { remoteChildMode, updateRemoteParents, validRemoteDelegation } from './remote-delegation.ts';
import { assertCanUpdate, availableUpdate, cliVersion } from './update.ts';

import { modes, nextMode, type Mode } from './modes.ts';
import { animateLogo, logoSize } from './launch-animation.ts';
import { loadSettings, saveSettings } from './settings.ts';
import { signInRefused } from './auth.ts';
import { findModelChoice, modelLabel, topModels, type ModelChoice } from './models.ts';
const colors: Record<Mode, string> = { supervised: '#e5b567', auto: '#74c99a', plan: '#73c9e8' };

/**
 * Interactive OpenTUI session. The input and status stay outside the scrollable transcript.
 * Headless, the same session draws off-screen and is driven only from the web, for the background service.
 */
export async function interactiveSession(client: ModelClient, initialModel: string, { headless = false, initialMode = 'supervised' }: { headless?: boolean; initialMode?: Mode } = {}) {
  if (!headless && (!process.stdin.isTTY || !process.stdout.isTTY)) throw new Error('Interactive mode requires a terminal.');
  const renderer = headless ? (await (await import('@opentui/core/testing')).createTestRenderer({})).renderer : await createCliRenderer({ exitOnCtrlC: true, useMouse: true });
  /** With no screen, the service log is the only place a problem can show. Exit 1 has the service try again; exit 0 leaves it stopped. */
  const report = (text: string) => { process.stderr.write(`${text}\n`); };
  const giveUp = (text: string, code = 1) => { report(text); process.exitCode = code; renderer.destroy(); };
  type Session = SavedSession & { runStarted?: number; handoffFrom?: string; liveText?: string; idleId: string; mode: Mode; entries: TranscriptEntry[]; busy: boolean; activity: string; prompts: PromptHistory; attachments: Attachment[]; contextUsage?: ContextUsage; promptTokens?: number; contextModel?: string; pending?: (answer: string) => void; question?: string; questionId?: string; runId?: string; confirm?: ConfirmChoice; controller?: AbortController };
  const store = new SessionStore();
  const threadParents = new Map<string, Session>();
  let settings = loadSettings();
  // Nobody is watching a background session, so it starts every thread supervised and saves no defaults.
  let defaultMode = headless ? 'supervised' : settings.mode ?? initialMode;
  const saveDefaults = (change: typeof settings) => { settings = { ...settings, ...change }; if (!headless) saveSettings(settings); };
  const sessions: Session[] = store.load().map(item => ({ ...item, idleId: randomUUID(), mode: headless ? 'supervised' as Mode : item.mode && modes.includes(item.mode) ? item.mode : initialMode, entries: transcriptFromHistory(item.history, settings.autoCollapse !== false, item.messageTimings), busy: false, activity: 'Ready', prompts: new PromptHistory(), attachments: [] }));
  const threadMessages = new ThreadMessages(Object.fromEntries(sessions.map(session => [session.id, session.pendingMessages ?? []])));
  const createSession = (sessionId?: string): Session => { const session: Session = { ...newSession(), ...(sessionId ? { id: sessionId } : {}), idleId: randomUUID(), mode: defaultMode, entries: [], busy: false, activity: 'Ready', prompts: new PromptHistory(), attachments: [] }; sessions.unshift(session); return session; };
  // After an update, return to the session that was open.
  const resumed = !!process.env.ENILOOP_RESUME;
  // The timestamp lets the web tell a new failure from the previous one.
  const failedUpdate = (message: string) => ({ message, at: Date.now() });
  let updateError = process.env.ENILOOP_UPDATE_ERROR ? failedUpdate(process.env.ENILOOP_UPDATE_ERROR) : undefined;
  delete process.env.ENILOOP_RESUME; delete process.env.ENILOOP_UPDATE_ERROR;
  let current = (resumed || headless ? [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0] : undefined) ?? createSession();
  let closing = false, updating = false, restart = false;
  let newVersion: string | undefined;
  const checkForUpdate = () => { void availableUpdate().then(version => { newVersion = version; }).catch(() => { /* Offline: try again later. */ }); };
  let remoteConnection: Awaited<ReturnType<typeof startRemote>> | undefined;
  let remoteMachines: RemoteMachine[] = [];
  let remoteParents = new Map<string, RemoteParent>();
  let selectedRemote: { machineId: string; sessionId: string } | undefined;
  const remoteView: { entries: TranscriptEntry[] } = { entries: [] };
  let remoteRendered = '';
  let connectingRemote = false;
  const model = initialModel;
  let selectingModel = false;
  let modelInfo: Awaited<ReturnType<ModelClient['listModels']>> = [];
  // Model metadata is optional and must never prevent the session from starting.
  void client.listModels().then(items => { modelInfo = items; if (!closing) updateStatus(); }).catch(() => {});
  const contextLimit = (id: string | undefined) => {
    if (!id || id.includes('@')) return undefined; // Profiles may override the route's window.
    const value = modelInfo.find(item => item.name === id || item.aliases?.includes(id))?.contextLength;
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
  };
  let remoteModelChoices: ModelChoice[] = [];
  // Sent back in the snapshot so the web can say why a command did nothing.
  let rejected: { id: string; session?: string; reason: string }[] = [];
  const persist = () => store.save(sessions.map(({ id, title, history, updatedAt, mode, modelId, parentId, receivedMessageIds, messageTimings, context }) => ({ id, title, history, updatedAt, mode, modelId, parentId, receivedMessageIds, messageTimings, context, pendingMessages: threadMessages.pending(id) })));

  let selector: BoxRenderable | undefined;
  const style = SyntaxStyle.fromStyles({
    'markup.heading.1': { fg: RGBA.fromHex('#73c9e8'), bold: true },
    'markup.list': { fg: RGBA.fromHex('#74c99a') },
    'markup.raw': { fg: RGBA.fromHex('#e5b567') },
    default: { fg: RGBA.fromHex('#e7e7e7') }
  }, renderer.nativeScene);
  const layout = new BoxRenderable(renderer, { width: '100%', height: '100%', flexDirection: 'column', paddingX: 2, paddingY: 1 });
  // Small, dim logo pinned top-left; it draws itself slowly so it never competes with the transcript.
  const header = new BoxRenderable(renderer, { width: '100%', height: logoSize.rows, flexShrink: 0, flexDirection: 'row', marginBottom: 1 });
  const logo = new TextRenderable(renderer, { width: logoSize.columns + 2, height: logoSize.rows, flexShrink: 0, fg: '#5d6878', content: '' });
  const about = new BoxRenderable(renderer, { flexGrow: 1, flexDirection: 'column' });
  const modelLine = new TextRenderable(renderer, { width: '100%', height: 1, fg: theme.dim, content: '' });
  about.add(new TextRenderable(renderer, { width: '100%', height: 1, content: cliVersion ? `Eniloop v${cliVersion}` : "Eniloop", attributes: TextAttributes.BOLD }));
  about.add(modelLine);
  about.add(new TextRenderable(renderer, { width: '100%', height: 1, fg: theme.dim, content: process.cwd().replace(homedir(), '~') }));
  header.add(logo); header.add(about);
  const transcript = new ScrollBoxRenderable(renderer, { width: '100%', flexGrow: 1, flexBasis: 0, minHeight: 0, stickyScroll: true, stickyStart: 'bottom' });
  const status = new TextRenderable(renderer, { width: '100%', height: 1, flexShrink: 0, content: '' });
  const contextStatus = new TextRenderable(renderer, { width: '100%', height: 1, flexShrink: 0, fg: theme.dim, content: '' });
  const input = createPromptInput(renderer, () => submitInput());
  input.width = 'auto'; input.flexGrow = 1; input.flexShrink = 1;
  const inputBox = new BoxRenderable(renderer, { width: '100%', flexShrink: 0, flexDirection: 'row', border: ['top', 'bottom'], borderColor: theme.rule });
  inputBox.add(new TextRenderable(renderer, { width: 2, height: 1, flexShrink: 0, content: '❯ ', fg: theme.text })); inputBox.add(input);
  layout.add(header); layout.add(transcript); layout.add(inputBox); layout.add(contextStatus); layout.add(status); renderer.root.add(layout);
  // A picker takes the place of the prompt and its status lines while it is open.
  const showPrompt = (visible: boolean) => { inputBox.visible = contextStatus.visible = status.visible = visible; };
  const thinking = createThinking(renderer);
  layout.insertBefore(thinking.panel, inputBox);
  const stopLogo = animateLogo(lines => { logo.content = lines.join('\n'); }, resumed || headless ? { env: { NO_MOTION: '1' } } : {});
  const confirmSelector = createConfirmSelector(renderer);
  layout.insertBefore(confirmSelector.panel, inputBox);
  const commandMenu = createCommandMenu(renderer, layout, inputBox, input);
  const remoteSession = () => { const machine = remoteMachines.find(item => item.id === selectedRemote?.machineId); const session = machine?.snapshot.sessions?.find(item => item.id === selectedRemote?.sessionId); return machine && session ? { machine, session } : undefined; };
  const updateStatus = () => { thinking.update(!selectedRemote && current.busy && !current.pending && current.runStarted !== undefined ? { label: current.activity, since: current.runStarted } : undefined); modelLine.content = modelLabel(current.modelId ?? model); contextStatus.content = selectedRemote ? 'Context: available on the remote machine' : contextTokenLabel(current.promptTokens, contextLimit(current.contextModel)); const remote = remoteSession(); if (selectedRemote) { status.content = remote ? `● ${remote.session.mode.toUpperCase()} · ${remote.machine.name} · ${remote.session.title} · ${remote.session.activity}` : 'Remote session unavailable · /sessions to switch'; status.fg = remote ? colors[remote.session.mode] : colors.supervised; return; } status.content = `● ${current.mode.toUpperCase()}  ·  ${modelLabel(current.modelId ?? model)}  ·  ${current.title} (${current.id}) · ${current.activity}  ·  Shift+Tab to switch mode`; status.fg = colors[current.mode]; };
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
    layout.remove(previous); previous.destroy(); showPrompt(true); input.focus();
  };
  const openSelector = (choices: ModelChoice[]) => {
    const active = current.modelId ?? model;
    const { panel, focus } = createPicker(renderer, {
      title: 'Select model', subtitle: 'Your pick applies to this session.',
      items: choices.map(choice => ({ label: choice.name, current: choice.id === active })),
      selected: choices.findIndex(choice => choice.id === active),
      onSelect: index => {
        const choice = choices[index];
        if (!choice) return;
        if ((current.busy || current.history.length) && !current.handoffFrom) current.handoffFrom = current.modelId ?? model;
        current.modelId = choice.id; persist(); closeSelector(); updateStatus(); say(`Model: ${choice.name}${current.busy ? " (handoff at the next model request)" : ""}`);
      }
    });
    selector = panel; layout.insertBefore(panel, inputBox); showPrompt(false); focus();
  };
  const switchSession = (session: Session) => {
    selectedRemote = undefined; current = session; transcripts.switchTo(session); confirmSelector.update(current.pending ? current.confirm : undefined);
    updateStatus();
  };
  const openSessions = () => {
    const remoteOptions = remoteMachines.flatMap(machine => (machine.snapshot.sessions ?? []).map(session => ({ id: `${machine.id}:${session.id}`, title: `${session.title} · ${machine.name}`, displayId: session.id, parentId: session.parentId, busy: session.busy, activity: session.activity })));
    const { panel, focus } = createSessionSelector(renderer, [...sessions, ...remoteOptions], selectedRemote ? `${selectedRemote.machineId}:${selectedRemote.sessionId}` : current.id, id => {
      const session = sessions.find(item => item.id === id);
      if (session) { closeSelector(); switchSession(session); return; }
      const [machineId, sessionId] = id.split(':');
      if (remoteMachines.some(machine => machine.id === machineId && machine.snapshot.sessions?.some(item => item.id === sessionId))) {
        closeSelector(); selectedRemote = { machineId, sessionId }; remoteRendered = ''; confirmSelector.update(); renderRemote();
      }
    });
    selector = panel; layout.insertBefore(panel, inputBox); showPrompt(false); focus();
  };
  const setWorkflows = (workflowsEnabled: boolean) => { saveDefaults({ workflowsEnabled }); if (!workflowsEnabled) void remoteConnection?.stopWorkflows(); };
  const openSettings = () => {
    const onOff = (value: boolean) => value ? 'on' : 'off';
    const { panel, focus } = createSettingsPanel(renderer, { initial: 1, tabs: [
      { name: 'Status', rows: () => [
        { label: 'Version', value: cliVersion || 'development' },
        { label: 'Project', value: process.cwd() },
        { label: 'Model', value: current.modelId ?? model },
        { label: 'Permission mode', value: current.mode },
        { label: 'Remote control', value: remoteConnection ? 'connected' : 'off' },
        { label: 'Workflows on this computer', value: onOff(settings.workflowsEnabled === true) },
      ] },
      { name: 'Config', searchable: true, rows: () => [
        { label: 'Permission mode', value: current.mode, hint: 'Supervised asks before each change, auto runs freely, plan only proposes. Also Shift+Tab.', change: () => setMode(nextMode(current.mode)) },
        { label: 'Auto-collapse tool calls', value: onOff(settings.autoCollapse !== false), hint: 'Hide tool call details once a response finishes.', change: () => saveDefaults({ autoCollapse: settings.autoCollapse === false }) },
        { label: 'Workflows on this computer', value: onOff(settings.workflowsEnabled === true), hint: 'Lets your web workflows that choose this machine run shell commands here while /remote is connected.', change: () => setWorkflows(settings.workflowsEnabled !== true) },
      ] },
    ] });
    selector = panel; layout.insertBefore(panel, inputBox); showPrompt(false); focus();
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
    current.mode = mode; if (!headless) defaultMode = mode; saveDefaults({ mode }); current.updatedAt = Date.now(); persist(); updateStatus();
  };
  if (resumed) transcripts.switchTo(current);
  updateStatus(); input.focus();
  if (updateError) say(`Update failed: ${updateError.message}`);
  else if (resumed) say(`Restarted with Eniloop ${cliVersion}.`);
  // The service cannot replace itself, so it never offers an update to the web.
  if (!headless) checkForUpdate();
  const updateTimer = headless ? undefined : setInterval(checkForUpdate, 60 * 60 * 1000);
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
    // From the web, these would disconnect or try to replace the service.
    if (headless && fromRemote && (message === '/remote' || message === '/update')) return;
    if (message === '/remote') {
      if (remoteConnection) { remoteConnection.stop(); remoteConnection = undefined; remoteMachines = []; selectedRemote = undefined; transcripts.switchTo(current); saveDefaults({ remoteEnabled: false }); updateStatus(); say('Remote mode disabled.'); return; }
      if (connectingRemote) return;
      connectingRemote = true;
      void client.listModels().then(items => { remoteModelChoices = topModels(items); }).catch(() => {});
      void startRemote(() => ({ ...remoteSnapshot(sessions.map(session => ({ ...session, modelId: session.modelId ?? model }))), project: process.cwd(), workflows: settings.workflowsEnabled === true, platform: process.platform, models: remoteModelChoices, version: cliVersion, update: newVersion, updateError, rejected }), async (command, commandId) => {
        const reject = (reason: string) => { rejected = [...rejected.slice(-19), { id: commandId, session: command.session, reason }]; };
        // Listing models is a network request, so only do it for a model we have not already offered.
        const hasModel = async (id: string) => {
          if (!remoteModelChoices.some(choice => choice.id === id)) remoteModelChoices = await client.listModels().then(topModels, () => remoteModelChoices);
          return remoteModelChoices.some(choice => choice.id === id);
        };
        const modelMissing = 'That model isn’t available on this computer right now. Pick another and try again.';
        if (updating && (command.type === 'new' || command.type === 'input')) { reject('Eniloop is checking for an update on this computer. Try again in a moment.'); return; }
        if (command.type === 'update') {
          if (headless) { updateError = failedUpdate('This computer runs in the background. Run eniloop update on it, then eniloop serve on.'); return; }
          switchSession(current); void update(); return;
        }
        if (command.type === 'delegate') {
          const state = command.session ? remoteParents.get(command.session) : undefined;
          if (!validRemoteDelegation(command, state) || !command.session || !command.text || !command.parentRunId) return;
          if (sessions.some(item => item.id === command.session)) return;
          const session = createSession(command.session); session.mode = 'supervised'; session.parentId = `web:${command.parentRunId}`; persist();
          void startSessionTask(session, command.text, undefined, true); return;
        }
        if (command.type === 'new') {
          if (command.session && sessions.some(item => item.id === command.session)) return;
          if (command.project && command.project !== process.cwd()) { reject('This computer is connected to a different project. Switch projects there and try again.'); say('Remote thread was not started: this CLI is connected to a different project.'); return; }
          if (command.model && !await hasModel(command.model)) { reject(modelMissing); say('Remote thread was not started: the selected model is unavailable.'); return; }
          const session = createSession(command.session); session.modelId = command.model; switchSession(session); persist(); if (command.text) submitMessage(command.text, true); return;
        }
        const session = sessions.find(item => item.id === command.session);
        if (!session) { reject('That thread isn’t open on this computer any more.'); return; }
        if (!canApplyRemoteCommand(command, session)) { reject('This thread moved on before that arrived. Have a look, then try again.'); transcripts.append(session, { kind: 'notice', text: 'Remote command was not applied because the session changed.' }); return; }
        if (command.type === 'model' && command.model) {
          if (!await hasModel(command.model)) { reject(modelMissing); transcripts.append(session, { kind: 'notice', text: 'Model change failed: model unavailable.' }); return; }
          if ((session.busy || session.history.length) && !session.handoffFrom) session.handoffFrom = session.modelId ?? model;
          session.modelId = command.model; persist(); transcripts.append(session, { kind: 'notice', text: `Model: ${command.model}${session.busy ? ' (handoff at the next model request)' : ''}` });
          if (session === current) updateStatus(); return;
        }
        if (command.type === 'message' && command.text) {
          const messageId = command.messageId ?? commandId;
          if (session.receivedMessageIds?.includes(messageId)) return;
          if (command.ceiling === 'supervised' && session.mode === 'auto') session.mode = 'supervised';
          threadMessages.enqueue(session.id, command.text);
          session.receivedMessageIds = [...(session.receivedMessageIds ?? []), messageId].slice(-100);
          persist();
          if (!session.busy && !session.pending) { const next = threadMessages.take(session.id); if (next) void startSessionTask(session, next, undefined, true); }
          return;
        }
        switchSession(session);
        if (command.type === 'cancel') cancelCurrent();
        else if (command.type === 'mode' && modes.includes(command.mode as Mode)) setMode(command.mode as Mode);
        else if (command.type === 'input' && command.text) submitMessage(command.text, true);
      }, (error, ended) => {
        if (closing) return;
        if (!headless) say(`Remote connection: ${error}`);
        else if (ended) giveUp(error);
        else report(error);
      }, machines => { remoteMachines = machines; if (!closing && selectedRemote) renderRemote(); }, parents => {
        remoteParents = updateRemoteParents(sessions, parents);
      }).then(connection => { if (closing) connection.stop(); else { remoteConnection = connection; saveDefaults({ remoteEnabled: true }); say('Remote mode enabled. Sessions appear in /sessions.'); if (headless) process.stdout.write(`Ready to control from the web: ${process.cwd()}\n`); } }).catch(error => { const message = `Remote control failed: ${error instanceof Error ? error.message : 'Unknown error'}`; if (!headless) say(message); else if (signInRefused(error)) giveUp(`${message} Then run eniloop serve on.`, 0); else giveUp(message); }).finally(() => { connectingRemote = false; });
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
    if (current.pending && message !== '/model' && !message.startsWith('/model ')) {
      if (current.confirm && !/^(y|yes|n|no)$/i.test(message)) { say('Choose Yes or No with the arrow keys, or enter yes or no.'); return; }
      const resolve = current.pending; current.pending = undefined; current.question = undefined; current.questionId = undefined; current.confirm = undefined; sayMessage(current, 'user', value, Date.now()); confirmSelector.update(); resolve(value); return;
    }
    if (message === '/exit' || message === '/quit') { close(); return; }
    if (message === '/help') { say('/new  Create a session\n/sessions  Choose a session (● running)\n/switch <id>  Switch sessions\n/cancel or Esc  Cancel the current task\n/model  Select a model\n/attach <path>  Attach a file to the next message\n/settings auto-collapse [on|off]  Set tool call display\n/settings workflows [on|off]  Let web workflows run on this computer\n/context  Show context budget and saved summary\n/remote  Connect or disconnect remote control\n/mode [supervised|auto|plan]  Change mode\n/clear  Clear conversation\n/update  Update Eniloop and restart\n/exit  Quit'); return; }
    if (updating) { say('Checking for updates. Try again in a moment.'); return; }
    if ((current.busy && message !== '/model' && !message.startsWith('/model ')) || (selectingModel && !fromRemote)) { say('This session is running. Use /new or /switch to work in another session.'); return; }
    current.prompts.add(message);
    if (message === '/clear') { current.attachments = []; current.history.length = 0; current.messageTimings = {}; current.context = undefined; current.contextUsage = undefined; current.promptTokens = undefined; current.contextModel = undefined; transcripts.clear(current); current.updatedAt = Date.now(); persist(); updateStatus(); say('Conversation cleared.'); return; }
    if (message === '/context') { say(`${contextTokenLabel(current.promptTokens, contextLimit(current.contextModel))}\n${contextUsageLabel(current.contextUsage)}\n${current.context ? `Saved summary (${current.context.through} messages compacted):\n${current.context.summary}` : 'No saved context summary yet.'}`); return; }
    if (message === '/settings' || message.startsWith('/settings ')) {
      const choice = message.slice(9).trim();
      if (!choice) { openSettings(); return; }
      if (choice === 'auto-collapse') { say(`Auto-collapse tool calls: ${settings.autoCollapse !== false ? 'on' : 'off'}. Use /settings auto-collapse on|off to change.`); return; }
      if (choice === 'auto-collapse on' || choice === 'auto-collapse off') {
        const autoCollapse = choice.endsWith(' on'); saveDefaults({ autoCollapse }); say(`Auto-collapse tool calls: ${autoCollapse ? 'on' : 'off'}.`); return;
      }
      if (choice === 'workflows') { say(`Workflows on this computer: ${settings.workflowsEnabled === true ? 'on' : 'off'}. When on, your Eniloop workflows that choose this machine run their commands here, in ~/.eniloop/workflows. Use /settings workflows on|off to change.`); return; }
      if (choice === 'workflows on' || choice === 'workflows off') {
        const workflowsEnabled = choice.endsWith(' on'); setWorkflows(workflowsEnabled);
        say(workflowsEnabled ? 'Workflows on this computer: on. Workflows that choose this machine run shell commands here (including repository install scripts) when /remote is connected. Use /settings workflows off to stop.' : 'Workflows on this computer: off.'); return;
      }
      say('Use /settings auto-collapse [on|off] or /settings workflows [on|off].'); return;
    }
    if (message === '/attach' || message.startsWith('/attach ')) {
      const path = message.slice(7).trim();
      if (!path) { say('Use /attach <file path>.'); return; }
      try {
        const attachment = readAttachment(path);
        const maxAttachmentBytes = attachmentMaxBytes();
        if (current.attachments.reduce((sum, item) => sum + item.size, 0) + attachment.size > maxAttachmentBytes) throw new Error(`Attachments together must be at most ${attachmentSizeLabel(maxAttachmentBytes)}.`);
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
          if ((current.busy || current.history.length) && !current.handoffFrom) current.handoffFrom = current.modelId ?? model;
          current.modelId = choice.id; persist(); updateStatus(); say(`Model: ${choice.name}${current.busy ? " (handoff at the next model request)" : ""}`);
        } else openSelector(choices);
      }).catch(error => say(`Could not list models: ${error instanceof Error ? error.message : 'Unknown error'}`)).finally(() => { selectingModel = false; });
      return;
    }
    if (message.startsWith('/')) { say('Unknown command. Use /help.'); return; }
    startSessionTask(current, message);
  }
  function startSessionTask(session: Session, message: string, parent?: Session, followup = false): Promise<string> {
    const chosenModel = session.modelId ?? model;
    const startedAt = Date.now(), startedMonotonic = performance.now(), userIndex = session.history.length;
    const attachments = session.attachments; session.attachments = [];
    session.busy = true; session.runStarted = performance.now(); session.updatedAt = Date.now(); session.runId = randomUUID(); session.activity = 'Thinking…'; session.controller = new AbortController(); persist();
    if (session.title === 'New session') {
      const fallback = message.replace(/\s+/g, ' ').slice(0, 60);
      session.title = fallback;
      void generateSessionTitle(client, message, process.env.SIE_TITLE_MODEL).then(title => {
        if (!closing && title && session.title === fallback) { session.title = title; persist(); if (session === current) updateStatus(); }
      }).catch(error => { if (!closing) transcripts.append(session, { kind: 'notice', text: `Could not save session title: ${error instanceof Error ? error.message : 'Unknown error'}` }); });
    }
    sayMessage(session, 'user', message + attachments.map(item => `\n[Attached: ${item.name}]`).join(''), startedAt); updateStatus();
    const toolEntries = new Set<TranscriptEntry>();
    const sessionSay = (text: string, tool = false) => { if (!closing) { const entry: TranscriptEntry = { kind: 'notice', text, ...(tool ? { localOnly: true } : {}) }; if (tool) toolEntries.add(entry); transcripts.append(session, entry); } };
    const promptUser = async (question: string, kind?: 'text' | 'confirm') => { session.question = question; session.questionId = randomUUID(); sessionSay(question, question.startsWith('Run this command?\n')); return new Promise<string>(resolve => { session.pending = resolve; session.confirm = kind === 'confirm' ? 'yes' : undefined; if (session === current) confirmSelector.update(session.confirm); }); };
    let children = 0;
    const childControllers: AbortController[] = [];
    const childResults = new Map<string, Promise<string>>();
    const reportedChildren = new Set<string>();
    const parentSignal = parent?.controller?.signal;
    const cancelChild = () => session.controller?.abort();
    parentSignal?.addEventListener('abort', cancelChild, { once: true });
    if (parentSignal?.aborted) cancelChild();
    const ceiling = parent?.mode;
    const effectiveMode = () => {
      if (session.parentId?.startsWith('web:')) {
        const state = remoteParents.get(session.id);
        return remoteChildMode(session.mode, session.parentId, state);
      }
      if (!parent) return session.mode;
      if (parent.mode === 'plan' || session.mode === 'plan') return 'plan';
      if (ceiling === 'supervised' || parent.mode === 'supervised' || session.mode === 'supervised') return 'supervised';
      return 'auto';
    };
    return runLocalAgent({ client, model: chosenModel, getModel: () => session.modelId ?? model, onModelRequest: requested => { if (session.handoffFrom) { if (session.handoffFrom !== requested) sessionSay(`Context handoff: ${modelLabel(session.handoffFrom)} → ${modelLabel(requested)}.`); session.handoffFrom = undefined; } }, prompt: message, content: attachmentContent(message, attachments), getMode: effectiveMode, threadContext: { id: session.id, parentId: parent?.id ?? (session.parentId?.startsWith('web:') ? session.parentId.slice(4) : undefined) },
      sendThread: async (sessionId, text) => {
        const target = sessions.find(item => item.id === sessionId);
        if (!target || !target.busy || (threadParents.get(target.id) !== session && threadParents.get(session.id) !== target)) throw new Error('Target must be a running parent or child thread.');
        threadMessages.enqueue(target.id, `Message from thread ${session.id}:\n${text}`);
        persist();
        return 'Message queued.';
      },
      sendWebThread: signedIn() ? async (callId, threadId, text, repositoryId) => {
        const ceiling = effectiveMode();
        if (ceiling === 'plan') throw new Error('Thread messaging is unavailable in plan mode.');
        const requestKey = createHash('sha256').update(`cli-message:${session.runId}:${callId}`).digest('hex');
        const projectId = repositoryId ?? remoteParents.get(session.id)?.repository_id;
        await webThreadsRequest(undefined, { action: 'send_agent', thread_id: threadId, message: text, request_key: requestKey, ceiling, ...(projectId ? { repository_id: projectId } : {}) });
        return 'Message queued.';
      } : undefined,
      spawnThread: parent || followup || session.parentId?.startsWith('web:') ? undefined : async task => {
        if (children >= 3) throw new Error('Thread limit reached for this run.');
        if (session.controller?.signal.aborted) throw new Error('Parent task was cancelled.');
        children++;
        const child = createSession(); child.mode = session.mode; child.modelId = chosenModel; child.parentId = session.id; threadParents.set(child.id, session); persist();
        childResults.set(child.id, startSessionTask(child, task, session));
        if (child.controller) childControllers.push(child.controller);
        return `Started thread ${child.id}.`;
      },
      waitThread: parent || followup ? undefined : async sessionId => {
        const result = childResults.get(sessionId);
        if (!result) throw new Error('Target must be a child started by this task.');
        const answer = await result;
        reportedChildren.add(sessionId);
        return answer;
      },
      finishThreads: parent || followup ? undefined : async () => {
        const pending = [...childResults].filter(([id]) => !reportedChildren.has(id));
        if (!pending.length) return undefined;
        const answers = await Promise.all(pending.map(async ([id, result]) => ({ id, answer: await result })));
        for (const { id } of answers) reportedChildren.add(id);
        return answers.map(({ id, answer }) => `Thread ${id}:\n${answer}`).join('\n\n');
      }, history: session.history, context: session.context, onContext: value => { session.context = value; },
      onPromptTokens: tokens => { session.promptTokens = tokens; session.contextModel = chosenModel; if (!closing && session === current) updateStatus(); },
      onContextUsage: usage => { session.contextUsage = usage; if (!closing && session === current) updateStatus(); },
      onCompacted: () => { session.activity = 'Thinking…'; sessionSay('Context compaction complete.'); if (!closing && session === current) updateStatus(); },
      promptUser, signal: session.controller.signal,
      onStreamText: text => { session.liveText = text; },
      onTool: name => { if (!closing && name !== 'shell') transcripts.append(session, { kind: 'notice', text: name.replaceAll('_', ' '), tool: name, remoteOnly: true }); },
      onState: state => { if (state === 'compacting') sessionSay('Compacting conversation context…'); session.activity = ({ thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for input', compacting: 'Compacting context…', done: 'Done' })[state]; if (!closing && session === current) updateStatus(); },
      onCommand: command => { if (!closing) transcripts.append(session, { kind: 'notice', text: command, tool: 'shell', remoteOnly: true }); if (session.mode !== 'supervised') sessionSay(`$ ${command}`, true); },
      onCommandResult: result => sessionSay(`Command finished with exit code ${result.exitCode}.`, true)
    }).then(answer => {
      session.liveText = undefined;
      if (closing) return answer;
      const finishedAt = Date.now(), durationMs = Math.max(0, Math.round(performance.now() - startedMonotonic));
      session.messageTimings ??= {};
      session.messageTimings[userIndex] = { timestamp: startedAt };
      session.messageTimings[session.history.length - 1] = { timestamp: finishedAt, durationMs };
      session.updatedAt = finishedAt; persist();
      if (settings.autoCollapse !== false) transcripts.discard(session, toolEntries);
      sayMessage(session, 'assistant', answer, finishedAt, session.modelId ?? model, durationMs);
      return answer;
    }).catch(error => { session.liveText = undefined; session.attachments.unshift(...attachments); session.activity = error instanceof AgentCancelledError ? 'Cancelled' : 'Error'; const message = error instanceof AgentCancelledError ? 'Task cancelled.' : `Error: ${error instanceof Error ? error.message : 'Agent failed.'}`; sessionSay(message); return message; }).finally(() => { for (const controller of childControllers) controller.abort(); parentSignal?.removeEventListener('abort', cancelChild); session.busy = false; session.idleId = randomUUID(); session.pending = undefined; session.question = undefined; session.questionId = undefined; session.runId = undefined; session.confirm = undefined; session.controller = undefined; const next = !closing && (!parent || (parent.busy && !parentSignal?.aborted)) ? threadMessages.take(session.id) : undefined; persist(); if (next) void startSessionTask(session, next, parent, true); if (!closing && session === current) { confirmSelector.update(); updateStatus(); } });
  }
  for (const session of sessions) {
    if (session.parentId) continue;
    const next = threadMessages.take(session.id);
    if (next) { persist(); void startSessionTask(session, next, undefined, true); }
  }
  if (headless || settings.remoteEnabled) submitMessage('/remote');
  if (headless) for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => renderer.destroy());
  await new Promise<void>(resolve => renderer.once(CliRenderEvents.DESTROY, () => {
    closing = true;
    stopLogo(); thinking.stop();
    clearInterval(updateTimer);
    for (const session of sessions) session.controller?.abort();
    resolve();
  }));
  await renderer.closed;
  await Promise.race([remoteConnection?.stop(), new Promise(resolve => setTimeout(resolve, 2000))]);
  return restart;
}
