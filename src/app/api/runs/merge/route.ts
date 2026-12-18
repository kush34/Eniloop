import { NextResponse, type NextRequest } from 'next/server';
import { mergePullRequest } from '../../../../worker/github/publish.ts';
import { config, equal, getSession, repositories } from '../../../../lib/github';
import { getConnection } from '../../../../lib/connections';
import { captureServerEvent } from '../../../../lib/posthog-server';
import { getThreadRun } from '../../../../lib/runs';

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.user || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const id = form.get('run');
    if (typeof id !== 'string' || !/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid run.', { status: 400 });
    const saved = await getConnection(session.userId);
    const repository = saved && (await repositories(session.token)).find(item =>
      item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repository) return new NextResponse('Repository is no longer accessible.', { status: 403 });
    const run = await getThreadRun(session.userId, repository, id);
    const pullRequest = run?.events.findLast(event => event.kind === 'pull_request' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(event.message))?.message;
    if (!run || !pullRequest) return new NextResponse('This run has no pull request.', { status: 404 });
    const result = await mergePullRequest(repository.name, pullRequest, session.token, session.user, session.userId);
    captureServerEvent('pull_request_merged', session.userId);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/maintainer|Forbidden/i.test(message)) return new NextResponse(message, { status: 403 });
    if (/closed|draft|unavailable|not mergeable|checks/i.test(message)) return new NextResponse(message, { status: 409 });
    return new NextResponse('Unable to merge the pull request. Please try again.', { status: 500 });
  }
}
