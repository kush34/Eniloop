export type ApprovalChoice = 'yes' | 'no';

export function approvalChoiceForKey(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): ApprovalChoice | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return undefined;
  if (event.key === 'ArrowUp') return 'yes';
  if (event.key === 'ArrowDown') return 'no';
  return undefined;
}

export function remoteApprovalCommand(session: { id: string; questionId?: string; confirm?: boolean }, choice: ApprovalChoice) {
  return session.confirm && session.questionId ? { type: 'input', session: session.id, text: choice, expected: session.questionId } : undefined;
}
