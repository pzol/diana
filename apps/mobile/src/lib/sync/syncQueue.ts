import { SyncRecordEnvelopeSchema, type SyncRecordEnvelope } from "@diana/contracts";

export const CHUNK_SIZE = 20;

const INDEX_KEY = "diana.sync.q.index";
const KEY_PREFIX = "diana.sync.q.";
const chunkKey = (id: number) => `diana.sync.q.c.${id}`;

export type KeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  getAllKeys?: () => Promise<readonly string[]>;
};

function coalesceKey(record: Pick<SyncRecordEnvelope, "entityType" | "recordId">): string {
  return `${record.entityType}:${record.recordId}`;
}

/**
 * Durable, offline-safe sync outbox persisted in small AsyncStorage chunks (Xenia pattern).
 * - Never expires records due to age; items stay queued until explicitly ACKed by `mutationId`.
 * - Coalesces by `(entityType, recordId)` so rapid edits to the same record replace the older
 *   queued revision with the latest one (carrying its new `mutationId`).
 * - `removeAcked` removes only matching `mutationId`s, preserving newer edits made while a
 *   flush was in flight.
 */
export class SyncOutboxQueue {
  private items: SyncRecordEnvelope[] = [];
  private indexByKey = new Map<string, number>();
  private chunkIds: number[] = [];
  private nextChunkId = 1;
  private generation = 0;
  private hydrated = false;
  private dirtyFrom = Infinity;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(private readonly storage: KeyValueStorage) {}

  get size(): number {
    return this.items.length;
  }

  all(): readonly SyncRecordEnvelope[] {
    return this.items;
  }

  getPendingKeys(): Set<string> {
    return new Set(this.indexByKey.keys());
  }

  enqueue(record: SyncRecordEnvelope): void {
    this.enqueueMany([record]);
  }

  enqueueMany(records: readonly SyncRecordEnvelope[]): void {
    if (records.length === 0) return;

    for (const record of records) {
      const key = coalesceKey(record);
      const existingIdx = this.indexByKey.get(key);
      if (existingIdx !== undefined) {
        this.items[existingIdx] = record;
        this.dirtyFrom = Math.min(this.dirtyFrom, existingIdx);
      } else {
        const nextIdx = this.items.length;
        this.items.push(record);
        this.indexByKey.set(key, nextIdx);
        this.dirtyFrom = Math.min(this.dirtyFrom, nextIdx);
      }
    }

    if (this.hydrated) {
      this.scheduleTailPersist();
    }
  }

  peekBatch(max: number): SyncRecordEnvelope[] {
    return this.items.slice(0, max);
  }

  /**
   * Removes ONLY items whose `mutationId` is in `ackedMutationIds`.
   * If a record was edited again while a flush was in flight, its queued revision has a newer
   * `mutationId` and is preserved.
   */
  removeAcked(ackedMutationIds: readonly string[]): number {
    if (ackedMutationIds.length === 0) return 0;
    const ackSet = new Set(ackedMutationIds);
    const before = this.items.length;
    this.items = this.items.filter((item) => !ackSet.has(item.mutationId));
    const removed = before - this.items.length;
    if (removed > 0) {
      this.rebuildIndex();
      if (this.hydrated) {
        this.scheduleFullPersist();
      }
    }
    return removed;
  }

  /**
   * Updates `ownerId` on any queued records enqueued before `ownerId` finished hydrating from disk.
   */
  rewriteOwnerId(ownerId: string): void {
    let changed = false;
    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      if (item && item.ownerId !== ownerId) {
        this.items[i] = { ...item, ownerId };
        this.dirtyFrom = Math.min(this.dirtyFrom, i);
        changed = true;
      }
    }
    if (changed && this.hydrated) {
      this.scheduleTailPersist();
    }
  }

  private rebuildIndex(): void {
    this.indexByKey.clear();
    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      if (item) {
        this.indexByKey.set(coalesceKey(item), i);
      }
    }
  }

  private async readStoredIndexIds(): Promise<number[]> {
    const rawIndex = await this.storage.getItem(INDEX_KEY).catch(() => null);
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
    const gen = this.generation;
    this.persistChain = this.persistChain.then(async () => {
      if (gen !== this.generation) return;
      try {
        const validIds = await this.readStoredIndexIds();
        if (gen !== this.generation) return;
        if (validIds.length === 0) {
          this.hydrated = true;
          if (this.items.length > 0) {
            await this.persistFullNow(gen);
          }
          return;
        }

        // Tracks whether the on-disk layout differs from what persistFullNow would write: missing,
        // corrupted or invalid items, or chunks that are not exactly CHUNK_SIZE (except the last).
        // Tail persists assume chunk i holds items [i*CHUNK_SIZE, (i+1)*CHUNK_SIZE).
        let needsRewrite = false;
        const loaded: SyncRecordEnvelope[] = [];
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
                const validated = SyncRecordEnvelopeSchema.safeParse(item);
                if (validated.success) {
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
            // Ignore corrupted chunk.
            needsRewrite = true;
          }
          const isLast = chunkIdx === validIds.length - 1;
          if (isLast ? validInChunk === 0 || validInChunk > CHUNK_SIZE : validInChunk !== CHUNK_SIZE) {
            needsRewrite = true;
          }
        }

        if (gen !== this.generation) return;

        this.chunkIds = validIds;
        this.nextChunkId = Math.max(this.nextChunkId, ...validIds) + 1;

        // Merge persisted items first, then apply any newer in-memory items enqueued during startup.
        const merged: SyncRecordEnvelope[] = [];
        const mergedIndex = new Map<string, number>();
        const applyItem = (rec: SyncRecordEnvelope) => {
          const key = coalesceKey(rec);
          const idx = mergedIndex.get(key);
          if (idx !== undefined) {
            merged[idx] = rec;
          } else {
            mergedIndex.set(key, merged.length);
            merged.push(rec);
          }
        };

        for (const rec of loaded) applyItem(rec);
        // Items enqueued before hydration finished are not on disk yet, so they force a rewrite.
        const hadInMemoryItems = this.items.length > 0;
        for (const rec of this.items) applyItem(rec);

        this.items = merged;
        this.indexByKey = mergedIndex;
        this.hydrated = true;
        // Duplicate keys across persisted chunks shift the layout, so they also force a rewrite.
        if (hadInMemoryItems || needsRewrite || merged.length !== loaded.length) {
          await this.persistFullNow(gen);
        }
      } catch {
        this.hydrated = true;
      }
    });
    await this.persistChain;
  }

  async clear(options?: { throwOnError?: boolean }): Promise<void> {
    this.generation += 1;
    this.items = [];
    this.indexByKey.clear();
    this.dirtyFrom = Infinity;
    const oldIds = [...this.chunkIds];
    const maxAllocatedId = this.nextChunkId;
    this.chunkIds = [];
    const clearOp = this.persistChain.then(async () => {
      const storedIds = await this.readStoredIndexIds();
      const allIds = new Set<number>([...oldIds, ...storedIds]);
      const highestId = Math.max(maxAllocatedId, ...allIds, 0);
      const sweepUpper = Math.min(highestId, 1000);
      const keys = new Set<string>([INDEX_KEY]);
      const listed = this.storage.getAllKeys ? await this.storage.getAllKeys().catch(() => null) : null;
      if (listed) {
        for (const k of listed) {
          if (k.startsWith(KEY_PREFIX)) keys.add(k);
        }
      } else {
        for (let id = 1; id <= sweepUpper; id += 1) allIds.add(id);
      }
      for (const id of allIds) keys.add(chunkKey(id));
      if (options?.throwOnError) {
        await Promise.all(Array.from(keys, (k) => this.storage.removeItem(k)));
      } else {
        await Promise.all(Array.from(keys, (k) => this.storage.removeItem(k).catch(() => {})));
      }
    });
    this.persistChain = clearOp.catch(() => {});
    await clearOp;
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

      const startChunkIdx = Math.floor(Math.min(from, len - 1) / CHUNK_SIZE);
      const endChunkIdx = Math.floor((len - 1) / CHUNK_SIZE);
      if (this.chunkIds.length < startChunkIdx) {
        await this.persistFullNow(gen);
        return;
      }

      // Crash-safe atomic swap: allocate fresh chunk IDs for all rewritten chunks, write
      // chunk bodies first, then flip INDEX_KEY, and only then delete replaced chunk IDs.
      const oldChunkIds = [...this.chunkIds];
      const keptPrefixIds = oldChunkIds.slice(0, startChunkIdx);
      const replacedIds = oldChunkIds.slice(startChunkIdx);
      const newTailIds: number[] = [];
      const slices: [number, string][] = [];

      for (let ci = startChunkIdx; ci <= endChunkIdx; ci += 1) {
        const id = this.nextChunkId++;
        newTailIds.push(id);
        const slice = this.items.slice(ci * CHUNK_SIZE, (ci + 1) * CHUNK_SIZE);
        slices.push([id, JSON.stringify(slice)]);
      }

      const nextChunkIds = [...keptPrefixIds, ...newTailIds];
      await Promise.all(slices.map(([id, body]) => this.storage.setItem(chunkKey(id), body)));
      await this.storage.setItem(INDEX_KEY, JSON.stringify(nextChunkIds));
      this.chunkIds = nextChunkIds;
      await Promise.all(replacedIds.map((id) => this.storage.removeItem(chunkKey(id)).catch(() => {})));
    } catch {
      // Storage errors are non-fatal.
    }
  }

  private async persistFullNow(gen: number): Promise<void> {
    if (gen !== this.generation) return;
    try {
      this.dirtyFrom = Infinity;
      const snapshot = [...this.items];
      const neededChunks = Math.ceil(snapshot.length / CHUNK_SIZE);
      const oldChunkIds = [...this.chunkIds];
      const nextIds: number[] = [];
      const slices: [number, string][] = [];

      for (let i = 0; i < neededChunks; i += 1) {
        const id = this.nextChunkId++;
        nextIds.push(id);
        slices.push([id, JSON.stringify(snapshot.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE))]);
      }

      // Crash-safe commit order: write new chunk payloads first, then flip INDEX_KEY, then delete old chunks.
      await Promise.all(slices.map(([id, body]) => this.storage.setItem(chunkKey(id), body)));
      if (nextIds.length > 0) {
        await this.storage.setItem(INDEX_KEY, JSON.stringify(nextIds));
      } else {
        await this.storage.removeItem(INDEX_KEY);
      }
      this.chunkIds = nextIds;
      await Promise.all(oldChunkIds.map((stale) => this.storage.removeItem(chunkKey(stale)).catch(() => {})));
    } catch {
      // Storage errors are non-fatal.
    }
  }
}
