// A "thread" on Home is a run, or a chat with a model that has no run. These helpers decide how one is shown there.
export type ThreadTone = 'muted' | 'success' | 'danger';
export type ThreadGroup = 'attention' | 'working' | 'settled' | 'snoozed';
export type ThreadState = { label: string; tone: ThreadTone; group: ThreadGroup };
export type ThreadSummary = ThreadState & { id: string; issue: number | null; title: string; age: string; chat?: boolean; model?: string; pullRequestNumber?: string; runStatus?: string; parentRunId?: string; version?: string; indicator?: 'completed' | 'input' | 'working'; updatedAt?: number; project?: { id: number; name: string }; scope?: string; remote?: { machineId: string; sessionId: string; machineName: string; deviceId?: string | null; parentId?: string } };

type ProjectRef = { id: number; name: string };
export const repositoryKeys = (repositories: ProjectRef[]) => repositories.map(repository => `${repository.name}:${repository.id}`);
/** The repository a stored run or chat belongs to. Old rows recorded only the name. */
export const rowRepository = <T extends ProjectRef>(repositories: T[], name: string | null, id: string | number | null) =>
  repositories.find(repository => repository.name === name && (id === null || String(repository.id) === String(id)));

export const threadHref = (thread: Pick<ThreadSummary, 'id' | 'chat' | 'remote'>) => thread.remote ? `/?tab=home&machine=${encodeURIComponent(thread.remote.machineId)}&session=${encodeURIComponent(thread.remote.sessionId)}` : thread.chat ? `/?tab=home&chat=${thread.id.replace(/^chat-/, '')}` : `/?tab=home&run=${thread.id}`;

export function threadParentId(thread: ThreadSummary): string | undefined {
  if (!thread.remote) return thread.parentRunId;
  const parent = thread.remote.parentId;
  if (!parent) return undefined;
  return parent.startsWith('web:') ? parent.slice(4) : `remote:${thread.remote.machineId}:${parent}`;
}

export function threadDescendants(threads: ThreadSummary[], parentId: string): ThreadSummary[] {
  const seen = new Set([parentId]);
  const descendants: ThreadSummary[] = [];
  const pending = [parentId];
  while (pending.length) {
    const parent = pending.shift();
    for (const thread of threads) {
      if (!seen.has(thread.id) && threadParentId(thread) === parent) {
        seen.add(thread.id);
        descendants.push(thread);
        pending.push(thread.id);
      }
    }
  }
  return descendants;
}

/** Top-level threads include children whose parent is outside the loaded snapshot. */
export function threadRoots(threads: ThreadSummary[]): ThreadSummary[] {
  const ids = new Set(threads.map(thread => thread.id));
  return threads.filter(thread => {
    const parent = threadParentId(thread);
    return !parent || parent === thread.id || !ids.has(parent);
  });
}

/** Surface active descendants while respecting snoozed subtrees. */
export function threadTreeGroup(threads: ThreadSummary[], root: ThreadSummary): ThreadGroup {
  if (root.group === 'snoozed') return 'snoozed';
  const seen = new Set([root.id]);
  const pending = [root.id];
  let working = root.group === 'working';
  if (root.group === 'attention') return 'attention';
  while (pending.length) {
    const parent = pending.shift();
    for (const child of threads) {
      if (seen.has(child.id) || threadParentId(child) !== parent) continue;
      seen.add(child.id);
      if (child.group === 'snoozed') continue;
      if (child.group === 'attention') return 'attention';
      if (child.group === 'working') working = true;
      pending.push(child.id);
    }
  }
  return working ? 'working' : root.group;
}

export const isPullRequestUrl = (value: string) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(value);

export function threadState(run: { status: string; events: { kind: string }[] }): ThreadState {
  if (run.status === 'awaiting_approval') return { label: 'Awaiting approval', tone: 'muted', group: 'attention' };
  if (run.status === 'failed') return { label: 'Failed', tone: 'danger', group: 'attention' };
  if (run.status === 'queued') return { label: 'Queued', tone: 'muted', group: 'working' };
  if (run.status === 'inspecting') return { label: 'Running', tone: 'muted', group: 'working' };
  // Completed runs stay visible until the user settles them.
  if (run.status === 'completed') return { label: run.events.some(event => event.kind === 'pull_request') ? 'PR opened' : 'Completed', tone: 'success', group: 'attention' };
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
  return `${thread.title} ${thread.issue === null ? '' : `#${thread.issue}`} ${thread.chat ? 'chat' : `run #${thread.id}`} ${thread.label} ${thread.remote?.machineName ?? 'E2B'} ${thread.remote?.parentId ?? thread.parentRunId ?? ''}`.toLowerCase().includes(query.trim().toLowerCase());
}

/** Search shows matching threads directly, even when they are nested. */
export function sidebarThreads(threads: ThreadSummary[], query: string): ThreadSummary[] {
  return query.trim() ? threads.filter(thread => matchesThread(thread, query)) : threadRoots(threads);
}

export type ThreadDisposition = { settled?: boolean; until?: number; version?: string };
/** Remote sessions belong to a machine, independent of the selected web repository. */
export function threadPreferenceKey(scope: string, id: string, deviceId?: string | null) {
  if (id.startsWith('remote:')) return deviceId ? `remote-device:${deviceId}:${id.split(':').slice(2).join(':')}` : id;
  return `${scope}:${id}`;
}
export function threadVersionMatches(saved: string | undefined, current: string | undefined) {
  if (!saved || saved === current) return true;
  // Older CLI versions included the transient activity label, which changes on reconnect.
  const cliVersion = /^(\d+:(?:true|false):[^:]*):/;
  const oldCli = saved.match(cliVersion), newCli = current?.match(cliVersion);
  return !!oldCli && !!newCli && oldCli[1] === newCli[1];
}
export function threadGroup(thread: Pick<ThreadSummary, 'group' | 'version'>, disposition: ThreadDisposition | undefined, now: number): ThreadGroup {
  if (disposition?.until && disposition.until > now) return 'snoozed';
  if (thread.group === 'working') return 'working';
  const current = threadVersionMatches(disposition?.version, thread.version);
  if (current && disposition?.settled === true) return 'settled';
  if (current && (disposition?.settled === false || (disposition?.until && disposition.until <= now))) return 'attention';
  return thread.group;
}
