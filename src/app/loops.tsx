import Link from 'next/link';
import { cookies } from 'next/headers';
import { config, getSession, openIssues, random, repositories } from '../lib/github';
import { workflowRunSources } from '../lib/runs';
import { getConnection } from '../lib/connections';
import { getWorkflow, listWorkflows, workflowId, workflowVersion } from '../lib/workflows';
import { WorkflowEditor, WorkflowList } from './workflow-views';
import type { Issue, Repository } from '../lib/github';
import type { SavedWorkflow } from '../../milestone/workflows.ts';

export async function Loops({ id, version }: { id?: string; version?: string }) {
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

  let repository: Repository | undefined, issues: Issue[] = [], issueError = false;
  try {
    const saved = await getConnection(session.userId);
    if (saved) {
      repository = (await repositories(session.token)).find(repo => repo.id === saved.id && repo.installation === saved.installation && repo.name === saved.name);
      if (repository) issues = await openIssues(repository, session.token);
    }
  } catch { issueError = true; }

  let sources: Awaited<ReturnType<typeof workflowRunSources>> = [];
  if (repository) {
    try { sources = await workflowRunSources(session.userId, repository); }
    catch { issueError = true; }
  }
  return <WorkflowEditor key={`${id}:${version ?? ''}`} initial={workflow}
    historical={!!workflow && workflows.find(item => item.id === id)?.version !== workflow.version}
    template={id === 'new' && version === 'starter'} csrf={session.csrf} repository={repository} issues={issues.map(({ number, title }) => ({ number, title }))}
    sources={sources} issueError={issueError} requestKey={random()} model={model}/>;
}
