import { threadAge, type ThreadSummary } from './threads.ts';

type Machine = { id: string; name: string; device_id?: string | null; online: boolean; seen_at?: string; snapshot: { sessions?: { parentId?: string; id: string; title: string; activity: string; busy: boolean; updatedAt?: number; questionId?: string; question?: string }[] } };

export function remoteThreadId(machineId: string, sessionId: string) { return `remote:${machineId}:${sessionId}`; }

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
