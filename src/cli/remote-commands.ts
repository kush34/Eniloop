export type RemoteCommand = { type: 'new' | 'delegate' | 'input' | 'message' | 'cancel' | 'mode' | 'model' | 'update'; session?: string; text?: string; mode?: string; expected?: string; model?: string; project?: string; ceiling?: 'auto' | 'supervised'; messageId?: string; parentRunId?: string };
export function canApplyRemoteCommand(command: RemoteCommand, session: { busy: boolean; idleId?: string; pending?: unknown; questionId?: string; runId?: string }): boolean {
  if (command.type === 'cancel') return !!session.runId && command.expected === session.runId;
  if (command.type === 'input') return !!command.text && !command.text.trim().startsWith('/') && ((!!session.pending && !!session.questionId && command.expected === session.questionId) || (!session.busy && !session.pending && !!session.idleId && command.expected === session.idleId));
  if (command.type === 'message') return !!command.text?.trim() && !command.text.trim().startsWith('/');
  return command.type === 'mode' || (command.type === 'model' && !!command.model);
}
