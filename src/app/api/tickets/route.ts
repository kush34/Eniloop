import { NextResponse, type NextRequest } from 'next/server';
import { getConnection } from '../../../lib/connections';
import { config, createIssue, equal, getSession, github, repositoryLabels, verifyRepository } from '../../../lib/github';

export async function POST(request: NextRequest) {
  try {
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || request.headers.get('origin') !== config().origin ||
        !equal(request.headers.get('x-csrf-token'), session.csrf)) return new NextResponse('Forbidden', { status: 403 });

    const raw = await request.text();
    if (raw.length > 500000) return new NextResponse('Ticket is too large.', { status: 413 });
    let payload;
    try { payload = JSON.parse(raw); } catch { return new NextResponse('Invalid ticket.', { status: 400 }); }
    const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
    const { body, labels } = payload ?? {};
    if (!title || title.length > 256 || typeof body !== 'string' || body.length > 65536) {
      return new NextResponse('Enter a title up to 256 characters and a description up to 65,536 characters.', { status: 400 });
    }
    if (!Array.isArray(labels) || labels.length > 100 || labels.some(label => typeof label !== 'string')) {
      return new NextResponse('Choose up to 100 repository labels.', { status: 400 });
    }

    const saved = await getConnection(session.userId);
    if (!saved || saved.id !== payload.repository || saved.installation !== payload.installation) {
      return new NextResponse('The connected repository changed. Reload Tickets and try again.', { status: 409 });
    }
    const repo = await verifyRepository(saved, session.token);
    if (!repo) return new NextResponse('Reconnect the repository before creating a ticket.', { status: 403 });

    const selectedLabels = [...new Set<string>(labels)];
    if (selectedLabels.length) {
      const [available, details] = await Promise.all([
        repositoryLabels(repo, session.token),
        github(`/repos/${repo.name}`, session.token),
      ]);
      if (details.id !== repo.id || details.permissions?.push !== true) {
        return new NextResponse('GitHub requires push access to set labels on a new issue.', { status: 403 });
      }
      if (selectedLabels.some(label => !available.includes(label))) {
        return new NextResponse('A selected label changed on GitHub. Remove it or reload Tickets for the latest labels.', { status: 400 });
      }
    }

    try {
      const ticket = await createIssue(repo, session.token, { title, body, labels: selectedLabels });
      return NextResponse.json(ticket, { status: 201 });
    } catch {
      return new NextResponse('GitHub did not confirm the ticket. Check the repository’s issues before retrying and verify the app has Issues write access.', { status: 502 });
    }
  } catch {
    return new NextResponse('Unable to verify the GitHub connection. Try again.', { status: 502 });
  }
}
