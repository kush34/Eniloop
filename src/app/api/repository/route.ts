import { NextResponse, type NextRequest } from 'next/server';
import { getConnection, saveConnection } from '../../../lib/connections';
import { config, equal, getSession, repositories } from '../../../lib/github';
import { captureServerEvent } from '../../../lib/posthog-server';
export async function POST(request: NextRequest) {
  try {
    const { origin } = config(), session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.user || request.headers.get('origin') !== origin) return new NextResponse('Forbidden', { status: 403 });
    const form = await request.formData();
    if (!equal(form.get('csrf'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });
    const repos = await repositories(session.token);
    const repo = repos.find(item => String(item.id) === form.get('repository'));
    if (!repo) return new NextResponse('Repository is no longer available.', { status: 403 });
    const previous = await getConnection(session.userId);
    await saveConnection(session.userId, session.user, repo, session.token, session.expires);
    if (previous?.id !== repo.id) captureServerEvent('repository_selected', session.userId);
    if (form.get('response') === 'json') {
      return NextResponse.json({ scope: `${session.userId}:${repo.id}`, repository: { id: repo.id, name: repo.name } },
        { headers: { 'Cache-Control': 'private, no-store' } });
    }
    session.selected = repo;
    return NextResponse.redirect(`${origin}/?tab=${form.get('return_to') === 'home' ? 'home' : 'connectors'}`, 303);
  } catch { return new NextResponse('Unable to verify repository access. Try again.', { status: 502 }); }
}
