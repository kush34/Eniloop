import type { Mode } from './modes.ts';
import type { TranscriptEntry } from './session-transcript.ts';

type Session = { parentId?: string; liveText?: string; modelId?: string; id: string; title: string; mode: Mode; activity: string; busy: boolean; updatedAt: number; idleId: string; question?: string; questionId?: string; runId?: string; confirm?: unknown; entries: TranscriptEntry[] };

export function remoteSnapshot(sessions: Session[]) {
  const snapshot = { sessions: sessions.slice(0, 30).map(session => ({ id: session.id, parentId: session.parentId, modelId: session.modelId, title: session.title.slice(0, 200), mode: session.mode, activity: session.activity.slice(0, 200), liveText: session.liveText?.slice(-32000), updatedAt: session.updatedAt, busy: session.busy, idleId: session.idleId, question: session.question && session.question.length > 4000 ? 'This question is too long to answer remotely. Respond in the local CLI.' : session.question, questionId: session.question && session.question.length > 4000 ? undefined : session.questionId, runId: session.runId, confirm: !!session.confirm, entries: session.entries.filter(entry => entry.kind !== 'notice' || !entry.localOnly).slice(-20).map(entry => ({ ...entry, text: entry.text.slice(-32000) })) })) };
  let size = Buffer.byteLength(JSON.stringify(snapshot));
  while (size > 750000) {
    const longest = snapshot.sessions.reduce((largest, item) => item.entries.length > largest.entries.length ? item : largest);
    if (longest.entries.length > 1) { const removed = longest.entries.shift()!; size -= Buffer.byteLength(JSON.stringify(removed)) + 1; continue; }
    const largestLive = snapshot.sessions.reduce((largest, item) => (item.liveText?.length ?? 0) > (largest.liveText?.length ?? 0) ? item : largest);
    const entries = snapshot.sessions.flatMap(item => item.entries);
    const largest = entries.reduce((result, entry) => entry.text.length > (result?.text.length ?? 0) ? entry : result, entries[0]);
    if ((largestLive.liveText?.length ?? 0) >= (largest?.text.length ?? 0) && (largestLive.liveText?.length ?? 0) > 1) {
      const previous = Buffer.byteLength(JSON.stringify(largestLive.liveText));
      largestLive.liveText = largestLive.liveText!.slice(-Math.floor(largestLive.liveText!.length / 2));
      size -= previous - Buffer.byteLength(JSON.stringify(largestLive.liveText));
      continue;
    }
    if (!largest || largest.text.length < 2) break;
    const previous = Buffer.byteLength(JSON.stringify(largest));
    largest.text = largest.text.slice(-Math.floor(largest.text.length / 2));
    size -= previous - Buffer.byteLength(JSON.stringify(largest));
  }
  return snapshot;
}
