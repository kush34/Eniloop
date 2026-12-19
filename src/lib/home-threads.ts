import type { HomeDetail, HomeList } from './home-data';
import type { Repository } from './github';
import { getThreadRun, getThreadRuns, runRepository } from './runs';
import { getChat, getChats, threadMessages } from './thread-chat';
import { rowRepository, threadAge, threadState, type ThreadSummary } from './threads';

const validId = /^[1-9]\d{0,17}$/;

export async function threadList(userId: string, repositories?: Repository | Repository[]): Promise<HomeList> {
  const available = [repositories ?? []].flat();
  const [runs, chats] = await Promise.all([available.length ? getThreadRuns(userId, available) : [], getChats(userId, available).catch(error => {
    // A database that predates chat still has run threads.
    if (error?.code === '42P01') return [];
    throw error;
  })]);
  const now = Date.now();
  const project = (name: string | null, id: string | null) => {
    const found = rowRepository(available, name, id);
    return { project: found && { id: found.id, name: found.name }, scope: `${userId}:${found?.id ?? 'personal'}` };
  };
  const items: { at: number; summary: ThreadSummary }[] = [
    ...runs.map(run => ({ at: run.created_at.getTime(), summary: {
      ...threadState({ status: run.status, events: run.has_pull_request ? [{ kind: 'pull_request' }] : [] }),
      ...project(run.repository, run.repository_id),
      runStatus: run.status,
      pullRequestNumber: run.pull_request_number,
      id: run.id, issue: run.issue_number, title: run.title || 'Task', parentRunId: run.parent_run_id ?? undefined, age: threadAge(run.created_at, now), version: `${run.status}:${run.updated_at.toISOString()}:${run.last_reply_id ?? ''}`,
      indicator: run.status === 'awaiting_approval' ? 'input' as const : run.status === 'completed' ? 'completed' as const : ['queued', 'inspecting'].includes(run.status) ? 'working' as const : undefined,
    } })),
    ...chats.map(chat => ({ at: chat.created_at.getTime(), summary: {
      ...project(chat.repository_id === null ? null : chat.repository, chat.repository_id),
      id: `chat-${chat.id}`, chat: true, model: chat.model, issue: null, title: chat.title, label: chat.model.split('/').pop()!,
      tone: 'muted' as const, group: chat.last_reply_id ? 'attention' as const : 'working' as const, age: threadAge(chat.created_at, now),
      version: chat.last_reply_id ?? 'pending', indicator: chat.last_reply_id ? 'completed' as const : 'working' as const,
    } })),
  ];
  return {
    threads: items.sort((a, b) => b.at - a.at).map(item => ({ ...item.summary, updatedAt: item.at })),
    runs: runs.map(run => ({ id: run.id, status: run.status, title: run.title || 'Task' })),
    attention: runs.filter(run => run.own && ['failed', 'awaiting_approval'].includes(run.status)).map(run => `${project(run.repository, run.repository_id).scope}:${run.id}`),
  };
}

export async function threadDetail(userId: string, repositories: Repository | Repository[] | undefined, id: string, chat: boolean): Promise<HomeDetail | null> {
  const available = [repositories ?? []].flat();
  if (!validId.test(id)) return null;
  if (chat) {
    const record = await getChat(id, userId, available);
    if (!record) return null;
    const { title, prompt, model } = record;
    return { kind: 'chat', chat: { id, title, prompt, model }, messages: await threadMessages({ chat: id }) };
  }
  const repository = (await runRepository(id, available))?.repository;
  if (!repository) return null;
  const run = await getThreadRun(userId, repository, id);
  if (!run) return null;
  const { title, issue_number, issue_body, prompt, status, workflow, model, agent_control, events, retry_finished_at } = run;
  return { kind: 'run', repository: { id: repository.id, name: repository.name }, run: { id, title, issue_number, issue_body, prompt, status, workflow, model, agent_control, events, retry_finished_at }, messages: await threadMessages({ run: id }).catch(error => {
    if (error?.code === '42P01') return [];
    throw error;
  }) };
}

