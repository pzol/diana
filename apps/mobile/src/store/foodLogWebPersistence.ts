import { FoodPhotoSchema, type FoodPhoto } from "@diana/contracts";
import type { FoodLogState } from "./foodLogEngine";
import type { FoodLogPersistenceDriver, LoadedFoodLogResult } from "./foodLogSqliteCore";

const PHOTO_DB_NAME = "diana_food_photos_v1";
const PHOTO_DB_VERSION = 1;
const PHOTO_STORE_NAME = "photos";

export type WebPhotoStore = {
  getAll: () => Promise<FoodPhoto[]>;
  putMany: (photos: readonly FoodPhoto[]) => Promise<void>;
  deleteMany: (ids: readonly string[]) => Promise<void>;
  clear: () => Promise<void>;
};

export function createInMemoryPhotoStore(): WebPhotoStore {
  const photos = new Map<string, FoodPhoto>();
  return {
    async getAll() {
      return Array.from(photos.values());
    },
    async putMany(items) {
      for (const item of items) {
        photos.set(item.id, item);
      }
    },
    async deleteMany(ids) {
      for (const id of ids) {
        photos.delete(id);
      }
    },
    async clear() {
      photos.clear();
    },
  };
}

function openPhotoDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = idb.open(PHOTO_DB_NAME, PHOTO_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        db.createObjectStore(PHOTO_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB food photo store"));
  });
}

function awaitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function deletePhotoDatabase(idb: IDBFactory): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = idb.deleteDatabase(PHOTO_DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Failed to delete IndexedDB food photo store"));
    req.onblocked = () => reject(new Error("IndexedDB food photo store deletion blocked"));
  });
}

/**
 * Stores `FoodPhoto` records in browser IndexedDB (`diana_food_photos_v1` / `photos`).
 * Only uses an in-memory map when `indexedDB` is genuinely absent (e.g. Node/SSR).
 * When `indexedDB` is present, transient failures reset the cached handle so subsequent
 * reads, writes, deletes, and clears reopen and execute against IndexedDB.
 */
export function createIndexedDbPhotoStore(idb?: IDBFactory | null): WebPhotoStore {
  if (!idb) return createInMemoryPhotoStore();

  const factory = idb;
  let dbPromise: Promise<IDBDatabase> | null = null;

  function resetDb(db?: IDBDatabase): void {
    dbPromise = null;
    try {
      db?.close?.();
    } catch {
      // Ignore close error.
    }
  }

  async function getDb(): Promise<IDBDatabase> {
    if (!dbPromise) {
      dbPromise = openPhotoDatabase(factory).catch((err) => {
        dbPromise = null;
        throw err;
      });
    }
    return dbPromise;
  }

  async function runOnce<T>(op: (db: IDBDatabase) => Promise<T>): Promise<T> {
    let db: IDBDatabase | undefined;
    try {
      db = await getDb();
      return await op(db);
    } catch (err) {
      resetDb(db);
      throw err;
    }
  }

  async function runWithRetry<T>(op: (db: IDBDatabase) => Promise<T>): Promise<T> {
    try {
      return await runOnce(op);
    } catch {
      return await runOnce(op);
    }
  }

  return {
    async getAll() {
      return runWithRetry(async (db) => {
        const rawItems = await new Promise<unknown[]>((resolve, reject) => {
          const tx = db.transaction(PHOTO_STORE_NAME, "readonly");
          const req = tx.objectStore(PHOTO_STORE_NAME).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => reject(req.error ?? new Error("IndexedDB getAll failed"));
          tx.onerror = () => reject(tx.error ?? new Error("IndexedDB getAll transaction failed"));
          tx.onabort = () => reject(tx.error ?? new Error("IndexedDB getAll transaction aborted"));
        });
        const valid: FoodPhoto[] = [];
        for (const item of rawItems) {
          const parsed = FoodPhotoSchema.safeParse(item);
          if (parsed.success) valid.push(parsed.data);
        }
        return valid;
      });
    },

    async putMany(photos) {
      if (photos.length === 0) return;
      await runOnce(async (db) => {
        const tx = db.transaction(PHOTO_STORE_NAME, "readwrite");
        const store = tx.objectStore(PHOTO_STORE_NAME);
        for (const photo of photos) {
          store.put(photo);
        }
        await awaitTransaction(tx);
      });
    },

    async deleteMany(ids) {
      if (ids.length === 0) return;
      await runWithRetry(async (db) => {
        const tx = db.transaction(PHOTO_STORE_NAME, "readwrite");
        const store = tx.objectStore(PHOTO_STORE_NAME);
        for (const id of ids) {
          store.delete(id);
        }
        await awaitTransaction(tx);
      });
    },

    async clear() {
      try {
        await runWithRetry(async (db) => {
          const tx = db.transaction(PHOTO_STORE_NAME, "readwrite");
          tx.objectStore(PHOTO_STORE_NAME).clear();
          await awaitTransaction(tx);
        });
      } catch (clearErr) {
        if (typeof factory.deleteDatabase === "function") {
          await deletePhotoDatabase(factory);
          return;
        }
        throw clearErr;
      }
    },
  };
}

function diffPhotos(
  prevPhotos: readonly FoodPhoto[] | null,
  nextPhotos: readonly FoodPhoto[],
): { clearAll: boolean; upserts: FoodPhoto[]; deleteIds: string[] } {
  if (prevPhotos === null) {
    return {
      clearAll: nextPhotos.length === 0,
      upserts: [...nextPhotos],
      deleteIds: [],
    };
  }
  if (prevPhotos === nextPhotos) {
    return { clearAll: false, upserts: [], deleteIds: [] };
  }
  if (nextPhotos.length === 0) {
    return { clearAll: prevPhotos.length > 0, upserts: [], deleteIds: [] };
  }

  const prevById = new Map<string, FoodPhoto>();
  for (const photo of prevPhotos) {
    prevById.set(photo.id, photo);
  }

  const nextIds = new Set<string>();
  const upserts: FoodPhoto[] = [];
  for (const photo of nextPhotos) {
    nextIds.add(photo.id);
    const prev = prevById.get(photo.id);
    if (!prev || prev !== photo) {
      upserts.push(photo);
    }
  }

  const deleteIds: string[] = [];
  for (const photo of prevPhotos) {
    if (!nextIds.has(photo.id)) {
      deleteIds.push(photo.id);
    }
  }

  return { clearAll: false, upserts, deleteIds };
}

export type WebFoodLogPersistenceOptions = {
  readRaw: () => Promise<string | null>;
  writeRaw: (payload: string) => Promise<void>;
  removeRaw: () => Promise<void>;
  parseLegacyState: (rawJson: unknown) => FoodLogState | null;
  photoStore: WebPhotoStore;
};

/**
 * Web persistence driver that keeps `localStorage` small by stripping `foodPhotos`
 * out of the main JSON blob and storing them differentially in IndexedDB.
 */
export function createWebFoodLogPersistence(options: WebFoodLogPersistenceOptions): FoodLogPersistenceDriver {
  let lastPersistedPhotos: FoodPhoto[] | null = null;
  let photosLoadDegraded = false;
  let clearPending = false;

  return {
    async loadState(): Promise<LoadedFoodLogResult> {
      const raw = await options.readRaw();
      if (!raw) {
        photosLoadDegraded = false;
        try {
          await options.photoStore.clear();
          lastPersistedPhotos = [];
          clearPending = false;
        } catch {
          lastPersistedPhotos = null;
          clearPending = true;
        }
        return { status: "empty" };
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        return { status: "corrupt" };
      }

      const recovered = options.parseLegacyState(parsedJson);
      if (!recovered) {
        return { status: "corrupt" };
      }

      let storedPhotos: FoodPhoto[] = [];
      let photosLoadFailed = false;
      try {
        storedPhotos = await options.photoStore.getAll();
      } catch {
        photosLoadFailed = true;
      }

      const mergedById = new Map<string, FoodPhoto>();
      for (const photo of recovered.foodPhotos) {
        mergedById.set(photo.id, photo);
      }
      for (const photo of storedPhotos) {
        mergedById.set(photo.id, photo);
      }

      clearPending = false;
      photosLoadDegraded = photosLoadFailed;
      // When degraded, track only photos known in this session so persistState never infers
      // clearAll or deletes unknown IndexedDB photos on unrelated commits.
      lastPersistedPhotos = photosLoadFailed ? [] : storedPhotos;

      return {
        status: "ok",
        state: {
          ...recovered,
          foodPhotos: Array.from(mergedById.values()),
        },
        ...(photosLoadFailed ? { photosLoadFailed: true } : {}),
      };
    },

    async persistState(nextState: FoodLogState): Promise<void> {
      try {
        if (clearPending && nextState.foodPhotos.length === 0) {
          await options.photoStore.clear();
          clearPending = false;
          lastPersistedPhotos = [];
        } else if (photosLoadDegraded) {
          const prevKnown = lastPersistedPhotos ?? [];
          const prevById = new Map<string, FoodPhoto>(prevKnown.map((p) => [p.id, p]));
          const nextIds = new Set<string>();
          const upserts: FoodPhoto[] = [];
          for (const photo of nextState.foodPhotos) {
            nextIds.add(photo.id);
            const prev = prevById.get(photo.id);
            if (!prev || prev !== photo) {
              upserts.push(photo);
            }
          }
          const deleteIds = prevKnown.filter((p) => !nextIds.has(p.id)).map((p) => p.id);
          if (deleteIds.length > 0) {
            await options.photoStore.deleteMany(deleteIds);
          }
          if (upserts.length > 0) {
            await options.photoStore.putMany(upserts);
          }
          lastPersistedPhotos = nextState.foodPhotos;
        } else {
          const photoDiff = diffPhotos(lastPersistedPhotos, nextState.foodPhotos);
          if (photoDiff.clearAll) {
            await options.photoStore.clear();
          } else {
            if (photoDiff.deleteIds.length > 0) {
              await options.photoStore.deleteMany(photoDiff.deleteIds);
            }
            if (photoDiff.upserts.length > 0) {
              await options.photoStore.putMany(photoDiff.upserts);
            }
          }
          clearPending = false;
          lastPersistedPhotos = nextState.foodPhotos;
        }
      } catch {
        // Non-fatal: still persist main food log state without blocking.
      }

      const strippedState: FoodLogState = { ...nextState, foodPhotos: [] };
      await options.writeRaw(JSON.stringify(strippedState));
    },

    async wipeState(): Promise<void> {
      await Promise.all([options.removeRaw(), options.photoStore.clear()]);
      lastPersistedPhotos = [];
    },
  };
}
