type Received<S> = { id: string; snapshot?: S; snapshotVersion?: string };

/** Keeps machine snapshots between requests, so the server only has to send the ones that changed. */
export function snapshotCache<S extends object>() {
  let held = new Map<string, { version: string; snapshot: S }>();
  return {
    versions: (): Record<string, string> => Object.fromEntries(Array.from(held, ([id, item]) => [id, item.version])),
    restore<M extends Received<S>>(machines: M[]) {
      const next: typeof held = new Map();
      const restored = machines.map(({ snapshotVersion, ...machine }) => {
        const snapshot = machine.snapshot ?? held.get(machine.id)?.snapshot;
        if (snapshotVersion && snapshot) next.set(machine.id, { version: snapshotVersion, snapshot });
        return { ...machine, snapshot: snapshot ?? {} as S };
      });
      held = next;
      return restored;
    },
  };
}
