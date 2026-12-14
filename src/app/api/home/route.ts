import { NextResponse, type NextRequest } from 'next/server';
import { ensureConnection } from '../../../lib/connections';
import { config, getSession, issueSummary, openIssues, repositories, repositoryFiles } from '../../../lib/github';
import type { HomeComposer, HomeDetail, HomeList, HomeResponse } from '../../../lib/home-data';
import { composerModels } from '../../../lib/models';
import { getThreadRun, getThreadRuns } from '../../../lib/runs';
import { getChat, getChats, threadMessages } from '../../../lib/thread-chat';
import { threadAge, threadState, type ThreadSummary } from '../../../lib/threads';
import type { Repository } from '../../../lib/github';

const validId = /^[1-9]\d{0,17}$/;
const headers = { 'Cache-Control': 'private, no-store' };

async function threadList(userId: string, repository: Repository): Promise<HomeList> {
  const [runs, chats] = await Promise.all([getThreadRuns(userId, repository), getChats(userId, repository).catch(error => {
    // A database that predates chat still has run threads.
    if (error?.code === '42P01') return [];
    throw error;
  })]);
  const now = Date.now();
  const items: { at: number; summary: ThreadSummary }[] = [
    ...runs.map(run => ({ at: run.created_at.getTime(), summary: {
      ...threadState({ status: run.status, events: run.has_pull_request ? [{ kind: 'pull_request' }] : [] }),
      id: run.id, issue: run.issue_number, title: run.title || 'Task', age: threadAge(run.created_at, now), version: `${run.status}:${run.updated_at.toISOString()}:${run.last_reply_id ?? ''}`,
      indicator: run.status === 'awaiting_approval' ? 'input' as const : run.status === 'completed' ? 'completed' as const : ['queued', 'inspecting'].includes(run.status) ? 'working' as const : undefined,
    } })),
    ...chats.map(chat => ({ at: chat.created_at.getTime(), summary: {
      id: `chat-${chat.id}`, chat: true, model: chat.model, issue: null, title: chat.title, label: chat.model.split('/').pop()!,
      tone: 'muted' as const, group: chat.last_reply_id ? 'attention' as const : 'working' as const, age: threadAge(chat.created_at, now),
      version: chat.last_reply_id ?? 'pending', indicator: chat.last_reply_id ? 'completed' as const : 'working' as const,
    } })),
  ];
  return {
    threads: items.sort((a, b) => b.at - a.at).map(item => ({ ...item.summary, updatedAt: item.at })),
    runs: runs.map(run => ({ id: run.id, status: run.status, title: run.title || 'Task' })),
    attention: runs.filter(run => run.own && ['failed', 'awaiting_approval'].includes(run.status)).map(run => run.id),
  };
}

async function threadDetail(userId: string, repository: Repository, id: string, chat: boolean): Promise<HomeDetail | null> {
  if (!validId.test(id)) return null;
  if (chat) {
    const record = await getChat(id, userId, repository);
    if (!record) return null;
    const { title, prompt, model } = record;
    return { kind: 'chat', chat: { id, title, prompt, model }, messages: await threadMessages({ chat: id }) };
  }
  const run = await getThreadRun(userId, repository, id);
  if (!run) return null;
  const { title, issue_number, issue_body, prompt, status, workflow, model, agent_control, events, retry_finished_at } = run;
  return { kind: 'run', run: { id, title, issue_number, issue_body, prompt, status, workflow, model, agent_control, events, retry_finished_at }, messages: await threadMessages({ run: id }).catch(error => {
    if (error?.code === '42P01') return [];
    throw error;
  }) };
}

async function composer(repository: Repository, token: string): Promise<HomeComposer> {
  const [issues, models, files] = await Promise.allSettled([openIssues(repository, token), composerModels(), repositoryFiles(repository, token)]);
  return {
    issues: issues.status === 'fulfilled' ? issues.value.map(issue => issueSummary(issue, 0)) : [],
    issueError: issues.status === 'rejected', models: models.status === 'fulfilled' ? models.value : [],
    files: files.status === 'fulfilled' ? files.value : [],
  };
}

export async function GET(request: NextRequest) {
  try {
    config();
    const session = await getSession(request.cookies.get('eniloo')?.value);
    if (!session?.token || !session.userId || !session.csrf) return NextResponse.json<HomeResponse>({ status: 'signed-out' }, { headers });
    const available = await repositories(session.token);
    const repository = await ensureConnection(session, available);
    if (!repository) return NextResponse.json<HomeResponse>({ status: 'disconnected' }, { headers });

    const params = request.nextUrl.searchParams;
    const chat = params.get('chat');
    const id = chat ?? params.get('run');
    const scope = `${session.userId}:${repository.id}`;
    const scopeChanged = params.get('scope') !== scope;
    const [list, detail, options] = await Promise.all([
      scopeChanged || params.has('list') ? threadList(session.userId, repository) : undefined,
      id ? threadDetail(session.userId, repository, id, chat !== null) : undefined,
      params.has('composer') ? composer(repository, session.token) : undefined,
    ]);
    return NextResponse.json<HomeResponse>({ status: 'ready', workspace: {
      scope, repository: { id: repository.id, name: repository.name },
      repositories: available.map(({ id, name }) => ({ id, name })), csrf: session.csrf,
      defaultModel: process.env.SIE_CODE_MODEL?.trim() ?? '',
    }, list, detail, composer: options }, { headers });
  } catch {
    return NextResponse.json({ error: 'Unable to load the workspace. Try again.' }, { status: 502, headers });
  }
}
