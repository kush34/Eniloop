import { NextResponse, type NextRequest } from 'next/server';
import { parseIssueLabels, validateWorkflow, type Workflow } from '../../../worker/workflows/workflows.ts';
import { canReviewRepository, config, equal, getSession, repositoryLabels, verifyRepository } from '../../../lib/github';
import { getConnection } from '../../../lib/connections';
import { captureServerEvent } from '../../../lib/posthog-server';
import { saveWorkflow, workflowId } from '../../../lib/workflows';

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== config().origin ||
        !equal(request.headers.get('x-csrf-token'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const body = await request.text();
    if (body.length > 230000) return new NextResponse('Workflow is too large.', { status: 413 });
    let payload;
    try { payload = JSON.parse(body); } catch { return new NextResponse('Invalid workflow.', { status: 400 }); }
    const errors = validateWorkflow(payload?.definition);
    if (errors.length) return new NextResponse(errors.join(' '), { status: 400 });
    const { name, description, retries, minutes, machine, nodes, edges } = payload.definition as Workflow;
    const autoMerge = nodes.filter(node => node.type === 'pr' && node.config);
    const issueNodes = nodes.filter(node => node.type === 'github-issue' && parseIssueLabels(node.config).length);
    const configuredTrigger = nodes.some(node => node.type === 'trigger' && node.config);
    let triggerRepository: Awaited<ReturnType<typeof getConnection>>;
    if (autoMerge.length || configuredTrigger || issueNodes.length) {
      const selected = await getConnection(session.userId);
      const repo = selected && await verifyRepository(selected, session.token);
      if (!repo || (autoMerge.length || configuredTrigger || issueNodes.length) && !await canReviewRepository(repo, session.token)) return new NextResponse('Only a repository maintainer can configure automatic triggers, GitHub issue creation, or auto-merge.', { status: 403 });
      triggerRepository = repo;
      if (autoMerge.length || issueNodes.length) {
        if (repo.id !== payload.repository || repo.installation !== payload.installation) {
          return new NextResponse('The connected repository changed. Reload the workflow and select labels again.', { status: 409 });
        }
        const labels = await repositoryLabels(repo, session.token);
        const invalidMerge = autoMerge.find(node => !labels.includes(node.config.slice(11)));
        if (invalidMerge) return new NextResponse(`Choose an existing GitHub label for “${invalidMerge.name}” or disable auto-merge.`, { status: 400 });
        const invalidIssue = issueNodes.find(node => parseIssueLabels(node.config).some(label => !labels.includes(label)));
        if (invalidIssue) return new NextResponse(`Choose existing GitHub labels for “${invalidIssue.name}”.`, { status: 400 });
      }
    }
    if (payload.previous && (typeof payload.previous.id !== 'string' || !workflowId.test(payload.previous.id) ||
        !Number.isInteger(payload.previous.version) || payload.previous.version < 1 || payload.previous.version >= 999999999)) {
      return new NextResponse('Invalid workflow version.', { status: 400 });
    }
    const workflow = await saveWorkflow(session.userId, {
      name: name.trim(), description: description.trim(), retries, minutes, ...(machine ? { machine: machine.toLowerCase() } : {}),
      nodes: nodes.map(({ id, type, name, config, x, y }) => ({ id, type, name: name.trim(), config: type === 'trigger' && config && triggerRepository ? `${config.split(':').slice(0, 2).join(':')}:${triggerRepository.id}:${triggerRepository.installation}` : config, x, y })),
      edges: edges.map(({ from, to, port }) => ({ from, to, port }))
    }, payload.previous);
    if (workflow) captureServerEvent('workflow_saved', session.userId, { updated: Boolean(payload.previous) });
    return workflow ? NextResponse.json(workflow) : new NextResponse('A newer version was saved. Reload the workflow before saving again.', { status: 409 });
  } catch {
    return new NextResponse('Unable to save the workflow. Try again.', { status: 500 });
  }
}
