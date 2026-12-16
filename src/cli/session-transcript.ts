import type { ChatMessage } from '@superlinked/sie-sdk';
import type { MessageTiming } from './sessions.ts';

export type TranscriptEntry = { kind: 'notice'; text: string; remoteOnly?: boolean; localOnly?: boolean; tool?: string } | { kind: 'message'; role: 'user' | 'assistant'; text: string; model?: string; timestamp?: number; durationMs?: number };

export function transcriptFromHistory(history: ChatMessage[], autoCollapse = true, timings: Record<number, MessageTiming> = {}): TranscriptEntry[] {
  const commands = new Set<string>();
  return history.flatMap((item, index): TranscriptEntry[] => {
    if (!autoCollapse && item.role === 'assistant' && item.tool_calls?.length) {
      return item.tool_calls.flatMap(call => {
        if (call.function.name !== 'shell') return [];
        try {
          const args = JSON.parse(call.function.arguments) as { command?: unknown };
          if (typeof args.command !== 'string') return [];
          commands.add(call.id);
          return [{ kind: 'notice' as const, text: `$ ${args.command}` }];
        } catch { return []; }
      });
    }
    if (!autoCollapse && item.role === 'tool' && item.tool_call_id && commands.has(item.tool_call_id)) {
      try {
        const result = JSON.parse(String(item.content)) as { exitCode?: unknown };
        if (typeof result.exitCode === 'number') return [{ kind: 'notice', text: `Command finished with exit code ${result.exitCode}.` }];
      } catch { /* Denied and failed calls have no exit code. */ }
      return [];
    }
    if (item.role !== 'user' && item.role !== 'assistant') return [];
    const text = typeof item.content === 'string' ? item.content : Array.isArray(item.content)
      ? item.content.filter(part => part.type === 'text' || part.type === 'input_text').map((part, index) => 'text' in part ? (index ? part.text.split('\n')[0] : part.text) : '').join('\n') : '';
    return text ? [{ kind: 'message' as const, role: item.role, text, ...timings[index] }] : [];
  });
}

/** Display times in the viewer's local timezone; older messages may have no timing. */
export function messageTimingLabel(timestamp?: number, durationMs?: number) {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return '';
  const time = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return time;
  const seconds = Math.floor(durationMs / 1000);
  const duration = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
  return `${time} · ${duration}`;
}

/** Keep live output with its session, including while another session is selected. */
export class SessionTranscript<T extends { entries: TranscriptEntry[] }> {
  constructor(private current: T, private reset: () => void, private render: (entry: TranscriptEntry) => void) {}
  switchTo(session: T) {
    this.current = session;
    this.reset();
    for (const entry of session.entries) if (!(entry.kind === 'notice' && entry.remoteOnly)) this.render(entry);
  }
  append(session: T, entry: TranscriptEntry) {
    session.entries.push(entry);
    if (session === this.current && !(entry.kind === 'notice' && entry.remoteOnly)) this.render(entry);
  }
  /** Remove completed tool activity without affecting other messages or sessions. */
  discard(session: T, entries: ReadonlySet<TranscriptEntry>) {
    if (!entries.size) return;
    session.entries = session.entries.filter(entry => !entries.has(entry));
    if (session === this.current) this.switchTo(session);
  }
  clear(session: T) {
    session.entries.length = 0;
    if (session === this.current) this.reset();
  }
}
