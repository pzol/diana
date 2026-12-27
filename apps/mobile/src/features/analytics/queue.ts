import {
  APP_ANALYTICS_MAX_EVENT_AGE_MS,
  AppAnalyticsEventEnvelopeSchema,
  type AppAnalyticsEventEnvelope,
} from "@diana/contracts";

export const ANALYTICS_QUEUE_CHUNK_SIZE = 20;
export const ANALYTICS_QUEUE_MAX_EVENTS = 500;

export const ANALYTICS_QUEUE_INDEX_KEY = "diana.analytics.q.index";
const ANALYTICS_QUEUE_KEY_PREFIX = "diana.analytics.q.";
const chunkKey = (id: number) => `diana.analytics.q.c.${id}`;

export type AnalyticsKeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  getAllKeys?: () => Promise<readonly string[]>;
};

export type AnalyticsQueueOptions = {
  maxEvents?: number;
  maxEventAgeMs?: number;
  now?: () => number;
};

/**
 * Bounded, crash-safe chunked AsyncStorage queue for analytics events (Spec 0205).
 * - Persists in chunks of 20 events.
 * - Enforces max 500 events by dropping the oldest chunk of 20 at cap.
 * - Enforces 72h TTL on hydrate and peek.
 * - Removes events strictly by `event_id` on ACK.
 * - `wipe()` clears memory + all stored chunk keys + index immediately.
 */
export class AnalyticsQueue {
  private readonly maxEvents: number;
  private readonly maxEventAgeMs: number;
  private readonly now: () => number;

  private items: AppAnalyticsEventEnvelope[] = [];
  private chunkIds: number[] = [];
  private nextChunkId = 1;
  private generation = 0;
  private hydrated = false;
  private dirtyFrom = Infinity;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: AnalyticsKeyValueStorage,
    options?: AnalyticsQueueOptions,
  ) {
    this.maxEvents = options?.maxEvents ?? ANALYTICS_QUEUE_MAX_EVENTS;
    this.maxEventAgeMs = options?.maxEventAgeMs ?? APP_ANALYTICS_MAX_EVENT_AGE_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  get size(): number {
    return this.items.length;
  }

  enqueue(event: AppAnalyticsEventEnvelope): void {
    const nextIdx = this.items.length;
    this.items.push(event);
    let droppedOldest = false;

    while (this.items.length > this.maxEvents) {
      const dropCount = Math.min(ANALYTICS_QUEUE_CHUNK_SIZE, this.items.length);
      this.items.splice(0, dropCount);
      droppedOldest = true;
    }

    if (droppedOldest) {
      this.dirtyFrom = 0;
      if (this.hydrated) {
        this.scheduleFullPersist();
      }
      return;
    }

    this.dirtyFrom = Math.min(this.dirtyFrom, nextIdx);
    if (this.hydrated) {
      this.scheduleTailPersist();
    }
  }

  pruneExpired(nowMs: number = this.now()): number {
    const cutoff = nowMs - this.maxEventAgeMs;
    const before = this.items.length;
    this.items = this.items.filter((event) => event.timestamp >= cutoff);
    const removed = before - this.items.length;
    if (removed > 0 && this.hydrated) {
      this.scheduleFullPersist();
    }
    return removed;
  }

  peekBatch(max: number): AppAnalyticsEventEnvelope[] {
    this.pruneExpired();
    return this.items.slice(0, max);
  }

  removeAcked(ackedEventIds: readonly string[]): number {
    if (ackedEventIds.length === 0) return 0;
    const ackSet = new Set(ackedEventIds);
    const before = this.items.length;
    this.items = this.items.filter((item) => !ackSet.has(item.event_id));
    const removed = before - this.items.length;
    if (removed > 0 && this.hydrated) {
      this.scheduleFullPersist();
    }
    return removed;
  }

  private async readStoredIndexIds(): Promise<number[]> {
    const rawIndex = await this.storage.getItem(ANALYTICS_QUEUE_INDEX_KEY).catch(() => null);
    if (!rawIndex) return [];
    try {
      const ids = JSON.parse(rawIndex) as unknown;
      if (!Array.isArray(ids)) return [];
      return ids.filter((x): x is number => typeof x === "number" && Number.isInteger(x));
    } catch {
      return [];
    }
  }

  async hydrate(): Promise<void> {
    if (this.hydrated) return;
    const gen = this.generation;
    this.persistChain = this.persistChain.then(async () => {
      if (gen !== this.generation) return;
      try {
        const validIds = await this.readStoredIndexIds();
        if (gen !== this.generation) return;

        if (validIds.length === 0) {
          this.hydrated = true;
          this.pruneExpired();
          if (this.items.length > 0) {
            await this.persistFullNow(gen);
          }
          return;
        }

        const cutoff = this.now() - this.maxEventAgeMs;
        let needsRewrite = false;
        const loaded: AppAnalyticsEventEnvelope[] = [];

        for (const [chunkIdx, id] of validIds.entries()) {
          const raw = await this.storage.getItem(chunkKey(id)).catch(() => null);
          if (gen !== this.generation) return;
          if (!raw) {
            needsRewrite = true;
            continue;
          }
          let validInChunk = 0;
          try {
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                const validated = AppAnalyticsEventEnvelopeSchema.safeParse(item);
                if (validated.success && validated.data.timestamp >= cutoff) {
                  loaded.push(validated.data);
                  validInChunk += 1;
                } else {
                  needsRewrite = true;
                }
              }
            } else {
              needsRewrite = true;
            }
          } catch {
            needsRewrite = true;
          }
          const isLast = chunkIdx === validIds.length - 1;
          if (
            isLast
              ? validInChunk === 0 || validInChunk > ANALYTICS_QUEUE_CHUNK_SIZE
              : validInChunk !== ANALYTICS_QUEUE_CHUNK_SIZE
          ) {
            needsRewrite = true;
          }
        }

        if (gen !== this.generation) return;

        this.chunkIds = validIds;
        this.nextChunkId = Math.max(this.nextChunkId, ...validIds) + 1;

        const seenIds = new Set<string>();
        const merged: AppAnalyticsEventEnvelope[] = [];
        for (const ev of loaded) {
          if (!seenIds.has(ev.event_id)) {
            seenIds.add(ev.event_id);
            merged.push(ev);
          }
        }
        const hadInMemoryItems = this.items.length > 0;
        for (const ev of this.items) {
          if (ev.timestamp >= cutoff && !seenIds.has(ev.event_id)) {
            seenIds.add(ev.event_id);
            merged.push(ev);
          }
        }

        while (merged.length > this.maxEvents) {
          merged.splice(0, Math.min(ANALYTICS_QUEUE_CHUNK_SIZE, merged.length));
          needsRewrite = true;
        }

        this.items = merged;
        this.hydrated = true;

        if (hadInMemoryItems || needsRewrite || merged.length !== loaded.length) {
          await this.persistFullNow(gen);
        }
      } catch {
        this.hydrated = true;
      }
    });
    await this.persistChain;
  }

  async wipe(): Promise<void> {
    this.generation += 1;
    this.items = [];
    this.dirtyFrom = Infinity;
    const oldIds = [...this.chunkIds];
    const maxAllocatedId = this.nextChunkId;
    this.chunkIds = [];

    const wipeOp = this.persistChain.then(async () => {
      const storedIds = await this.readStoredIndexIds();
      const allIds = new Set<number>([...oldIds, ...storedIds]);
      const highestId = Math.max(maxAllocatedId, ...allIds, 0);
      const sweepUpper = Math.min(highestId, 1000);
      const keys = new Set<string>([ANALYTICS_QUEUE_INDEX_KEY]);

      const listed = this.storage.getAllKeys ? await this.storage.getAllKeys().catch(() => null) : null;
      if (listed) {
        for (const k of listed) {
          if (k.startsWith(ANALYTICS_QUEUE_KEY_PREFIX)) {
            keys.add(k);
          }
        }
      } else {
        for (let id = 1; id <= sweepUpper; id += 1) {
          allIds.add(id);
        }
      }

      for (const id of allIds) {
        keys.add(chunkKey(id));
      }

      await Promise.all(Array.from(keys, (k) => this.storage.removeItem(k).catch(() => {})));
    });

    this.persistChain = wipeOp.catch(() => {});
    await wipeOp;
  }

  async flushPersistence(): Promise<void> {
    await this.persistChain;
  }

  private scheduleTailPersist(): void {
    const gen = this.generation;
    this.persistChain = this.persistChain.then(() => this.persistTailNow(gen));
  }

  private scheduleFullPersist(gen: number = this.generation): void {
    this.persistChain = this.persistChain.then(() => this.persistFullNow(gen));
  }

  private async persistTailNow(gen: number): Promise<void> {
    if (gen !== this.generation) return;
    try {
      const len = this.items.length;
      const from = this.dirtyFrom;
      if (len === 0 || from === Infinity) return;
      this.dirtyFrom = Infinity;

      const startChunkIdx = Math.floor(Math.min(from, len - 1) / ANALYTICS_QUEUE_CHUNK_SIZE);
      const endChunkIdx = Math.floor((len - 1) / ANALYTICS_QUEUE_CHUNK_SIZE);
      if (this.chunkIds.length < startChunkIdx) {
        await this.persistFullNow(gen);
        return;
      }

      const oldChunkIds = [...this.chunkIds];
      const keptPrefixIds = oldChunkIds.slice(0, startChunkIdx);
      const replacedIds = oldChunkIds.slice(startChunkIdx);
      const newTailIds: number[] = [];
      const slices: [number, string][] = [];

      for (let ci = startChunkIdx; ci <= endChunkIdx; ci += 1) {
        const id = this.nextChunkId++;
        newTailIds.push(id);
        const slice = this.items.slice(ci * ANALYTICS_QUEUE_CHUNK_SIZE, (ci + 1) * ANALYTICS_QUEUE_CHUNK_SIZE);
        slices.push([id, JSON.stringify(slice)]);
      }

      const nextChunkIds = [...keptPrefixIds, ...newTailIds];
      await Promise.all(slices.map(([id, body]) => this.storage.setItem(chunkKey(id), body)));
      await this.storage.setItem(ANALYTICS_QUEUE_INDEX_KEY, JSON.stringify(nextChunkIds));
      this.chunkIds = nextChunkIds;
      await Promise.all(replacedIds.map((id) => this.storage.removeItem(chunkKey(id)).catch(() => {})));
    } catch {
      // Storage errors are non-fatal for analytics.
    }
  }

  private async persistFullNow(gen: number): Promise<void> {
    if (gen !== this.generation) return;
    try {
      this.dirtyFrom = Infinity;
      const snapshot = [...this.items];
      const neededChunks = Math.ceil(snapshot.length / ANALYTICS_QUEUE_CHUNK_SIZE);
      const oldChunkIds = [...this.chunkIds];
      const nextIds: number[] = [];
      const slices: [number, string][] = [];

      for (let i = 0; i < neededChunks; i += 1) {
        const id = this.nextChunkId++;
        nextIds.push(id);
        slices.push([
          id,
          JSON.stringify(snapshot.slice(i * ANALYTICS_QUEUE_CHUNK_SIZE, (i + 1) * ANALYTICS_QUEUE_CHUNK_SIZE)),
        ]);
      }

      await Promise.all(slices.map(([id, body]) => this.storage.setItem(chunkKey(id), body)));
      if (nextIds.length > 0) {
        await this.storage.setItem(ANALYTICS_QUEUE_INDEX_KEY, JSON.stringify(nextIds));
      } else {
        await this.storage.removeItem(ANALYTICS_QUEUE_INDEX_KEY);
      }
      this.chunkIds = nextIds;
      await Promise.all(oldChunkIds.map((stale) => this.storage.removeItem(chunkKey(stale)).catch(() => {})));
    } catch {
      // Storage errors are non-fatal for analytics.
    }
  }
}
