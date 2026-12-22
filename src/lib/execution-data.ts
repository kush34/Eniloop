import type { Issue, PullRequestView } from './github';
import type { getProposals, getThreadRun, getThreadRuns } from './runs';

export const executionsHref = '/?tab=executions';

type RunSummary = Awaited<ReturnType<typeof getThreadRuns>>[number];
type Run = Awaited<ReturnType<typeof getThreadRun>>;

export type ExecutionSummary = Omit<RunSummary, 'own' | 'created_at'> & { created_at: string };
export type ExecutionRun = Omit<Run, 'created_at' | 'events_after' | 'pull_request_url'> & { created_at: string };
export type ExecutionProposals = (Omit<Awaited<ReturnType<typeof getProposals>>[number], 'created_at'> & { created_at: string })[] | null;
export type ExecutionDetail = { repository: { id: number; name: string }; connected: boolean; run: ExecutionRun; proposals: ExecutionProposals; canApprove: boolean; canMerge: boolean; pullRequest: PullRequestView | null;
  // Set when `run.events` holds only the events after this id.
  eventsAfter?: string };
// `repository` is the selected project, which new runs start in. The list and details cover every project.
export type ExecutionWorkspace = { scope: string; csrf: string; userId: string; repository: { id: number; name: string } | null };
export type ExecutionIssues = { issues: Pick<Issue, 'number' | 'title'>[]; error?: string };
export type ExecutionResponse = { status: 'disconnected' } | {
  status: 'ready';
  workspace: ExecutionWorkspace;
  list?: ExecutionSummary[];
  detail?: ExecutionDetail | null;
  options?: ExecutionIssues;
};
