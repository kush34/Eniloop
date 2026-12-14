import type { ChatMessage } from '@superlinked/sie-sdk';

export type TranscriptEntry = { kind: 'notice'; text: string } | { kind: 'message'; role: 'user' | 'assistant'; text: string; model?: string };

export function transcriptFromHistory(history: ChatMessage[]): TranscriptEntry[] {
  return history.flatMap(item => (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && item.content
    ? [{ kind: 'message' as const, role: item.role, text: item.content }] : []);
}

/** Keep live output with its session, including while another session is selected. */
export class SessionTranscript<T extends { entries: TranscriptEntry[] }> {
  constructor(private current: T, private reset: () => void, private render: (entry: TranscriptEntry) => void) {}
  switchTo(session: T) {
    this.current = session;
    this.reset();
    for (const entry of session.entries) this.render(entry);
  }
  append(session: T, entry: TranscriptEntry) {
    session.entries.push(entry);
    if (session === this.current) this.render(entry);
  }
  clear(session: T) {
    session.entries.length = 0;
    if (session === this.current) this.reset();
  }
}
