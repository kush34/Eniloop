import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../../lib/connections';
import { getSession, verifyRepository } from '../../../../lib/github';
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
    const repository = await getConnection(session.userId);
    if (!repository) return NextResponse.json({ checkedAt: Date.now(), runs: [] }, { headers });
    const result = await getRunCompletions(session.userId, repository, since);
    // Verify the repository whose run data is about to leave the server.
    if (result.runs.length && !(await verifyRepository(repository, session.token))) {
      return NextResponse.json({ checkedAt: result.checkedAt, runs: [] }, { headers });
    }
    return NextResponse.json(result, { headers });
  } catch {
    return new NextResponse(null, { status: 503, headers });
  }
}
