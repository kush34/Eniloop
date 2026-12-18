import { NextResponse, type NextRequest } from 'next/server';
import { SIEClient } from '@superlinked/sie-sdk';
import { getConnection } from '../../../lib/connections';
import { config, equal, getSession, repositories } from '../../../lib/github';
import { deletePostHogConnection, getPostHogConnection, savePostHogConnection } from '../../../lib/posthog';
import { captureServerEvent } from '../../../lib/posthog-server';
import { fetchPostHogIssues } from '../../../worker/posthog/issues.ts';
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
    if (body.action === 'connect') {
      if (typeof body.projectId !== 'string' || !/^[1-9]\d{0,15}$/.test(body.projectId)) return new NextResponse('Project ID must be the number in your PostHog URL after /project/.', { status: 400 });
      if ((body.host !== 'https://us.posthog.com' && body.host !== 'https://eu.posthog.com') || typeof body.apiKey !== 'string' || !body.apiKey.trim() || body.apiKey.length > 1024 || /[\r\n]/.test(body.apiKey)) return new NextResponse('Select a region and enter a valid PostHog API key.', { status: 400 });
      const connection = { host: body.host, projectId: body.projectId, apiKey: body.apiKey.trim() };
      await fetchPostHogIssues(connection);
      await savePostHogConnection(session.userId, connection);
      captureServerEvent('posthog_connected', session.userId, { host: body.host });
      return NextResponse.json({ connected: true });
    }
    const connection = await getPostHogConnection(session.userId);
    if (!connection) return new NextResponse('Connect PostHog first.', { status: 404 });
    const saved = await getConnection(session.userId);
    const repo = saved && (await repositories(session.token)).find(item => item.id === saved.id && item.installation === saved.installation && item.name === saved.name);
    if (!repo) return new NextResponse('Select an accessible GitHub repository first.', { status: 403 });
    const offset = body.offset;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000 || offset % 50 !== 0) return new NextResponse('Invalid page.', { status: 400 });
    const page = await fetchPostHogIssues(connection, fetch, offset);
    if (body.action === 'list') return NextResponse.json({ ...page, repository: repo.name, repositoryId: repo.id, host: connection.host, projectId: connection.projectId });
    if (body.action === 'classify') {
      const issue = page.issues.find(item => item.id === body.issueId && item.status === 'active');
      if (!issue) return new NextResponse('The active issue is no longer on this page. Refresh the list.', { status: 409 });
      if (!process.env.SIE_BASE_URL || !process.env.SIE_CODE_MODEL?.trim()) return new NextResponse('Configure the SIE model before assessing issues.', { status: 503 });
      const client = new SIEClient(process.env.SIE_BASE_URL, { apiKey: process.env.SIE_API_KEY, timeoutMs: 120000, waitForCapacity: false });
      const assessment = await classifyIssue(issue, repo.name, client, process.env.SIE_CODE_MODEL.trim());
      return NextResponse.json({ issue, assessment, repository: repo.name });
    }
    return new NextResponse('Invalid action.', { status: 400 });
  } catch {
    return new NextResponse('Unable to access PostHog or assess the issue. Check the connection and model configuration.', { status: 502 });
  }
}
