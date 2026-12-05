import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../lib/connections';
import { config, equal, getSession, repositories, reviewFeedback, snapshotIssue } from '../../../lib/github';
import { availableModels } from '../../../lib/models';
import { enqueueRun, workflowRunSources } from '../../../lib/runs';
import { getWorkflow, workflowId, workflowVersion } from '../../../lib/workflows';
import { validateWorkflow } from '../../../../milestone/workflows.ts';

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
    const sourceRun = form.get('source_run'), notes = form.get('feedback_notes');
    const sourceRequested = sourceRun !== null;
    if ((!sourceRequested && (typeof issueValue !== 'string' || !/^[1-9]\d{0,8}$/.test(issueValue))) || typeof requestKey !== 'string' || !/^[a-f0-9]{64}$/.test(requestKey)) return new NextResponse('Invalid run request.', { status: 400 });
    // Only the literal "home" changes where we go next; the value is never used in a URL.
    if (!sourceRequested && typeof issueValue === 'string' && form.get('return_to') === 'home') home = { origin, issue: issueValue };
    const saved = await getConnection(session.userId);
    if (!saved || String(saved.id) !== form.get('repository')) return fail('connection', 'Repository connection changed. Return home and try again.', 409);
    const repo = (await repositories(session.token)).find(item => item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repo) return fail('access', 'Repository is no longer accessible.', 403);
    if (!process.env.SIE_BASE_URL) return fail('config', 'SIE_BASE_URL is not configured. Set it to a trusted SIE server and restart the app before starting a run.', 503);
    if (!process.env.SIE_CODE_MODEL?.trim()) return fail('config', 'SIE_CODE_MODEL is not configured. Set it to a model served by SIE and restart the app.', 503);
    const requestedModel = form.get('model');
    const model = requestedModel === null ? process.env.SIE_CODE_MODEL.trim() : requestedModel;
    if (typeof model !== 'string' || !(await availableModels()).includes(model)) return fail('config', 'Selected model is unavailable.', 400);
    const workflowKey = form.get('workflow'), version = form.get('workflow_version');
    const workflowRequested = workflowKey !== null || version !== null;
    if (workflowRequested && (typeof workflowKey !== 'string' || !workflowId.test(workflowKey) ||
        typeof version !== 'string' || !workflowVersion.test(version))) return fail('connection', 'Invalid workflow version.', 400);
    const workflow = workflowRequested ? await getWorkflow(session.userId, String(workflowKey), Number(version)) : undefined;
    if (workflowRequested && (!workflow || validateWorkflow(workflow).length)) return fail('connection', 'This workflow version is unavailable or invalid.', 400);
    if (sourceRequested && (!workflow || typeof sourceRun !== 'string' || !/^[1-9]\d{0,17}$/.test(sourceRun) ||
        typeof notes !== 'string' || notes.length > 2000)) return fail('connection', 'Invalid source execution or feedback.', 400);
    const source = sourceRequested ? (await workflowRunSources(session.userId, repo, String(sourceRun)))[0] : undefined;
    if (sourceRequested && !source) return fail('connection', 'The source execution is unavailable.', 404);
    const { issue, sha } = await snapshotIssue(repo, source?.number ?? Number(issueValue), session.token, !!source);
    let feedback: { run: string; notes: string; source_url: string; commit: string; review?: Awaited<ReturnType<typeof reviewFeedback>> } | undefined;
    if (source) {
      const text = String(notes).trim();
      let review: Awaited<ReturnType<typeof reviewFeedback>>;
      try {
        review = await reviewFeedback(repo, text, session.token);
      } catch {
        return fail('failed', 'Unable to read the GitHub link. Check it and repository access, or paste the feedback text.', 422);
      }
      // A commit only counts as affected when the feedback is on the source run's own pull request.
      const ownPull = !!review?.pull && review.pull.toLowerCase() === source.pull_request?.toLowerCase();
      feedback = { run: source.id, notes: text, source_url: review?.url ?? 'unknown', commit: ownPull ? review!.commit : 'unknown', review };
    }
    const snapshot = feedback ? { ...issue, _eniloo_feedback: feedback } : issue;
    const id = await enqueueRun(session.userId, repo, snapshot, sha, requestKey, model, workflow);
    const done = encodeURIComponent(id);
    return NextResponse.redirect(home ? `${origin}/?tab=home&run=${done}&queued=${done}` : `${origin}/?tab=executions&${workflow ? `run=${done}&` : ''}queued=${done}`, 303);
  } catch {
    return fail('failed', 'Unable to queue the run. Check repository access and try again.', 502);
  }
}
