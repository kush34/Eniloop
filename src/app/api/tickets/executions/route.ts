import { NextResponse, type NextRequest } from 'next/server';
import { getSession, repositories } from '../../../../lib/github';
import { getThreadRuns } from '../../../../lib/runs';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId) return NextResponse.json({ error: 'Sign in to view executions.' }, { status: 401, headers });
    const id = request.nextUrl.searchParams.get('repository');
    const installation = request.nextUrl.searchParams.get('installation');
    const repo = (await repositories(session.token)).find(item => String(item.id) === id && String(item.installation) === installation);
    if (!repo) return NextResponse.json({ error: 'Repository is unavailable.' }, { status: 403, headers });
    const runs = await getThreadRuns(session.userId, repo);
    return NextResponse.json(runs.map(run => ({ id: run.id, issue: run.issue_number, status: run.status, workflow: run.workflow_name, created: run.created_at.toISOString() })), { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load executions.' }, { status: 502, headers });
  }
}
