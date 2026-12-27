export type Mode = 'supervised' | 'auto' | 'plan';

export type AuthState =
  | { state: 'signed-out'; error?: string }
  | { state: 'signing-in'; userCode?: string; verificationUri?: string; expiresAt?: number; error?: string }
  | { state: 'signed-in'; login: string; source: 'app' | 'sie' };

export type ModelChoice = { id: string; name: string };

export type PromptView = { id: string; kind: 'text' | 'confirm'; question: string; command?: string };

export type CommandStatus = 'approval' | 'running' | 'done' | 'denied' | 'skipped' | 'cancelled' | 'error';

export type Entry =
  | { id: string; kind: 'message'; role: 'user' | 'assistant'; text: string; timestamp?: number; durationMs?: number }
  | { id: string; kind: 'notice'; text: string }
  | { id: string; kind: 'tool'; name: string }
  | { id: string; kind: 'command'; command: string; status: CommandStatus; exitCode?: number; stdout?: string; stderr?: string };

export type SessionView = {
  id: string;
  title: string;
  mode: Mode;
  modelId: string;
  busy: boolean;
  activity: string;
  entries: Entry[];
  liveText?: string;
  pendingPrompt?: PromptView;
  usage: { label: string; detail: string };
  updatedAt: number;
  autoCollapse: boolean;
};

export type SessionSummary = { id: string; title: string; busy: boolean; activity: string; needsInput: boolean; updatedAt: number };

export type HostState = {
  auth: AuthState;
  cwd: string;
  sessions: SessionSummary[];
  currentSessionId: string;
  models: ModelChoice[];
  defaultModel?: string;
  settings: { mode: Mode; autoCollapse: boolean };
  error?: string;
};

export type Snapshot = { state: HostState; session: SessionView | null };

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };

export type LiveEvent = { sessionId: string; text?: string };

export type DesktopApi = {
  snapshot(): Promise<Result<Snapshot>>;
  newSession(): Promise<Result>;
  selectSession(id: string): Promise<Result>;
  send(sessionId: string, text: string): Promise<Result>;
  answerPrompt(sessionId: string, answer: string): Promise<Result>;
  cancel(sessionId: string): Promise<Result>;
  setMode(sessionId: string, mode: Mode): Promise<Result>;
  setModel(sessionId: string, modelId: string): Promise<Result>;
  login(): Promise<Result>;
  logout(): Promise<Result>;
  retry(): Promise<Result>;
  chooseFolder(): Promise<Result<boolean>>;
  openExternal(url: string): Promise<Result>;
  onSnapshot(listener: (snapshot: Snapshot) => void): () => void;
  onSession(listener: (session: SessionView) => void): () => void;
  onLive(listener: (event: LiveEvent) => void): () => void;
};
