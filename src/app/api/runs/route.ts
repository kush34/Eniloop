import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../lib/connections';
import { config, equal, getSession, repositories, snapshotIssue } from '../../../lib/github';
import { availableModels } from '../../../lib/models';
import { enqueueRun } from '../../../lib/runs';

export async function POST(request: NextRequest) {
  // Set once a Home submission is authenticated and valid, so later failures go back to the composer.
  let home: { origin: string; issue: string } | undefined;
  const fail = (reason: string, message: string, status: number) => home
    ? NextResponse.redirect(`${home.origin}/?tab=home&error=${reason}&issue=${home.issue}`, 303)
    : new NextResponse(message, { status });
  try {
    const { origin } = config(), session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const issueValue = form.get('issue'), requestKey = form.get('request_key');
    if (typeof issueValue !== 'string' || !/^[1-9]\d{0,8}$/.test(issueValue) || typeof requestKey !== 'string' || !/^[a-f0-9]{64}$/.test(requestKey)) return new NextResponse('Invalid run request.', { status: 400 });
    // Only the literal "home" changes where we go next; the value is never used in a URL.
    if (form.get('return_to') === 'home') home = { origin, issue: issueValue };
    const saved = await getConnection(session.userId);
    if (!saved || String(saved.id) !== form.get('repository')) return fail('connection', 'Repository connection changed. Return home and try again.', 409);
    const repo = (await repositories(session.token)).find(item => item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repo) return fail('access', 'Repository is no longer accessible.', 403);
    if (!process.env.SIE_BASE_URL) return fail('config', 'SIE_BASE_URL is not configured. Set it to a trusted SIE server and restart the app before starting a run.', 503);
    if (!process.env.SIE_CODE_MODEL?.trim()) return fail('config', 'SIE_CODE_MODEL is not configured. Set it to a model served by SIE and restart the app.', 503);
    const requestedModel = form.get('model');
    const model = requestedModel === null ? process.env.SIE_CODE_MODEL.trim() : requestedModel;
    if (typeof model !== 'string' || !(await availableModels()).includes(model)) return fail('config', 'Selected model is unavailable.', 400);
    const { issue, sha } = await snapshotIssue(repo, Number(issueValue), session.token);
    const id = await enqueueRun(session.userId, repo, issue, sha, requestKey, model);
    const done = encodeURIComponent(id);
    return NextResponse.redirect(home ? `${origin}/?tab=home&run=${done}&queued=${done}` : `${origin}/?tab=executions&queued=${done}`, 303);
  } catch {
    return fail('failed', 'Unable to queue the run. Check repository access and try again.', 502);
  }
}
