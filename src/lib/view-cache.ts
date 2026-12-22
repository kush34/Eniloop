export const pollInterval = 10_000;

export type CacheRead = { revision: number; readAt: number };
export type Cached<T> = CacheRead & { data: T };

export function isFresh(entry: CacheRead | undefined, revision: number, lifetime = pollInterval) {
  return entry?.revision === revision && Date.now() - entry.readAt < lifetime;
}

export function isOlderRead(read: CacheRead, cached: CacheRead | undefined) {
  return !!cached && read.readAt < cached.readAt;
}
