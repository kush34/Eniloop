import { cookies } from 'next/headers';
import { ButtonLink, Notice, Page, PageHeader } from '../components/ui';
import { getConnection } from '../lib/connections';
import { allTickets, getSession, repositories, repositoryLabels } from '../lib/github';
import { getThreadRuns } from '../lib/runs';
import { listWorkflows } from '../lib/workflows';
import { Tickets } from './tickets';

export async function TicketsView({ selectedRepo }: { selectedRepo?: string }) {
  try {
    const session = await getSession((await cookies()).get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return <Page>
      <PageHeader title="Tickets" description="Sign in to view and create GitHub issues."/>
      <div><ButtonLink href="/api/auth/login" variant="primary">Sign in with GitHub</ButtonLink></div>
    </Page>;
    const saved = await getConnection(session.userId);
    const repos = await repositories(session.token);
    if (!repos.length) return <Page><PageHeader title="Tickets" description="Connect a GitHub repository to view tickets."/>
      <ButtonLink href="/?tab=connectors" variant="primary">Connect a repository</ButtonLink></Page>;
    const preferred = repos.find(repo => String(repo.id) === selectedRepo) ?? repos.find(repo => repo.id === saved?.id && repo.installation === saved.installation) ?? repos[0];
    const [results, workflowResult] = await Promise.all([
      Promise.all(repos.map(async repo => {
        const [issues, labels, runs] = await Promise.allSettled([allTickets(repo, session.token!), repositoryLabels(repo, session.token!), getThreadRuns(session.userId!, repo)]);
        return { repository: repo, issues: issues.status === 'fulfilled' ? issues.value : null,
          labels: labels.status === 'fulfilled' ? labels.value : null,
          runs: runs.status === 'fulfilled' ? runs.value.map(run => ({ id: run.id, issue: run.issue_number, status: run.status, workflow: run.workflow_name, created: run.created_at.toISOString() })) : null };
      })),
      listWorkflows(session.userId).catch(() => null),
    ]);
    return <Tickets repositories={results} preferred={preferred.id} csrf={session.csrf}
      workflows={workflowResult?.map(({ id, version, name }) => ({ id, version, name })) ?? null}/>;
  } catch {
    return <Page><PageHeader title="Tickets"/><Notice tone="danger" role="alert">Unable to load the GitHub connection. Refresh or check <a href="/?tab=connectors">Connectors</a>.</Notice></Page>;
  }
}
