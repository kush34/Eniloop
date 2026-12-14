/** Messages wait for a session to finish; they never answer an interactive prompt. */
export class ThreadMessages {
  private queues = new Map<string, string[]>();

  enqueue(sessionId: string, message: string) {
    const text = message.trim();
    if (!text || text.length > 16000 || text.startsWith('/')) throw new Error('Message must be nonempty, at most 16000 characters, and not a command.');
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
