import { threadAge, type ThreadSummary } from './threads.ts';

type Machine = { id: string; name: string; device_id?: string | null; online: boolean; seen_at?: string; snapshot: { sessions?: { parentId?: string; id: string; title: string; activity: string; busy: boolean; updatedAt?: number; questionId?: string; question?: string }[] } };

export function remoteThreadId(machineId: string, sessionId: string) { return `remote:${machineId}:${sessionId}`; }

// A restarted CLI registers under a new connection id, so an open thread follows its computer to wherever the session is now.
export function currentConnection<T extends Machine>(machines: T[], machineId: string, sessionId: string): T | undefined {
  const linked = machines.find(machine => machine.id === machineId);
  if (!linked?.device_id || linked.online) return linked;
  return machines.find(machine => machine.online && machine.device_id === linked.device_id && machine.snapshot.sessions?.some(session => session.id === sessionId)) ?? linked;
}

export function remoteThreads(machines: Machine[], now = Date.now()): ThreadSummary[] {
  return machines.filter(machine => machine.online).flatMap(machine => (machine.snapshot.sessions ?? []).map(session => {
    const seenAt = machine.seen_at ? Date.parse(machine.seen_at) : now;
    const at = typeof session.updatedAt === 'number' && Number.isFinite(session.updatedAt) ? session.updatedAt : Number.isFinite(seenAt) ? seenAt : now;
    const awaiting = !!session.question;
    return {
      id: remoteThreadId(machine.id, session.id), issue: null, title: session.title, age: threadAge(new Date(at), now), updatedAt: at,
      remote: { machineId: machine.id, sessionId: session.id, machineName: machine.name, deviceId: machine.device_id, parentId: session.parentId },
      label: awaiting ? 'Input needed' : session.busy ? 'Running' : session.activity,
      tone: 'muted' as const, group: awaiting || !session.busy ? 'attention' as const : 'working' as const,
      indicator: awaiting ? 'input' as const : session.busy ? 'working' as const : undefined,
      version: `${session.updatedAt ?? ''}:${session.busy}:${session.questionId ?? ''}:${session.activity}`,
    };
  }));
}

export function mergeThreads(web: ThreadSummary[], remote: ThreadSummary[]) {
  return [...web, ...remote].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
