import { after, NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../lib/connections';
import { config, equal, feedbackPullHead, getSession, repositories, reviewFeedback, snapshotDefaultBranch, snapshotIssue } from '../../../lib/github';
import { availableModels } from '../../../lib/models';
import { enqueueRun, feedbackSource, scheduleQueuedRun, workflowRunSources } from '../../../lib/runs';
import { getWorkflow, workflowId, workflowVersion } from '../../../lib/workflows';
import { validateWorkflow } from '../../../worker/workflows/workflows.ts';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  // Set once a Home submission is authenticated and valid, so later failures go back to the composer.
  let home: { origin: string; issue: string } | undefined;
  let json = false;
  const fail = (reason: string, message: string, status: number) => json
    ? new NextResponse(message, { status })
    : home
    ? NextResponse.redirect(`${home.origin}/?tab=home&error=${reason}&issue=${home.issue}`, 303)
    : new NextResponse(message, { status });
  try {
    const { origin } = config(), session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    json = form.get('response') === 'json';
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const issueValue = form.get('issue'), requestKey = form.get('request_key');
    const sourceRun = form.get('source_run'), notes = form.get('feedback_notes'), promptValue = form.get('prompt'), author = form.get('feedback_author');
    const sourceRequested = sourceRun !== null;
    const directTask = form.get('task') === '1';
    const publishTask = form.get('publish_task') === '1';
    const sharedFeedback = form.get('feedback_from_run') === '1';
    if ((!sourceRequested && !directTask && (typeof issueValue !== 'string' || !/^[1-9]\d{0,8}$/.test(issueValue))) || typeof requestKey !== 'string' || !/^[a-f0-9]{64}$/.test(requestKey)) return new NextResponse('Invalid run request.', { status: 400 });
    // Only the literal "home" changes where we go next; the value is never used in a URL.
    if (!sourceRequested && form.get('return_to') === 'home') home = { origin, issue: !directTask && typeof issueValue === 'string' ? issueValue : '' };
    // Optional requester instructions sent with an issue from the Home composer.
    if (promptValue !== null && typeof promptValue !== 'string') return fail('connection', 'Instructions must be text.', 400);
    const prompt = typeof promptValue === 'string' ? promptValue.trim() : '';
    if (directTask && (sourceRequested || issueValue !== null || !prompt)) return fail('connection', 'A task description is required.', 400);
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
    if (sharedFeedback && (!sourceRequested || workflowRequested || typeof sourceRun !== 'string' || !/^[1-9]\d{0,17}$/.test(sourceRun))) return fail('connection', 'Invalid feedback request.', 400);
    if (author !== null && (typeof author !== 'string' || author.length > 120 || /[\r\n\0]/.test(author))) return fail('connection', 'Invalid feedback author.', 400);
    const validSource = typeof sourceRun === 'string' && /^[1-9]\d{0,17}$/.test(sourceRun);
    const sharedSource = sharedFeedback && validSource ? await feedbackSource(repo, sourceRun) : undefined;
    const source = sharedFeedback ? sharedSource : validSource ? (await workflowRunSources(session.userId, repo, sourceRun))[0] : undefined;
    const workflow = sharedFeedback ? sharedSource?.workflow : workflowRequested ? await getWorkflow(session.userId, String(workflowKey), Number(version)) : undefined;
    if (workflowRequested && (!workflow || validateWorkflow(workflow).length)) return fail('connection', 'This workflow version is unavailable or invalid.', 400);
    if (sourceRequested && (!workflow || typeof sourceRun !== 'string' || !/^[1-9]\d{0,17}$/.test(sourceRun) ||
        typeof notes !== 'string' || notes.length > 2000 || (sharedFeedback && !notes.trim()) || validateWorkflow(workflow).length)) return fail('connection', 'Invalid source execution or feedback.', 400);
    if (sourceRequested && !source) return fail('connection', 'The source execution is unavailable.', 404);
    const { issue, sha: issueSha } = directTask
      ? { issue: { number: null, title: prompt.replace(/\s+/g, ' ').slice(0, 120), body: prompt, _eniloo_direct_task: true, _eniloo_publish_task: publishTask }, sha: await snapshotDefaultBranch(repo, session.token) }
      : await snapshotIssue(repo, source?.number ?? Number(issueValue), session.token, !!source);
    const sha = source?.pull_request ? await feedbackPullHead(repo, source.pull_request, session.token) : issueSha;
    let feedback: { run: string; notes: string; source_url: string; commit: string; author: string; submitted_by: string; review?: Awaited<ReturnType<typeof reviewFeedback>> } | undefined;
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
      const submittedBy = session.user || session.userId;
      feedback = { run: source.id, notes: text, source_url: review?.url ?? 'unknown', commit: ownPull ? review!.commit : 'unknown', author: typeof author === 'string' && author.trim() ? author.trim() : review ? '' : submittedBy, submitted_by: submittedBy, review };
    }
    const agentMode = form.get('agent_mode');
    if (agentMode !== null && (typeof agentMode !== 'string' || !['auto', 'plan', 'supervised'].includes(agentMode))) return fail('failed', 'Invalid agent mode.', 400);
    const snapshot = { ...issue, ...(!workflowRequested && agentMode && { _eniloo_agent_mode: agentMode }), ...(!workflowRequested && !sourceRequested && form.get('publish_task') === '0' && { _eniloo_no_pr: true }), ...(prompt && { _eniloo_prompt: prompt }), ...(feedback && { _eniloo_feedback: feedback }) };
    const id = await enqueueRun(session.userId, repo, snapshot, sha, requestKey, model, workflow);
    scheduleQueuedRun(id, after);
    const done = encodeURIComponent(id);
    if (json) return NextResponse.json({ id });
    return NextResponse.redirect(home ? `${origin}/?tab=home&run=${done}&queued=${done}` : `${origin}/?tab=executions&${workflow ? `run=${done}&` : ''}queued=${done}`, 303);
  } catch {
    return fail('failed', 'Unable to queue the run. Check repository access and try again.', 502);
  }
}
