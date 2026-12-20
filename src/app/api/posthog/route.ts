import { NextResponse, type NextRequest } from 'next/server';
import { SIEClient } from '@superlinked/sie-sdk';
import { config, equal, getSession, repositories } from '../../../lib/github';
import { bindPostHogRepository, deletePostHogConnection, getPostHogConnection, postHogRepository, postHogScope, savePostHogConnection } from '../../../lib/posthog';
import { captureServerEvent } from '../../../lib/posthog-server';
import { fetchPostHogIssues } from '../../../worker/posthog/issues.ts';
import { fetchPostHogEvidence } from '../../../worker/posthog/evidence.ts';
import { classifyIssue } from '../../../worker/posthog/classifier.ts';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== config().origin || !equal(request.headers.get('x-csrf-token'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const raw = await request.text();
    if (raw.length > 10000) return new NextResponse('Request too large.', { status: 413 });
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { return new NextResponse('Invalid request.', { status: 400 }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return new NextResponse('Invalid request.', { status: 400 });
    if (body.action === 'disconnect') {
      await deletePostHogConnection(session.userId);
      captureServerEvent('posthog_disconnected', session.userId);
      return NextResponse.json({ connected: false });
    }
    if (body.action === 'connect' || body.action === 'bind') {
      if (typeof body.repositoryId !== 'number' || !Number.isSafeInteger(body.repositoryId) || body.repositoryId < 1) return new NextResponse('Choose the GitHub repository for this PostHog project.', { status: 400 });
      const repo = (await repositories(session.token)).find(item => item.id === body.repositoryId);
      if (!repo) return new NextResponse('Repository is no longer accessible.', { status: 403 });
      if (body.action === 'bind') {
        if (!await bindPostHogRepository(session.userId, body.host, body.projectId, repo.id)) return new NextResponse('The PostHog connection changed. Refresh Connectors and try again.', { status: 409 });
        return NextResponse.json({ connected: true });
      }
      if (typeof body.projectId !== 'string' || !/^[1-9]\d{0,15}$/.test(body.projectId)) return new NextResponse('Project ID must be the number in your PostHog URL after /project/.', { status: 400 });
      if ((body.host !== 'https://us.posthog.com' && body.host !== 'https://eu.posthog.com') || typeof body.apiKey !== 'string' || !body.apiKey.trim() || body.apiKey.length > 1024 || /[\r\n]/.test(body.apiKey)) return new NextResponse('Select a region and enter a valid PostHog API key.', { status: 400 });
      const connection = { host: body.host, projectId: body.projectId, apiKey: body.apiKey.trim(), repositoryId: repo.id };
      await fetchPostHogIssues(connection);
      await savePostHogConnection(session.userId, connection);
      captureServerEvent('posthog_connected', session.userId, { host: body.host });
      return NextResponse.json({ connected: true });
    }
    const connection = await getPostHogConnection(session.userId);
    if (!connection) return new NextResponse('Connect PostHog first.', { status: 404 });
    if (!connection.repositoryId) return new NextResponse('Choose a GitHub repository for this PostHog project in Connectors.', { status: 409 });
    const repo = postHogRepository(connection, await repositories(session.token));
    if (!repo) return new NextResponse('The repository linked to PostHog is no longer accessible. Check Connectors.', { status: 403 });
    const scope = postHogScope(connection);
    if ((body.action !== 'list' || body.offset !== 0) && body.scope !== scope) return new NextResponse('The PostHog connection changed. Reload the error list.', { status: 409 });
    if (body.repositoryId !== undefined && body.repositoryId !== repo.id) return new NextResponse(`This PostHog project is linked to ${repo.name}. Choose that repository for the workflow.`, { status: 409 });
    const offset = body.offset;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || offset % 50 !== 0) return new NextResponse('Invalid page.', { status: 400 });
    const page = await fetchPostHogIssues(connection, fetch, offset);
    if (body.action === 'list') return NextResponse.json({ ...page, scope, repository: repo.name, repositoryId: repo.id, host: connection.host, projectId: connection.projectId });
    if (body.action === 'details' || body.action === 'classify') {
      const issue = page.issues.find(item => item.id === body.issueId);
      if (!issue || (body.action === 'classify' && issue.status !== 'active')) return new NextResponse('The PostHog error is no longer available for this action. Refresh the list.', { status: 409 });
      if (body.action === 'details' && body.stream === true) {
        const encoder = new TextEncoder();
        let cancelled = false;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            function send(evidence: string, complete: boolean) {
              if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify({ evidence, complete })}\n`));
            }
            void fetchPostHogEvidence(connection, issue.id, fetch, preview => send(preview, false)).then(evidence => {
              send(evidence, true);
              if (!cancelled) controller.close();
            }).catch(error => {
              if (!cancelled) controller.error(error);
            });
          },
          cancel() { cancelled = true; },
        });
        return new NextResponse(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
      }
      const evidence = await fetchPostHogEvidence(connection, issue.id);
      const enrichedIssue = { ...issue, evidence };
      if (body.action === 'details') return NextResponse.json({ issue: enrichedIssue });
      if (!process.env.SIE_BASE_URL || !process.env.SIE_CODE_MODEL?.trim()) return new NextResponse('Configure the SIE model before assessing issues.', { status: 503 });
      const client = new SIEClient(process.env.SIE_BASE_URL, { apiKey: process.env.SIE_API_KEY, timeoutMs: 120000, waitForCapacity: false });
      const assessment = await classifyIssue(enrichedIssue, repo.name, client, process.env.SIE_CODE_MODEL.trim());
      return NextResponse.json({ issue: enrichedIssue, assessment, repository: repo.name });
    }
    return new NextResponse('Invalid action.', { status: 400 });
  } catch {
    return new NextResponse('Unable to access PostHog or assess the issue. Check the connection and model configuration.', { status: 502 });
  }
}
