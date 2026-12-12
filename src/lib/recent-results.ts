const lifetime = 30_000;
const capacity = 24;

/** Reuse recent successful reads and share a pending read for the same key. */
export function recentResults<T>(maxAge = lifetime) {
  const entries = new Map<string, { result: Promise<T>; expires: number }>();

  function read(key: string, load: () => Promise<T>): Promise<T> {
    const existing = entries.get(key);
    if (existing && existing.expires > Date.now()) return existing.result;

    entries.delete(key);
    if (entries.size >= capacity) entries.delete(entries.keys().next().value!);

    const entry = { result: Promise.resolve().then(load), expires: Infinity };
    entries.set(key, entry);
    void entry.result.then(
      () => { entry.expires = Date.now() + maxAge; },
      () => { if (entries.get(key) === entry) entries.delete(key); },
    );
    return entry.result;
  }

  return Object.assign(read, { invalidate: (key: string) => entries.delete(key) });
}
