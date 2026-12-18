import { NextResponse, type NextRequest } from 'next/server';
import { config, equal, getSession, canReviewRepository, repositories } from '../../../../lib/github';
import { getConnection } from '../../../../lib/connections';
import { captureServerEvent } from '../../../../lib/posthog-server';
import { proposalAction } from '../../../../lib/proposal-actions';

export async function POST(request: NextRequest) {
  try {
    const { origin } = config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const run = form.get('run'), version = form.get('version'), action = form.get('action'), reason = form.get('reason');
    if (typeof run !== 'string' || !/^[1-9]\d{0,17}$/.test(run) || typeof version !== 'string' || !/^[1-9]\d{0,8}$/.test(version) || (action !== 'replay' && action !== 'approve' && action !== 'reject') || (reason !== null && typeof reason !== 'string')) return new NextResponse('Invalid request.', { status: 400 });
    const repo = await getConnection(session.userId);
    if (!repo || !(await repositories(session.token)).some(r => r.id === repo.id && r.name === repo.name && r.installation === repo.installation) || !(await canReviewRepository(repo, session.token))) return new NextResponse('A repository maintainer is required.', { status: 403 });
    try { await proposalAction(session.userId, repo, run, Number(version), action, reason || ''); }
    catch (error) { return new NextResponse(error instanceof Error ? error.message : 'Unable to update proposal.', { status: 409 }); }
    captureServerEvent('proposal_action', session.userId, { action });
    return NextResponse.redirect(`${origin}/?tab=executions&run=${run}&proposal=${version}#proposal`, 303);
  } catch { return new NextResponse('Unable to update proposal.', { status: 502 }); }
}
