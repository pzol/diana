export type FetchLike = typeof fetch;

export type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export type InflightEntry<T> = {
  promise: Promise<T>;
  fetchImpl: FetchLike;
  timeoutMs: number;
};

export function getCached<T>(map: Map<string, CacheEntry<T>>, key: string, now: number): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expiresAt <= now) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

export function setCached<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
  maxEntries: number,
  now: number,
): void {
  if (map.size >= maxEntries && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: now + ttlMs });
}

/** Joins an identical upstream request that is already running, or starts and registers a new one. */
export function coalesce<T>(
  map: Map<string, InflightEntry<T>>,
  key: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
  run: () => Promise<T>,
): Promise<T> {
  const existing = map.get(key);
  if (existing && existing.fetchImpl === fetchImpl && existing.timeoutMs === timeoutMs) {
    return existing.promise;
  }

  const promise = run().finally(() => {
    // A cache clear or a caller with other options may have replaced this entry.
    if (map.get(key)?.promise === promise) map.delete(key);
  });
  map.set(key, { promise, fetchImpl, timeoutMs });
  return promise;
}
