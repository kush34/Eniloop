import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession } from '../../../../lib/github';
import { stopRun } from '../../../../lib/runs';

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const id = form.get('run');
    if (typeof id !== 'string' || !/^[1-9]\d{0,17}$/.test(id)) return new NextResponse('Invalid run.', { status: 400 });
    if (!await stopRun(session.userId, id)) return new NextResponse('Run not found or already finished.', { status: 409 });
    return NextResponse.json({ stopped: true });
  } catch {
    return new NextResponse('Unable to stop the run. Please try again.', { status: 500 });
  }
}
