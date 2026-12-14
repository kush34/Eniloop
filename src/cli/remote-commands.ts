export type RemoteCommand = { type: 'new' | 'input' | 'cancel' | 'mode' | 'update'; session?: string; text?: string; mode?: string; expected?: string };
export function canApplyRemoteCommand(command: RemoteCommand, session: { busy: boolean; idleId?: string; pending?: unknown; questionId?: string; runId?: string }): boolean {
  if (command.type === 'cancel') return !!session.runId && command.expected === session.runId;
  if (command.type === 'input') return !!command.text && !command.text.trim().startsWith('/') && ((!!session.pending && !!session.questionId && command.expected === session.questionId) || (!session.busy && !session.pending && !!session.idleId && command.expected === session.idleId));
  return command.type === 'mode';
}
