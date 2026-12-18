import { after, NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../lib/github';
import { captureServerEvent } from '../../../../lib/posthog-server';
import { retryRun, scheduleQueuedRun } from '../../../../lib/runs';

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const id = form.get('run'), finishedAt = form.get('finished_at');
    if (typeof id !== 'string' || !/^[1-9]\d{0,17}$/.test(id) || typeof finishedAt !== 'string' ||
        !/^\d{1,13}(\.\d{1,6})?$/.test(finishedAt)) return new NextResponse('Invalid retry request.', { status: 400 });
    if (!await retryRun(session.userId, id, finishedAt)) return new NextResponse('Execution is no longer available to retry.', { status: 409 });
    captureServerEvent('run_retried', session.userId);
    scheduleQueuedRun(id, after);
    return NextResponse.json({ queued: true });
  } catch {
    return new NextResponse('Unable to retry the execution. Please try again.', { status: 500 });
  }
}
