import Link from 'next/link';
import { cookies } from 'next/headers';
import { config, getSession, openIssues, random, repositoryLabels, repositories } from '../lib/github';
import { workflowRunSources } from '../lib/runs';
import { ensureConnection } from '../lib/connections';
import { getWorkflow, listWorkflows, workflowId, workflowVersion } from '../lib/workflows';
import { WorkflowEditor, WorkflowList } from './workflow-views';
import type { Issue, Repository } from '../lib/github';
import type { SavedWorkflow } from '../worker/workflows/workflows.ts';

export async function Loops({ id, version, template }: { id?: string; version?: string; template?: string }) {
  const sessionId = (await cookies()).get('eniloo')?.value;
  let session;
  try {
    config();
    session = await getSession(sessionId);
  } catch {
    return <div className="loops-list"><h1>Loops</h1><p className="notice" role="alert">Unable to load the workspace. Check the GitHub connection and try again.</p><Link href="/?tab=connectors">Open Connectors</Link></div>;
  }
  if (!session?.token || !session.userId || !session.csrf) return <div className="loops-list"><h1>Loops</h1><p>Sign in to create and run workflows.</p><a className="button" href="/api/auth/login">Sign in with GitHub</a></div>;

  let workflows: SavedWorkflow[];
  let workflow: SavedWorkflow | undefined;
  try {
    workflows = await listWorkflows(session.userId);
    if (id && workflowId.test(id)) {
      workflow = version && workflowVersion.test(version) ? await getWorkflow(session.userId, id, Number(version))
        : workflows.find(item => item.id === id);
    }
  } catch {
    return <div className="loops-list"><h1>Loops</h1><p className="notice" role="alert">Unable to load workflows. Try again once workflow storage is available.</p></div>;
  }
  const model = process.env.SIE_CODE_MODEL?.trim();
  if (!id) return <WorkflowList workflows={workflows} model={model}/>;
  if (id !== 'new' && !workflow) return <div className="loops-list"><Link href="/?tab=loops">Back to Loops</Link><h1>Workflow unavailable</h1><p>This workflow version could not be found.</p></div>;

  const historical = !!workflow && workflows.find(item => item.id === id)?.version !== workflow.version;
  let repository: Repository | undefined, issueError = false;
  try {
    repository = await ensureConnection(session, await repositories(session.token));
  } catch { issueError = true; }

  let issues: Issue[] = [], labels: string[] | undefined;
  let sources: Awaited<ReturnType<typeof workflowRunSources>> = [];
  if (repository) {
    const [open, history, available] = await Promise.allSettled([
      openIssues(repository, session.token),
      workflowRunSources(session.userId, repository),
      historical ? undefined : repositoryLabels(repository, session.token),
    ]);
    if (open.status === 'fulfilled') issues = open.value;
    if (history.status === 'fulfilled') sources = history.value;
    if (available.status === 'fulfilled') labels = available.value;
    issueError = open.status === 'rejected' || history.status === 'rejected';
  }
  return <WorkflowEditor key={`${id}:${version ?? ''}:${template ?? ''}`} initial={workflow}
    historical={historical} labels={labels}
    template={id === 'new' ? template ?? (version === 'starter' ? 'starter' : undefined) : undefined} csrf={session.csrf} repository={repository} issues={issues.map(({ number, title }) => ({ number, title }))}
    sources={sources} issueError={issueError} requestKey={random()} model={model}/>;
}
