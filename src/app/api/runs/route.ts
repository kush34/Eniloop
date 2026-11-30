import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../lib/connections';
import { config, equal, getSession, repositories, snapshotIssue } from '../../../lib/github';
import { enqueueRun } from '../../../lib/runs';

export async function POST(request: NextRequest) {
  try {
    const { origin } = config(), session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const issueValue = form.get('issue'), requestKey = form.get('request_key');
    if (typeof issueValue !== 'string' || !/^[1-9]\d{0,8}$/.test(issueValue) || typeof requestKey !== 'string' || !/^[a-f0-9]{64}$/.test(requestKey)) return new NextResponse('Invalid run request.', { status: 400 });
    const saved = await getConnection(session.userId);
    if (!saved || String(saved.id) !== form.get('repository')) return new NextResponse('Repository connection changed. Return home and try again.', { status: 409 });
    const repo = (await repositories(session.token)).find(item => item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repo) return new NextResponse('Repository is no longer accessible.', { status: 403 });
    if (!process.env.SIE_BASE_URL) return new NextResponse('SIE_BASE_URL is not configured. Set it to a trusted SIE server and restart the app before starting a run.', { status: 503 });
    if (!process.env.SIE_CODE_MODEL?.trim()) return new NextResponse('SIE_CODE_MODEL is not configured. Set it to a model served by SIE and restart the app.', { status: 503 });
    const { issue, sha } = await snapshotIssue(repo, Number(issueValue), session.token);
    const id = await enqueueRun(session.userId, repo, issue, sha, requestKey);
    return NextResponse.redirect(`${origin}/?tab=executions&queued=${encodeURIComponent(id)}`, 303);
  } catch {
    return new NextResponse('Unable to queue the run. Check repository access and try again.', { status: 502 });
  }
}
