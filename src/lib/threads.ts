// A "thread" on Home is a run, or a chat with a model that has no run. These helpers decide how one is shown there.
export type ThreadTone = 'muted' | 'success' | 'danger';
export type ThreadGroup = 'attention' | 'working' | 'settled' | 'snoozed';
export type ThreadState = { label: string; tone: ThreadTone; group: ThreadGroup };
export type ThreadSummary = ThreadState & { id: string; issue: number | null; title: string; age: string; chat?: boolean };

export const threadHref = (thread: Pick<ThreadSummary, 'id' | 'chat'>) => thread.chat ? `/?tab=home&chat=${thread.id.replace(/^chat-/, '')}` : `/?tab=home&run=${thread.id}`;

export const isPullRequestUrl = (value: string) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(value);

export function threadState(run: { status: string; events: { kind: string }[] }): ThreadState {
  if (run.status === 'awaiting_approval') return { label: 'Awaiting approval', tone: 'muted', group: 'attention' };
  if (run.status === 'failed') return { label: 'Failed', tone: 'danger', group: 'attention' };
  if (run.status === 'queued') return { label: 'Queued', tone: 'muted', group: 'working' };
  if (run.status === 'inspecting') return { label: 'Running', tone: 'muted', group: 'working' };
  // Pull request review and merge state is not tracked yet, so a finished run is settled.
  if (run.status === 'completed') return { label: run.events.some(event => event.kind === 'pull_request') ? 'PR opened' : 'Completed', tone: 'success', group: 'settled' };
  return { label: run.status === 'stopped' ? 'Stopped' : run.status, tone: 'muted', group: 'settled' };
}

export const runWorking = (status: string) => status === 'queued' || status === 'inspecting';

/** Seconds a live run has been going: ticks while it works, and stops at its last event while it waits for a person. */
export function liveSeconds(run: { status: string; created_at: Date | string; events: { created_at: Date | string }[] }, now: number) {
  const end = runWorking(run.status) ? now : new Date(run.events.at(-1)?.created_at ?? run.created_at).getTime();
  return Math.max(0, (end - new Date(run.created_at).getTime()) / 1000);
}

export function threadAge(created: Date, now: number) {
  const minutes = Math.floor((now - created.getTime()) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

export function matchesThread(thread: ThreadSummary, query: string) {
  return `${thread.title} ${thread.issue === null ? '' : `#${thread.issue}`} ${thread.chat ? 'chat' : `run #${thread.id}`} ${thread.label}`.toLowerCase().includes(query.trim().toLowerCase());
}
