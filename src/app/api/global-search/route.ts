import { NextResponse, type NextRequest } from 'next/server';
import { ensureConnection } from '../../../lib/connections';
import { allTickets, config, getSession, repositories } from '../../../lib/github';
import { getThreadRuns } from '../../../lib/runs';
import { getChats } from '../../../lib/thread-chat';
import { matchGlobalResults, type GlobalSearchResponse, type GlobalSearchResult } from '../../../lib/global-search-results';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (!query || query.length > 200) return NextResponse.json({ results: [], failed: [] }, { headers });
  try {
    config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return NextResponse.json<GlobalSearchResponse>({ results: [], failed: [], signedOut: true }, { headers });
    const repos = await repositories(session.token);
    const selected = await ensureConnection(session, repos);
    const failed: string[] = [];
    const entries = await Promise.all(repos.map(async repo => {
      const [runs, chats, tickets] = await Promise.allSettled([
        getThreadRuns(session.userId!, repo), getChats(session.userId!, repo), allTickets(repo, session.token!),
      ]);
      const base = { repositoryId: repo.id, repository: repo.name };
      const output: GlobalSearchResult[] = [];
      if (runs.status === 'fulfilled') for (const run of runs.value) {
        const title = run.title || 'Task';
        const searchText = `#${run.id} ${run.issue_number === null ? '' : `#${run.issue_number}`} ${run.workflow_name ?? ''} ${run.status} ${repo.name}`;
        output.push({ ...base, kind: 'thread', id: `run-${run.id}`, title, detail: `Thread · ${repo.name}`, searchText, href: `/?tab=home&run=${run.id}`, switchRepository: true });
        output.push({ ...base, kind: 'execution', id: run.id, title, detail: `Execution #${run.id} · ${repo.name}`, searchText, href: `/?tab=executions&run=${run.id}&repo=${repo.id}` });
      } else failed.push(`Threads and executions in ${repo.name}`);
      if (chats.status === 'fulfilled') for (const chat of chats.value) output.push({ ...base, kind: 'thread', id: `chat-${chat.id}`, title: chat.title, detail: `Chat · ${repo.name}`, searchText: `${chat.model} ${repo.name}`, href: `/?tab=home&chat=${chat.id}`, switchRepository: true });
      else failed.push(`Chats in ${repo.name}`);
      if (tickets.status === 'fulfilled') for (const ticket of tickets.value) output.push({ ...base, kind: 'ticket', id: String(ticket.number), title: ticket.title, detail: `Ticket #${ticket.number} · ${repo.name}`, searchText: `#${ticket.number} ${ticket.state ?? ''} ${repo.name}`, href: `/?tab=tickets&repo=${repo.id}&ticket=${ticket.number}` });
      else failed.push(`Tickets in ${repo.name}`);
      return output;
    }));
    return NextResponse.json<GlobalSearchResponse>({ results: matchGlobalResults(entries.flat(), query), failed, csrf: session.csrf, selectedRepositoryId: selected?.id }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to search your workspace.' }, { status: 502, headers });
  }
}
