export type RunLogEvent = {
  created_at: string;
  kind: string;
  attempt: number;
  message: string;
};

export function visibleRunEvents<T extends RunLogEvent>(events: readonly T[], developerMode: boolean): T[] {
  return events.filter(event => developerMode || event.kind !== 'agent_trace');
}

export function formatRunLogs(events: readonly RunLogEvent[]) {
  return events.map(event =>
    `${new Date(event.created_at).toISOString()} [${event.kind}] Attempt ${event.attempt}\n${event.message}`,
  ).join('\n\n');
}
