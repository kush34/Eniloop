import { NextResponse, type NextRequest } from 'next/server';
import { displayedRepositories, getSession, repositories } from '../../../../lib/github';
import { getRunCompletions } from '../../../../lib/runs';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId) return new NextResponse(null, { status: 401, headers });
    const cursor = request.nextUrl.searchParams.get('since');
    const since = Number(cursor);
    if (!cursor || !Number.isSafeInteger(Math.trunc(since)) || since < 0) {
      return new NextResponse(null, { status: 400, headers });
    }
    const result = await getRunCompletions(session.userId, await displayedRepositories(session.token), since);
    // Cached access is enough to find nothing; verify it live before run data leaves the server.
    return NextResponse.json(result.runs.length ? await getRunCompletions(session.userId, await repositories(session.token), since) : result, { headers });
  } catch {
    return new NextResponse(null, { status: 503, headers });
  }
}
