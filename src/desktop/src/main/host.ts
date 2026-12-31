import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ChatMessage } from '@superlinked/sie-sdk';
import { AgentCancelledError, runLocalAgent } from '../../../cli/agent.ts';
import { currentCredentials, login as cliLogin, logout as cliLogout, signInRefused } from '../../../cli/auth.ts';
import { contextTokenLabel, contextUsageLabel, type ContextSummary, type ContextUsage } from '../../../cli/context.ts';
import { modes } from '../../../cli/modes.ts';
import { appClientId, appUrl, createModelClient, modelSource, type ModelClient } from '../../../cli/model-client.ts';
import { modelLabel, topModels, type ModelChoice } from '../../../cli/models.ts';
import { machineId } from '../../../cli/presence.ts';
import { generateSessionTitle } from '../../../cli/session-title.ts';
import { newSession, SessionStore, type MessageTiming } from '../../../cli/sessions.ts';
import { loadSettings, saveSettings, validRemoteUrl, type Settings } from '../../../cli/settings.ts';
import { shellEnv } from '../../../cli/update.ts';
import type { ModelSummary } from '../../../worker/agent/check-models.ts';
import type { AuthState, Entry, HostState, LiveEvent, Mode, PromptView, SessionView, Snapshot } from '../shared/types.ts';

export type HostEvents = {
  snapshot: (snapshot: Snapshot) => void;
  session: (session: SessionView) => void;
  live: (event: LiveEvent) => void;
};

export type CommandResultView = { status: 'done' | 'denied' | 'skipped' | 'error'; exitCode?: number; stdout?: string; stderr?: string };

/** The desktop shows prompts and errors without CLI instructions. */
export function friendlyError(error: unknown) {
  const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  const offline = error instanceof Error && (error.message === 'fetch failed' || error.name === 'TimeoutError'
    || (typeof code === 'string' && ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)));
  if (offline) return 'Could not reach the Eniloop app. Check your connection and try again.';
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return message
    .replace(/CLI sign-in failed: /g, 'Sign-in failed: ')
    .replace(/Unable to complete CLI sign-in\./g, 'Unable to complete sign-in. Try again shortly.')
    .replace(/Run eniloop login to use your Eniloop account, or set SIE_BASE_URL to connect to a SIE server\./g, 'Sign in to Eniloop to get started.')
    .replace(/Run eniloop login again\./g, 'Sign in again.')
    .replace(/Run eniloop login\./g, 'Sign in to Eniloop.');
}

function messageText(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.flatMap(part => part.type === 'text' || part.type === 'input_text' ? [part.text] : []).join('\n');
}

export function commandResult(content: string | undefined): CommandResultView {
  if (content === undefined) return { status: 'error', stderr: 'No result was recorded for this command.' };
  const trimmed = content.trim();
  if (trimmed.startsWith('{')) {
    try {
      const value = JSON.parse(trimmed) as { exitCode?: unknown; stdout?: unknown; stderr?: unknown };
      if (typeof value.exitCode === 'number') {
        return {
          status: 'done', exitCode: value.exitCode,
          ...(typeof value.stdout === 'string' ? { stdout: value.stdout } : {}),
          ...(typeof value.stderr === 'string' ? { stderr: value.stderr } : {}),
        };
      }
    } catch { /* Denied and failed calls are plain text. */ }
  }
  if (content === 'Command denied by user.') return { status: 'denied' };
  if (content.startsWith('Command skipped')) return { status: 'skipped' };
  if (content.startsWith('Tool error: ')) return { status: 'error', stderr: content.slice('Tool error: '.length) };
  return { status: 'error', stderr: content };
}

/** Rebuild the visible transcript from saved history so reloads and finished runs match. */
export function entriesFromHistory(history: ChatMessage[], timings: Record<number, MessageTiming> = {}): Entry[] {
  const results = new Map<string, string>();
  for (const item of history) {
    if (item.role !== 'tool' || !item.tool_call_id) continue;
    results.set(item.tool_call_id, typeof item.content === 'string' ? item.content : JSON.stringify(item.content));
  }
  const entries: Entry[] = [];
  let seq = 0;
  const nextId = () => `h${seq++}`;
  history.forEach((item, index) => {
    if (item.role === 'user' || item.role === 'assistant') {
      const text = messageText(item.content);
      if (text) entries.push({ id: nextId(), kind: 'message', role: item.role, text, ...timings[index] });
    }
    if (item.role !== 'assistant' || !item.tool_calls?.length) return;
    for (const call of item.tool_calls) {
      if (call.function.name !== 'shell') continue;
      let command: string | undefined;
      try {
        const args = JSON.parse(call.function.arguments) as { command?: unknown };
        if (typeof args.command === 'string' && args.command.trim()) command = args.command;
      } catch { /* Invalid tool arguments never ran a command. */ }
      if (!command) continue;
      entries.push({ id: nextId(), kind: 'command', command, ...commandResult(results.get(call.id)) });
    }
  });
  return entries;
}

type DesktopSession = {
  id: string;
  title: string;
  history: ChatMessage[];
  updatedAt: number;
  mode: Mode;
  modelId?: string;
  handoffFrom?: string;
  context?: ContextSummary;
  messageTimings?: Record<number, MessageTiming>;
  busy: boolean;
  activity: string;
  entries: Entry[];
  seq: number;
  liveText?: string;
  liveTimer?: ReturnType<typeof setTimeout>;
  pending?: { resolve: (answer: string) => void; prompt: PromptView; commandId?: string };
  controller?: AbortController;
  lastCommandId?: string;
  activeCommandId?: string;
  tokens?: number;
  contextModel?: string;
  contextUsage?: ContextUsage;
};

const activityLabel = { thinking: 'Thinking…', running: 'Running command…', waiting: 'Waiting for your answer', compacting: 'Compacting context…', done: 'Done' } as const;

/** Main-process agent runtime for one project folder. Electron APIs stay out so it can be tested with Node. */
export class AgentHost {
  private emit: HostEvents;
  private settings: Settings;
  private client?: ModelClient;
  private source?: { kind: 'sie' | 'app'; url: string };
  private modelInfo: ModelSummary[] = [];
  private models: ModelChoice[] = [];
  private defaultModel?: string;
  private cwd: string;
  private store: SessionStore;
  private sessions: DesktopSession[] = [];
  private currentId = '';
  private auth: AuthState = { state: 'signed-out' };
  private error?: string;
  private loginBusy = false;

  constructor(emit: HostEvents, cwd: string) {
    this.emit = emit;
    this.cwd = cwd;
    this.settings = loadSettings();
    this.store = new SessionStore(cwd);
  }

  async start() {
    await this.init();
  }

  private async init() {
    this.error = undefined;
    try {
      this.loadSessions();
    } catch (error) {
      this.error = friendlyError(error);
      this.pushSnapshot();
      return;
    }
    await this.connect();
    this.pushSnapshot();
  }

  private initialMode(): Mode {
    return modes.includes(this.settings.mode as Mode) ? this.settings.mode as Mode : 'supervised';
  }

  private blankSession(): DesktopSession {
    return { ...newSession(), mode: this.initialMode(), busy: false, activity: 'Ready', entries: [], seq: 0 };
  }

  private readSessions(store: SessionStore): { sessions: DesktopSession[]; currentId: string } {
    const sessions: DesktopSession[] = store.load().map(item => ({
      id: item.id, title: item.title, history: item.history, updatedAt: item.updatedAt,
      mode: item.mode && modes.includes(item.mode) ? item.mode : this.initialMode(),
      modelId: item.modelId, context: item.context, messageTimings: item.messageTimings,
      busy: false, activity: 'Ready', entries: entriesFromHistory(item.history, item.messageTimings), seq: 0,
    })).sort((a, b) => b.updatedAt - a.updatedAt);
    if (!sessions.length) sessions.push(this.blankSession());
    return { sessions, currentId: sessions[0].id };
  }

  private loadSessions() {
    const loaded = this.readSessions(this.store);
    this.sessions = loaded.sessions;
    this.currentId = loaded.currentId;
  }

  private async connect() {
    this.error = undefined;
    let source: ReturnType<typeof modelSource>;
    try {
      source = modelSource();
    } catch {
      this.client = undefined; this.source = undefined; this.models = []; this.defaultModel = undefined; this.modelInfo = [];
      this.auth = { state: 'signed-out' };
      return;
    }
    this.source = source;
    const client = createModelClient(source);
    this.client = client;
    try {
      const list = await client.listModels();
      this.modelInfo = list;
      const choices = topModels(list);
      if (!choices.length) throw new Error('No tool-capable models are available right now.');
      if (source.kind === 'app') {
        const credentials = await currentCredentials();
        this.auth = { state: 'signed-in', login: credentials.login, source: 'app' };
      } else {
        this.auth = { state: 'signed-in', login: '', source: 'sie' };
      }
      const configured = this.settings.model ?? ((source.kind === 'app' ? shellEnv : process.env).SIE_CODE_MODEL?.trim() || await client.defaultModel?.());
      this.defaultModel = configured || choices[0]?.id;
      if (this.defaultModel && !choices.some(choice => choice.id === this.defaultModel)) choices.push({ id: this.defaultModel, name: modelLabel(this.defaultModel) });
      this.models = choices;
      this.error = undefined;
    } catch (error) {
      const message = friendlyError(error);
      this.models = []; this.defaultModel = undefined; this.modelInfo = [];
      if (source.kind === 'app' && signInRefused(error)) {
        this.client = undefined;
        this.auth = { state: 'signed-out', error: message };
        return;
      }
      if (source.kind === 'app') {
        try {
          const credentials = await currentCredentials();
          this.auth = { state: 'signed-in', login: credentials.login, source: 'app' };
          this.error = message;
        } catch {
          this.client = undefined;
          this.auth = { state: 'signed-out', error: message };
        }
      } else {
        this.auth = { state: 'signed-in', login: '', source: 'sie' };
        this.error = message;
      }
    }
  }

  private modelFor(session: DesktopSession) {
    return session.modelId ?? this.defaultModel ?? this.models[0]?.id ?? '';
  }

  private contextLimit(id: string | undefined) {
    if (!id || id.includes('@')) return undefined; // Profiles may override the route's window.
    const value = this.modelInfo.find(item => item.name === id || item.aliases?.includes(id))?.contextLength;
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }

  private currentSession(): DesktopSession | undefined {
    return this.sessions.find(session => session.id === this.currentId);
  }

  private requireSession(id: string) {
    const session = this.sessions.find(item => item.id === id);
    if (!session) throw new Error('That session is no longer available.');
    return session;
  }

  private view(session: DesktopSession): SessionView {
    return {
      id: session.id, title: session.title, mode: session.mode, modelId: this.modelFor(session),
      busy: session.busy, activity: session.activity, entries: session.entries,
      ...(session.liveText !== undefined ? { liveText: session.liveText } : {}),
      ...(session.pending ? { pendingPrompt: session.pending.prompt } : {}),
      usage: {
        label: session.tokens === undefined ? '' : contextTokenLabel(session.tokens, this.contextLimit(session.contextModel)),
        detail: contextUsageLabel(session.contextUsage),
      },
      updatedAt: session.updatedAt,
      autoCollapse: this.settings.autoCollapse !== false,
    };
  }

  private state(): HostState {
    return {
      auth: this.auth,
      cwd: this.cwd,
      sessions: [...this.sessions].sort((a, b) => b.updatedAt - a.updatedAt).map(session => ({
        id: session.id, title: session.title, busy: session.busy, activity: session.activity,
        needsInput: !!session.pending, updatedAt: session.updatedAt,
      })),
      currentSessionId: this.currentId,
      models: this.models,
      ...(this.defaultModel ? { defaultModel: this.defaultModel } : {}),
      settings: { mode: this.initialMode(), autoCollapse: this.settings.autoCollapse !== false },
      ...(this.error ? { error: this.error } : {}),
    };
  }

  snapshot(): Snapshot {
    const session = this.currentSession();
    return { state: this.state(), session: session ? this.view(session) : null };
  }

  private pushSnapshot() {
    this.emit.snapshot(this.snapshot());
  }

  private pushSession(session: DesktopSession) {
    if (session === this.currentSession()) this.emit.session(this.view(session));
  }

  private pushLive(session: DesktopSession) {
    if (session !== this.currentSession()) return;
    this.emit.live({ sessionId: session.id, ...(session.liveText !== undefined ? { text: session.liveText } : {}) });
  }

  private entryId(session: DesktopSession) {
    return `e${++session.seq}`;
  }

  private persist() {
    this.store.save(this.sessions.map(session => ({
      id: session.id, title: session.title, history: session.history, updatedAt: session.updatedAt,
      mode: session.mode, ...(session.modelId ? { modelId: session.modelId } : {}),
      ...(session.messageTimings ? { messageTimings: session.messageTimings } : {}),
      ...(session.context ? { context: session.context } : {}),
    })));
  }

  hasRunningSessions() {
    return this.sessions.some(session => session.busy);
  }

  folder() {
    return this.cwd;
  }

  async newSession() {
    const current = this.currentSession();
    if (current && !current.busy && !current.pending && current.history.length === 0 && current.title === 'New session') {
      this.currentId = current.id;
      this.pushSnapshot();
      return;
    }
    const session = this.blankSession();
    this.sessions.unshift(session);
    this.currentId = session.id;
    this.pushSnapshot();
  }

  async selectSession(id: string) {
    this.requireSession(id);
    if (this.currentId === id) return;
    this.currentId = id;
    this.pushSnapshot();
  }

  async setFolder(folder: string) {
    if (this.hasRunningSessions()) throw new Error('Wait for running sessions to finish before switching folders.');
    const directory = resolve(folder);
    let info: ReturnType<typeof statSync>;
    try { info = statSync(directory); } catch { throw new Error('That folder is not available.'); }
    if (!info.isDirectory()) throw new Error('Choose a folder.');
    if (directory === this.cwd) return;
    const store = new SessionStore(directory);
    const loaded = this.readSessions(store);
    this.cwd = directory;
    this.store = store;
    this.sessions = loaded.sessions;
    this.currentId = loaded.currentId;
    this.pushSnapshot();
  }

  async send(sessionId: string, raw: string) {
    const session = this.requireSession(sessionId);
    const message = raw.trim();
    if (!message) throw new Error('Write a message first.');
    if (message.length > 200_000) throw new Error('That message is too long.');
    if (session.pending) throw new Error('Answer the pending question first.');
    if (session.busy) throw new Error('This session is already running. Wait for it to finish or cancel it.');
    if (!this.client) throw new Error('Sign in to Eniloop to start a session.');
    if (!this.modelFor(session)) throw new Error('No model is available right now.');
    if (this.currentId !== session.id) this.currentId = session.id;
    this.startRun(session, message);
    this.pushSnapshot();
  }

  private scheduleLive(session: DesktopSession) {
    if (session !== this.currentSession() || session.liveTimer) return;
    session.liveTimer = setTimeout(() => {
      session.liveTimer = undefined;
      if (session.liveText !== undefined) this.pushLive(session);
    }, 40);
  }

  private finishStreaming(session: DesktopSession) {
    if (session.liveTimer) { clearTimeout(session.liveTimer); session.liveTimer = undefined; }
    session.liveText = undefined;
  }

  private settleCommands(session: DesktopSession, status: 'cancelled' | 'error') {
    for (const entry of session.entries) {
      if (entry.kind === 'command' && (entry.status === 'approval' || entry.status === 'running')) entry.status = status;
    }
    session.lastCommandId = undefined;
    session.activeCommandId = undefined;
  }

  private promptUser(session: DesktopSession, question: string, kind?: 'text' | 'confirm'): Promise<string> {
    const command = question.startsWith('Run this command?\n') ? question.slice('Run this command?\n'.length) : undefined;
    const prompt: PromptView = {
      id: randomUUID(), kind: kind === 'confirm' || command !== undefined ? 'confirm' : 'text', question,
      ...(command !== undefined ? { command } : {}),
    };
    return new Promise<string>(resolve => {
      session.pending = {
        prompt,
        resolve: answer => { session.pending = undefined; resolve(answer); },
        ...(command !== undefined && session.lastCommandId ? { commandId: session.lastCommandId } : {}),
      };
      session.activity = 'Waiting for your answer';
      this.pushSnapshot();
    });
  }

  private startRun(session: DesktopSession, message: string) {
    const client = this.client;
    if (!client) throw new Error('Sign in to Eniloop to start a session.');
    const chosenModel = this.modelFor(session);
    const startedAt = Date.now();
    const startedMonotonic = performance.now();
    const userIndex = session.history.length;
    session.busy = true;
    session.updatedAt = startedAt;
    session.activity = 'Thinking…';
    session.controller = new AbortController();
    session.liveText = undefined;
    session.lastCommandId = undefined;
    session.activeCommandId = undefined;
    session.entries.push({ id: this.entryId(session), kind: 'message', role: 'user', text: message, timestamp: startedAt });
    if (session.title === 'New session') {
      const fallback = message.replace(/\s+/g, ' ').slice(0, 60);
      session.title = fallback;
      void generateSessionTitle(client, message, process.env.SIE_TITLE_MODEL).then(title => {
        if (title && session.title === fallback) {
          session.title = title;
          session.updatedAt = Date.now();
          this.persist();
          this.pushSnapshot();
        }
      }).catch(() => {});
    }
    this.persist();
    const signal = session.controller.signal;
    const pushNotice = (text: string) => {
      session.entries.push({ id: this.entryId(session), kind: 'notice', text });
      this.pushSession(session);
    };
    void runLocalAgent({
      client,
      model: chosenModel,
      getModel: () => this.modelFor(session),
      onModelRequest: (requested: string) => {
        if (session.handoffFrom) {
          if (session.handoffFrom !== requested) pushNotice(`Context handoff: ${modelLabel(session.handoffFrom)} → ${modelLabel(requested)}.`);
          session.handoffFrom = undefined;
        }
      },
      prompt: message,
      mode: session.mode,
      getMode: () => session.mode,
      cwd: this.cwd,
      history: session.history,
      context: session.context,
      promptUser: (question: string, kind?: 'text' | 'confirm') => this.promptUser(session, question, kind),
      signal,
      onStreamText: (text: string) => { session.liveText = text; this.scheduleLive(session); },
      onTool: (name: string) => {
        if (name === 'shell' || name === 'ask_user') return;
        session.entries.push({ id: this.entryId(session), kind: 'tool', name: name.replaceAll('_', ' ') });
        this.pushSession(session);
      },
      onState: (state: 'thinking' | 'running' | 'waiting' | 'compacting' | 'done') => {
        if (state === 'compacting') pushNotice('Compacting conversation context…');
        session.activity = activityLabel[state];
        this.pushSession(session);
      },
      onCommand: (command: string) => {
        const supervised = session.mode === 'supervised';
        const entry: Entry = { id: this.entryId(session), kind: 'command', command, status: supervised ? 'approval' : 'running' };
        session.entries.push(entry);
        session.lastCommandId = entry.id;
        if (!supervised) session.activeCommandId = entry.id;
        this.pushSession(session);
      },
      onCommandResult: (result: { exitCode: number; stdout: string; stderr: string }) => {
        const entry = session.entries.find(item => item.id === (session.activeCommandId ?? session.lastCommandId));
        if (entry?.kind === 'command') {
          entry.status = 'done';
          entry.exitCode = result.exitCode;
          entry.stdout = result.stdout;
          entry.stderr = result.stderr;
        }
        session.activeCommandId = undefined;
        session.lastCommandId = undefined;
        this.pushSession(session);
      },
      onContext: (value: ContextSummary | undefined) => { session.context = value; },
      onContextUsage: (usage: ContextUsage) => { session.contextUsage = usage; this.pushSession(session); },
      onPromptTokens: (tokens: number | undefined) => {
        session.tokens = tokens;
        session.contextModel = chosenModel;
        this.pushSession(session);
      },
      onCompacted: () => { pushNotice('Context compaction complete.'); },
    }).then(() => {
      this.finishStreaming(session);
      const finishedAt = Date.now();
      const durationMs = Math.max(0, Math.round(performance.now() - startedMonotonic));
      session.messageTimings ??= {};
      session.messageTimings[userIndex] = { timestamp: startedAt };
      session.messageTimings[session.history.length - 1] = { timestamp: finishedAt, durationMs };
      session.updatedAt = finishedAt;
      session.entries = entriesFromHistory(session.history, session.messageTimings);
      session.activity = 'Done';
    }).catch((error: unknown) => {
      this.finishStreaming(session);
      const cancelled = error instanceof AgentCancelledError || signal.aborted;
      session.activity = cancelled ? 'Cancelled' : 'Error';
      this.settleCommands(session, cancelled ? 'cancelled' : 'error');
      session.entries.push({ id: this.entryId(session), kind: 'notice', text: cancelled ? 'Task cancelled.' : `Error: ${friendlyError(error)}` });
    }).finally(() => {
      this.finishStreaming(session);
      session.busy = false;
      session.pending = undefined;
      session.lastCommandId = undefined;
      session.activeCommandId = undefined;
      session.controller = undefined;
      this.persist();
      this.pushLive(session);
      this.pushSnapshot();
    });
  }

  async answerPrompt(sessionId: string, raw: string) {
    const session = this.requireSession(sessionId);
    const pending = session.pending;
    if (!pending) throw new Error('No question is waiting for an answer.');
    let answer: string;
    if (pending.prompt.kind === 'confirm') {
      const normalized = raw.trim().toLowerCase();
      if (!['yes', 'no', 'y', 'n'].includes(normalized)) throw new Error('Answer yes or no.');
      answer = normalized === 'yes' || normalized === 'y' ? 'yes' : 'no';
    } else {
      answer = raw.trim();
      if (!answer) throw new Error('Write an answer first.');
    }
    if (pending.commandId) {
      const entry = session.entries.find(item => item.id === pending.commandId);
      if (entry?.kind === 'command') {
        if (answer === 'yes') { entry.status = 'running'; session.activeCommandId = entry.id; }
        else entry.status = 'denied';
      }
    }
    pending.resolve(answer);
    this.pushSnapshot();
  }

  async cancel(sessionId: string) {
    const session = this.requireSession(sessionId);
    if (!session.controller || session.controller.signal.aborted) throw new Error('No active task to cancel.');
    session.activity = 'Cancelling…';
    session.pending = undefined;
    this.settleCommands(session, 'cancelled');
    session.controller.abort();
    this.pushSnapshot();
  }

  async setMode(sessionId: string, mode: Mode) {
    if (!modes.includes(mode)) throw new Error('Unknown permission mode.');
    const session = this.requireSession(sessionId);
    session.mode = mode;
    session.updatedAt = Date.now();
    this.settings = { ...this.settings, mode };
    saveSettings(this.settings);
    this.pushSnapshot();
  }

  async setModel(sessionId: string, modelId: string) {
    const session = this.requireSession(sessionId);
    if (!this.models.some(choice => choice.id === modelId)) throw new Error('That model is not available right now.');
    if ((session.busy || session.history.length) && !session.handoffFrom) session.handoffFrom = this.modelFor(session);
    session.modelId = modelId;
    if (session.busy) session.entries.push({ id: this.entryId(session), kind: 'notice', text: `Model: ${modelLabel(modelId)} (handoff at the next model request)` });
    this.persist();
    this.pushSnapshot();
  }

  async login() {
    if (this.loginBusy) return;
    this.loginBusy = true;
    this.error = undefined;
    this.auth = { state: 'signing-in' };
    this.pushSnapshot();
    try {
      const url = appUrl();
      if (!validRemoteUrl(url)) throw new Error('The app URL must be an HTTPS origin or a localhost HTTP origin.');
      const clientId = await appClientId(url);
      if (!clientId) throw new Error(`Could not reach ${url}. Check that the app is running and supports Eniloop sign-in.`);
      await cliLogin(clientId, url, await machineId(), code => {
        this.auth = { state: 'signing-in', ...code };
        this.pushSnapshot();
      });
      this.settings = { ...loadSettings(), remoteUrl: url };
      saveSettings(this.settings);
    } catch (error) {
      this.auth = { state: 'signed-out', error: friendlyError(error) };
      this.loginBusy = false;
      this.pushSnapshot();
      return;
    }
    try {
      await this.connect();
    } finally {
      this.loginBusy = false;
      this.pushSnapshot();
    }
  }

  async logout() {
    if (this.hasRunningSessions()) throw new Error('Wait for running sessions to finish before signing out.');
    if (this.auth.state !== 'signed-in' || this.auth.source !== 'app') throw new Error('No Eniloop account is signed in.');
    await cliLogout();
    this.client = undefined; this.source = undefined; this.models = []; this.defaultModel = undefined; this.modelInfo = []; this.error = undefined;
    this.auth = { state: 'signed-out' };
    this.pushSnapshot();
  }

  async retry() {
    if (this.hasRunningSessions()) throw new Error('Wait for running sessions to finish.');
    await this.init();
  }

  dispose() {
    for (const session of this.sessions) {
      if (session.liveTimer) clearTimeout(session.liveTimer);
      session.controller?.abort();
    }
  }
}
