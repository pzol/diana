import { SyncRecordEnvelopeSchema, type SyncRecordEnvelope } from "@diana/contracts";

export const CHUNK_SIZE = 20;
export const MAX_CHUNK_BYTES = 256 * 1024;

export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Splits records into chunks bounded by both `CHUNK_SIZE` and `MAX_CHUNK_BYTES` (UTF-8).
 * Always places at least 1 record in each chunk so a single oversized record never loops infinitely.
 */
function partitionIntoChunks(items: readonly SyncRecordEnvelope[]): { count: number; body: string }[] {
  const chunks: { count: number; body: string }[] = [];
  let i = 0;
  while (i < items.length) {
    const first = items[i]!;
    const firstJson = JSON.stringify(first);
    const chunkParts: string[] = [firstJson];
    // Account for enclosing `[` and `]` (2 bytes)
    let chunkBytes = 2 + utf8ByteLength(firstJson);
    i += 1;

    while (i < items.length && chunkParts.length < CHUNK_SIZE) {
      const nextJson = JSON.stringify(items[i]!);
      // +1 byte for the `,` separator
      const addedBytes = 1 + utf8ByteLength(nextJson);
      if (chunkBytes + addedBytes > MAX_CHUNK_BYTES) {
        break;
      }
      chunkParts.push(nextJson);
      chunkBytes += addedBytes;
      i += 1;
    }

    chunks.push({ count: chunkParts.length, body: `[${chunkParts.join(",")}]` });
  }
  return chunks;
}

const INDEX_KEY = "diana.sync.q.index";
const KEY_PREFIX = "diana.sync.q.";
const CHUNK_KEY_PREFIX = "diana.sync.q.c.";
const chunkKey = (id: number) => `${CHUNK_KEY_PREFIX}${id}`;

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
  private chunkSizes: number[] = [];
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

  private async readStoredIndexIds(): Promise<
    { status: "ok"; ids: number[] } | { status: "empty" } | { status: "error" }
  > {
    let rawIndex: string | null;
    try {
      rawIndex = await this.storage.getItem(INDEX_KEY);
    } catch {
      return { status: "error" };
    }
    if (rawIndex === null) return { status: "empty" };
    try {
      const ids = JSON.parse(rawIndex) as unknown;
      if (!Array.isArray(ids)) return { status: "error" };
      const validIds = ids.filter((x): x is number => typeof x === "number" && Number.isInteger(x));
      if (validIds.length !== ids.length) return { status: "error" };
      return { status: "ok", ids: validIds };
    } catch {
      return { status: "error" };
    }
  }

  private async recoverChunkIdsFromKeys(): Promise<number[] | null> {
    if (!this.storage.getAllKeys) return null;
    try {
      const keys = await this.storage.getAllKeys();
      const ids: number[] = [];
      for (const key of keys) {
        if (!key.startsWith(CHUNK_KEY_PREFIX)) continue;
        const suffix = key.slice(CHUNK_KEY_PREFIX.length);
        if (!/^\d+$/.test(suffix)) continue;
        const id = Number(suffix);
        if (Number.isInteger(id) && id > 0) ids.push(id);
      }
      ids.sort((a, b) => a - b);
      return ids;
    } catch {
      return null;
    }
  }

  async hydrate(): Promise<void> {
    const gen = this.generation;
    this.persistChain = this.persistChain.then(async () => {
      if (gen !== this.generation) return;
      try {
        let indexResult = await this.readStoredIndexIds();
        if (gen !== this.generation) return;
        let recoveredFromKeys = false;
        if (indexResult.status === "error") {
          // Retry once, then fall back to scanning chunk keys so a transient or corrupt index
          // read never overwrites or orphans existing on-disk chunks on the next enqueue.
          indexResult = await this.readStoredIndexIds();
          if (gen !== this.generation) return;
        }
        if (indexResult.status === "error") {
          const scannedIds = await this.recoverChunkIdsFromKeys();
          if (gen !== this.generation) return;
          if (scannedIds === null) {
            // Cannot verify on-disk chunks safely; stay unhydrated so writes do not overwrite c.1/index.
            return;
          }
          recoveredFromKeys = true;
          indexResult = scannedIds.length > 0 ? { status: "ok", ids: scannedIds } : { status: "empty" };
        }
        const validIds = indexResult.status === "ok" ? indexResult.ids : [];
        if (validIds.length === 0) {
          this.hydrated = true;
          if (this.items.length > 0) {
            await this.persistFullNow(gen);
          }
          if (!recoveredFromKeys) {
            await this.sweepOrphanChunks(gen);
          }
          return;
        }

        // Tracks whether the on-disk layout differs from what persistFullNow would write: missing,
        // corrupted or invalid items, or chunks exceeding CHUNK_SIZE / MAX_CHUNK_BYTES.
        let needsRewrite = recoveredFromKeys;
        const loaded: SyncRecordEnvelope[] = [];
        const loadedChunkSizes: number[] = [];
        for (const id of validIds) {
          let raw: string | null;
          try {
            raw = await this.storage.getItem(chunkKey(id));
          } catch {
            try {
              raw = await this.storage.getItem(chunkKey(id));
            } catch {
              // Storage read failed for an active chunk: stay unhydrated so we never rewrite or sweep it.
              return;
            }
          }
          if (gen !== this.generation) return;
          if (!raw) {
            needsRewrite = true;
            continue;
          }
          if (utf8ByteLength(raw) > MAX_CHUNK_BYTES) {
            needsRewrite = true;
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
          if (validInChunk === 0 || validInChunk > CHUNK_SIZE) {
            needsRewrite = true;
          }
          loadedChunkSizes.push(validInChunk);
        }

        if (gen !== this.generation) return;

        this.chunkIds = validIds;
        this.chunkSizes = loadedChunkSizes;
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
        await this.sweepOrphanChunks(gen);
      } catch {
        this.hydrated = true;
      }
    });
    await this.persistChain;
  }

  private async sweepOrphanChunks(gen: number): Promise<void> {
    if (gen !== this.generation || !this.storage.getAllKeys) return;
    const allKeys = await this.storage.getAllKeys().catch(() => null);
    if (!allKeys || gen !== this.generation) return;
    const activeKeys = new Set(this.chunkIds.map((id) => chunkKey(id)));
    const orphans = allKeys.filter((k) => k.startsWith(CHUNK_KEY_PREFIX) && !activeKeys.has(k));
    if (orphans.length > 0) {
      await Promise.all(orphans.map((k) => this.storage.removeItem(k).catch(() => {})));
    }
  }

  async clear(options?: { throwOnError?: boolean }): Promise<void> {
    this.generation += 1;
    this.items = [];
    this.indexByKey.clear();
    this.dirtyFrom = Infinity;
    const oldIds = [...this.chunkIds];
    const maxAllocatedId = this.nextChunkId;
    this.chunkIds = [];
    this.chunkSizes = [];
    const clearOp = this.persistChain.then(async () => {
      const indexResult = await this.readStoredIndexIds();
      const storedIds = indexResult.status === "ok" ? indexResult.ids : [];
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

      const clampedFrom = Math.min(from, len - 1);
      if (this.chunkIds.length !== this.chunkSizes.length) {
        await this.persistFullNow(gen);
        return;
      }

      // Locate the first persisted chunk whose item range touches `clampedFrom`.
      let startChunkIdx = 0;
      let tailItemStart = 0;
      while (startChunkIdx < this.chunkSizes.length) {
        const size = this.chunkSizes[startChunkIdx]!;
        if (tailItemStart + size > clampedFrom) break;
        tailItemStart += size;
        startChunkIdx += 1;
      }
      // If appending right after the last chunk, include the last chunk so it can still pack up to CHUNK_SIZE / MAX_CHUNK_BYTES.
      if (startChunkIdx === this.chunkSizes.length && startChunkIdx > 0) {
        startChunkIdx -= 1;
        tailItemStart -= this.chunkSizes[startChunkIdx]!;
      }

      // Crash-safe atomic swap: allocate fresh chunk IDs for all rewritten chunks, write
      // chunk bodies first, then flip INDEX_KEY, and only then delete replaced chunk IDs.
      const oldChunkIds = [...this.chunkIds];
      const keptPrefixIds = oldChunkIds.slice(0, startChunkIdx);
      const keptPrefixSizes = this.chunkSizes.slice(0, startChunkIdx);
      const replacedIds = oldChunkIds.slice(startChunkIdx);
      const partitionedTail = partitionIntoChunks(this.items.slice(tailItemStart));
      const newTailIds: number[] = [];
      const newTailSizes: number[] = [];
      const slices: [number, string][] = [];

      for (const chunk of partitionedTail) {
        const id = this.nextChunkId++;
        newTailIds.push(id);
        newTailSizes.push(chunk.count);
        slices.push([id, chunk.body]);
      }

      const nextChunkIds = [...keptPrefixIds, ...newTailIds];
      const writtenNewKeys: string[] = [];
      try {
        for (const [id, body] of slices) {
          const key = chunkKey(id);
          await this.storage.setItem(key, body);
          writtenNewKeys.push(key);
        }
        await this.storage.setItem(INDEX_KEY, JSON.stringify(nextChunkIds));
      } catch {
        this.dirtyFrom = Math.min(this.dirtyFrom, clampedFrom);
        await Promise.all(writtenNewKeys.map((key) => this.storage.removeItem(key).catch(() => {})));
        return;
      }
      this.chunkIds = nextChunkIds;
      this.chunkSizes = [...keptPrefixSizes, ...newTailSizes];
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
      const partitioned = partitionIntoChunks(snapshot);
      const oldChunkIds = [...this.chunkIds];
      const nextIds: number[] = [];
      const nextSizes: number[] = [];
      const slices: [number, string][] = [];

      for (const chunk of partitioned) {
        const id = this.nextChunkId++;
        nextIds.push(id);
        nextSizes.push(chunk.count);
        slices.push([id, chunk.body]);
      }

      // Crash-safe commit order: write new chunk payloads first, then flip INDEX_KEY, then delete old chunks.
      // If any write fails (e.g. quota exceeded), roll back all newly written chunks so no orphans remain.
      const writtenNewKeys: string[] = [];
      try {
        for (const [id, body] of slices) {
          const key = chunkKey(id);
          await this.storage.setItem(key, body);
          writtenNewKeys.push(key);
        }
        if (nextIds.length > 0) {
          await this.storage.setItem(INDEX_KEY, JSON.stringify(nextIds));
        } else {
          await this.storage.removeItem(INDEX_KEY);
        }
      } catch {
        if (this.items.length > 0) {
          this.dirtyFrom = 0;
        }
        await Promise.all(writtenNewKeys.map((key) => this.storage.removeItem(key).catch(() => {})));
        return;
      }
      this.chunkIds = nextIds;
      this.chunkSizes = nextSizes;
      await Promise.all(oldChunkIds.map((stale) => this.storage.removeItem(chunkKey(stale)).catch(() => {})));
    } catch {
      // Storage errors are non-fatal.
    }
  }
}
