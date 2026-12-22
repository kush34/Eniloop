// What the browser holds of a run's events: the last id and how many there are.
export type EventsCursor = { after: string; have: number };

export function eventsCursor(events: readonly { id: string }[] | undefined): EventsCursor | undefined {
  const last = events?.at(-1);
  return last && { after: last.id, have: events!.length };
}

// Ids are bigints sent as strings, so they are ordered as numbers.
export function appendEvents<T extends { id: string }>(held: T[], added: T[]): T[] {
  if (!added.length) return held;
  const byId = new Map([...held, ...added].map(event => [event.id, event]));
  return [...byId.values()].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
}
