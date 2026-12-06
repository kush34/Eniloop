import type { Issue, PullRequestView } from './github';
import type { getProposals, getThreadRun, getThreadRuns } from './runs';

export const executionsHref = '/?tab=executions';

type RunSummary = Awaited<ReturnType<typeof getThreadRuns>>[number];
type Run = Awaited<ReturnType<typeof getThreadRun>>;

export type ExecutionSummary = Omit<RunSummary, 'own' | 'created_at'> & { created_at: string };
export type ExecutionRun = Omit<Run, 'created_at'> & { created_at: string };
export type ExecutionProposals = (Omit<Awaited<ReturnType<typeof getProposals>>[number], 'created_at'> & { created_at: string })[] | null;
export type ExecutionDetail = { run: ExecutionRun; proposals: ExecutionProposals; canApprove: boolean; canMerge: boolean; pullRequest: PullRequestView | null };
export type ExecutionWorkspace = { scope: string; csrf?: string; userId: string; connected?: boolean; repository: { id: number; name: string } };
export type ExecutionIssues = { issues: Pick<Issue, 'number' | 'title'>[]; error?: string };
export type ExecutionResponse = { status: 'disconnected' } | {
  status: 'ready';
  workspace: ExecutionWorkspace;
  list?: ExecutionSummary[];
  detail?: ExecutionDetail | null;
  options?: ExecutionIssues;
};
