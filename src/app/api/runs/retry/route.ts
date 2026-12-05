import { after, NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../lib/github';
import { retryRun, scheduleQueuedRun } from '../../../../lib/runs';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const id = form.get('run'), attempt = form.get('attempt');
    if (typeof id !== 'string' || !/^[1-9]\d{0,17}$/.test(id) || typeof attempt !== 'string' ||
        !/^\d{1,10}$/.test(attempt) || Number(attempt) >= 2147483647) return new NextResponse('Invalid retry request.', { status: 400 });
    if (!await retryRun(session.userId, id, Number(attempt))) return new NextResponse('Execution is no longer available to retry.', { status: 409 });
    scheduleQueuedRun(id, after);
    return NextResponse.json({ queued: true });
  } catch {
    return new NextResponse('Unable to retry the execution. Please try again.', { status: 500 });
  }
}
