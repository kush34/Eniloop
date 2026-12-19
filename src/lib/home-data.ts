import type { IssueSummary } from './github';
import type { getThreadRun } from './runs';
import type { Chat, ThreadMessage } from './thread-chat';
import type { ThreadSummary } from './threads';

export type HomeRun = Pick<Awaited<ReturnType<typeof getThreadRun>>, 'id' | 'title' | 'issue_number' | 'issue_body' | 'prompt' | 'status' | 'workflow' | 'model' | 'agent_control' | 'events' | 'retry_finished_at'>;
export type HomeDetail = { kind: 'run'; repository: { id: number; name: string }; run: HomeRun; messages: ThreadMessage[] } |
  { kind: 'chat'; chat: Pick<Chat, 'id' | 'title' | 'prompt' | 'model'>; messages: ThreadMessage[] };

export type HomeComposer = {
  issues: IssueSummary[];
  issueError: boolean;
  files: string[];
  fileError: boolean;
};

export type HomeList = {
  threads: ThreadSummary[];
  runs: { id: string; status: string; title: string }[];
  attention: string[];
};

export type HomeWorkspace = {
  scope: string;
  repository: { id: number; name: string } | null;
  repositories: { id: number; name: string }[];
  csrf: string;
  defaultModel: string;
};

export type HomeResponse = { status: 'signed-out' } | {
  status: 'ready';
  workspace: HomeWorkspace;
  list?: HomeList;
  detail?: HomeDetail | null;
};

export type ProjectComposerResponse = { repositoryId: number; csrf: string; composer: HomeComposer };
