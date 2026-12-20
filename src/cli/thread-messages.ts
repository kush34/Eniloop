import { threadTextLimit } from '../worker/limits.ts';

/** Messages wait for a session to finish; they never answer an interactive prompt. */
export class ThreadMessages {
  private queues = new Map<string, string[]>();

  constructor(initial: Record<string, string[]> = {}) {
    for (const [sessionId, messages] of Object.entries(initial)) {
      if (!Array.isArray(messages) || messages.length > 10 || messages.some(text => typeof text !== 'string' || !text.trim() || text.startsWith('/'))) throw new Error('Invalid saved thread message queue.');
      if (messages.length) this.queues.set(sessionId, [...messages]);
    }
  }

  pending(sessionId: string) { return [...(this.queues.get(sessionId) ?? [])]; }

  enqueue(sessionId: string, message: string) {
    const text = message.trim();
    const maxChars = threadTextLimit();
    if (!text || text.length > maxChars || text.startsWith('/')) throw new Error(`Message must be nonempty, at most ${maxChars} characters, and not a command.`);
    const queue = this.queues.get(sessionId) ?? [];
    if (queue.length >= 10) throw new Error('Thread message queue is full.');
    queue.push(text);
    this.queues.set(sessionId, queue);
  }

  take(sessionId: string) {
    const queue = this.queues.get(sessionId);
    const message = queue?.shift();
    if (!queue?.length) this.queues.delete(sessionId);
    return message;
  }
}
