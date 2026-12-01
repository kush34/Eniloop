import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession, canReviewRepository, repositories } from '../../../../lib/github';
import { getConnection } from '../../../../lib/connections';
import { decideRun } from '../../../../lib/runs';

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const id = form.get('run'), step = form.get('step'), decision = form.get('decision');
    if (typeof id !== 'string' || !/^[1-9]\d{0,17}$/.test(id) || typeof step !== 'string' ||
        !/^[\w-]{1,80}$/.test(step) || (decision !== 'approve' && decision !== 'reject')) return new NextResponse('Invalid decision.', { status: 400 });
    const repo = await getConnection(session.userId);
    if (!repo || !(await repositories(session.token)).some(r => r.id === repo.id && r.name === repo.name && r.installation === repo.installation)) {
      return new NextResponse('Repository access is required.', { status: 403 });
    }
    if (!(await canReviewRepository(repo, session.token))) {
      return new NextResponse('A repository maintainer must make this decision.', { status: 403 });
    }
    if (!await decideRun(session.userId, repo, id, step, decision === 'approve')) {
      return new NextResponse('This run is no longer waiting for that decision.', { status: 409 });
    }
    return NextResponse.redirect(`${origin}/?tab=executions&run=${id}`, 303);
  } catch {
    return new NextResponse('Unable to record the decision. Try again.', { status: 502 });
  }
}
