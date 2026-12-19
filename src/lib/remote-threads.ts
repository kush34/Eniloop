import { threadAge, threadState, type ThreadSummary } from './threads.ts';

type SessionState = { busy: boolean; activity: string; question?: string; confirm?: boolean };
type Machine = { id: string; name: string; device_id?: string | null; online: boolean; seen_at?: string; snapshot: { sessions?: (SessionState & { parentId?: string; id: string; title: string; updatedAt?: number; questionId?: string })[] } };

export function remoteThreadId(machineId: string, sessionId: string) { return `remote:${machineId}:${sessionId}`; }

// A restarted CLI registers under a new connection id, so an open thread follows its computer to wherever the session is now.
export function currentConnection<T extends Machine>(machines: T[], machineId: string, sessionId: string): T | undefined {
  const linked = machines.find(machine => machine.id === machineId);
  if (!linked?.device_id || linked.online) return linked;
  return machines.find(machine => machine.online && machine.device_id === linked.device_id && machine.snapshot.sessions?.some(session => session.id === sessionId)) ?? linked;
}

export function remoteSessionState(session: SessionState) {
  if (session.question && !session.confirm) return { label: 'Input needed', tone: 'muted', group: 'attention', indicator: 'input' } as const;
  const status = session.question ? 'awaiting_approval' : session.busy ? 'inspecting'
    : session.activity === 'Done' ? 'completed' : session.activity === 'Error' ? 'failed' : session.activity === 'Cancelled' ? 'stopped' : undefined;
  if (!status) return { label: session.activity, tone: 'muted', group: 'attention' } as const;
  const indicator = status === 'awaiting_approval' ? 'input' : status === 'inspecting' ? 'working' : status === 'completed' ? 'completed' : undefined;
  return { ...threadState({ status, events: [] }), runStatus: status, indicator } as const;
}

export function remoteThreads(machines: Machine[], now = Date.now()): ThreadSummary[] {
  return machines.filter(machine => machine.online).flatMap(machine => (machine.snapshot.sessions ?? []).map(session => {
    const seenAt = machine.seen_at ? Date.parse(machine.seen_at) : now;
    const at = typeof session.updatedAt === 'number' && Number.isFinite(session.updatedAt) ? session.updatedAt : Number.isFinite(seenAt) ? seenAt : now;
    return {
      ...remoteSessionState(session),
      id: remoteThreadId(machine.id, session.id), issue: null, title: session.title, age: threadAge(new Date(at), now), updatedAt: at,
      remote: { machineId: machine.id, sessionId: session.id, machineName: machine.name, deviceId: machine.device_id, parentId: session.parentId },
      version: `${session.updatedAt ?? ''}:${session.busy}:${session.questionId ?? ''}:${session.activity}`,
    };
  }));
}

export function mergeThreads(web: ThreadSummary[], remote: ThreadSummary[]) {
  return [...web, ...remote].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
