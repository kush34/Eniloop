import type { Checkpoint } from './workflow-runner.ts';
import type { AgentCheckpoint } from './agent.ts';
import type { SavedWorkflow } from './workflows.ts';

// Structural types so production code and test fakes share one contract with no loose typing.
export type Row = object;
export type QueryResult<R> = { rows: R[]; rowCount: number | null };
export interface Db {
  query<R extends Row = Row>(sql: string, values?: unknown[]): Promise<QueryResult<R>>;
}
export interface DbClient extends Db {
  release(): void;
}
export interface Pool extends Db {
  connect(): Promise<DbClient>;
}

export type HttpInit = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };
export interface HttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type HttpFetch = (url: string, init?: HttpInit) => Promise<HttpResponse>;

export type CommandOptions = { cwd?: string; timeoutMs?: number };
export type CommandOutput = { exitCode: number; stdout: string; stderr?: string };
export interface CommandSandbox {
  commands: { run(command: string, options?: CommandOptions): Promise<CommandOutput> };
}
export interface FileSandbox {
  files: { write(path: string, data: string | Buffer): Promise<unknown>; read(path: string): Promise<string> };
}
export interface Sandbox extends CommandSandbox, FileSandbox {
  kill(): Promise<unknown>;
}

export interface IssueSnapshot {
  number?: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  state?: string;
  updated_at?: string;
  _eniloo_installation_id?: number | string;
  _eniloo_repository_id?: number | string;
  _eniloo_model?: string;
  _eniloo_direct_task?: boolean;
  _eniloo_publish_task?: boolean;
  _eniloo_no_pr?: boolean;
  _eniloo_workflow?: SavedWorkflow;
  _eniloo_feedback?: unknown;
  _eniloo_prompt?: string;
  _eniloo_comment_url?: string;
  _eniloo_pr_branch?: string;
  _eniloo_referenced_issues?: { number: number; title: string; body: string }[];
  _eniloo_review?: { path: string; line?: number; hunk?: string };
  _eniloo_github_requester?: { id: number; login: string };
}

export type AgentWorkspaceCheckpoint = { sandboxId: string } & (
  { checkpoint: AgentCheckpoint; summary?: never } | { summary: string; checkpoint?: never }
);
export type AgentContinuation = AgentWorkspaceCheckpoint
  | { phase: 'plan'; files: { path: string; content: string }[]; sandboxId?: never }
  | { phase: 'inspect' | 'checkout'; sandboxId?: never };

export interface Job {
  id: number | string;
  run_id: number | string;
  lease_token: string;
  requester: string;
  repository: string;
  base_sha: string;
  issue_number: number | null;
  issue_snapshot: IssueSnapshot;
  workflow_checkpoint?: Checkpoint | { agent: AgentContinuation } | null;
  draft?: boolean;
}

/** A scaler holds this advisory lock exclusively while it shrinks the worker pool; claims try it shared, so none start meanwhile. */
export const DRAIN_LOCK_ID = 1162762573;
/** SQL condition for every claim: true unless a scaler is draining. Evaluated once per statement and released with it. */
export const CLAIM_GATE = `(SELECT pg_try_advisory_xact_lock_shared(${DRAIN_LOCK_ID}))`;

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// Reads a nested field from untrusted JSON; every step may be missing or the wrong type.
export function dig(value: unknown, ...keys: (string | number)[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

export function errorField(error: unknown, key: string): unknown {
  if (!isRecord(error)) return undefined;
  const value: unknown = error[key];
  return value;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = errorField(error, 'message');
  return typeof message === 'string' ? message : '';
}
