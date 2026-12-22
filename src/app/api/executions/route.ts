import { NextResponse, type NextRequest } from 'next/server';
import { ensureConnection } from '../../../lib/connections';
import { executionRepository } from '../../../lib/execution-repository';
import { canReviewRepository, config, getSession, openIssues, pullRequestView, repositories, type Repository } from '../../../lib/github';
import { getProposals, getRuns, getThreadRun, getThreadRuns, runRepository } from '../../../lib/runs';
import type { EventsCursor } from '../../../lib/run-events';
import type { ExecutionDetail, ExecutionIssues, ExecutionResponse } from '../../../lib/execution-data';

const headers = { 'Cache-Control': 'private, no-store' };
const validRunId = /^[1-9]\d{0,17}$/;

async function issueOptions(repository: Repository, token: string): Promise<ExecutionIssues> {
  try {
    return { issues: (await openIssues(repository, token)).map(({ number, title }) => ({ number, title })) };
  } catch {
    return { issues: [], error: 'Unable to load issues. Check repository access and try again.' };
  }
}

async function runDetail(repository: Repository, userId: string, token: string, id: string, cursor?: EventsCursor): Promise<Omit<ExecutionDetail, 'connected'> | null> {
  if (!validRunId.test(id)) return null;
  let run = await getThreadRun(userId, repository, id, cursor);
  const canReview = await canReviewRepository(repository, token).catch(() => false);
  const canApprove = !run || run.approval_step || run.feedback_run ? canReview : false;
  if (!run && canApprove) [run] = await getRuns(userId, repository.name, { id, repositoryId: repository.id }, cursor);
  if (!run) return null;
  const proposals = run.feedback_run ? await getProposals(run.id).catch(() => null) : [];
  const { events_after: eventsAfter, pull_request_url: pullUrl, ...fields } = run;
  const pullRequest = pullUrl ? await pullRequestView(repository, pullUrl, token).catch(() => null) : null;
  return { repository: { id: repository.id, name: repository.name }, run: { ...fields, created_at: fields.created_at.toISOString() }, canApprove,
    eventsAfter: eventsAfter ?? undefined,
    canMerge: canReview,
    pullRequest,
    proposals: proposals?.map(item => ({ ...item, created_at: item.created_at.toISOString() })) ?? null };
}

export async function GET(request: NextRequest) {
  try {
    config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return NextResponse.json<ExecutionResponse>({ status: 'disconnected' }, { headers });
    const params = request.nextUrl.searchParams;
    const id = params.get('run');
    const requestedRepo = params.get('repo');
    if (requestedRepo !== null && (!id || !/^[1-9]\d{0,15}$/.test(requestedRepo))) return NextResponse.json({ error: 'Invalid repository.' }, { status: 400, headers });
    const after = params.get('after');
    const have = params.get('have');
    if ((after !== null || have !== null) && (!id || !validRunId.test(after ?? '') || !/^[1-9]\d{0,8}$/.test(have ?? ''))) return NextResponse.json({ error: 'Invalid event cursor.' }, { status: 400, headers });
    const cursor = after !== null && have !== null ? { after, have: Number(have) } : undefined;
    const available = await repositories(session.token);
    const saved = await ensureConnection(session, available);
    if (!available.length) return NextResponse.json<ExecutionResponse>({ status: 'disconnected' }, { headers });
    const selected = executionRepository(available, saved, null).repository;
    // A run is shown in the project it belongs to, whichever project is selected.
    const target = id === null ? undefined : requestedRepo !== null ? executionRepository(available, saved, requestedRepo).repository
      : (await runRepository(id, available))?.repository;
    const [runs, detail, options] = await Promise.all([
      id === null ? getThreadRuns(session.userId, available) : undefined,
      id === null ? undefined : target ? runDetail(target, session.userId, session.token, id, cursor) : null,
      id === null && selected && params.has('issues') ? issueOptions(selected, session.token) : undefined,
    ]);
    return NextResponse.json<ExecutionResponse>({ status: 'ready', workspace: {
      scope: session.userId, userId: session.userId, csrf: session.csrf,
      repository: selected ? { id: selected.id, name: selected.name } : null,
    }, list: runs?.map(({ own, created_at, ...run }) => { void own; return { ...run, created_at: created_at.toISOString() }; }),
    detail: detail && { ...detail, connected: detail.repository.id === selected?.id }, options }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load executions. Try again.' }, { status: 502, headers });
  }
}
