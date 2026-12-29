import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POLISH_FOOD_STAPLES, type FoodPhoto } from "@diana/contracts";
import {
  addFoodPhoto,
  createInitialFoodLogState,
  logFoodItem,
  removeFoodPhoto,
  type FoodLogState,
} from "./foodLogEngine";
import {
  createIndexedDbPhotoStore,
  createInMemoryPhotoStore,
  createWebFoodLogPersistence,
  type WebPhotoStore,
} from "./foodLogWebPersistence";

function makePhoto(id: string, payloadBytes = 4_000): FoodPhoto {
  return {
    id,
    date: "2026-12-29",
    mimeType: "image/jpeg",
    width: 480,
    height: 360,
    imageBase64: `/9j/${"A".repeat(payloadBytes)}`,
    createdAt: "2026-12-29T12:00:00.000Z",
  };
}

function parseTestState(rawJson: unknown): FoodLogState | null {
  if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) return null;
  const base = createInitialFoodLogState();
  return { ...base, ...(rawJson as Partial<FoodLogState>) };
}

describe("foodLogWebPersistence", () => {
  it("strips foodPhotos from localStorage JSON and persists/loads them via the photo store", async () => {
    const box: { raw: string | null } = { raw: null };
    const photoStore = createInMemoryPhotoStore();
    const driver = createWebFoodLogPersistence({
      readRaw: async () => box.raw,
      writeRaw: async (payload) => {
        box.raw = payload;
      },
      removeRaw: async () => {
        box.raw = null;
      },
      parseLegacyState: parseTestState,
      photoStore,
    });

    assert.equal((await driver.loadState()).status, "empty");

    const food = POLISH_FOOD_STAPLES[0]!;
    let state = createInitialFoodLogState();
    const photos: FoodPhoto[] = [];
    for (let i = 0; i < 60; i += 1) {
      const photo = makePhoto(`web-photo-${i}`, 8_000);
      photos.push(photo);
      state = addFoodPhoto(state, photo);
    }
    state = logFoodItem(state, {
      food,
      date: "2026-12-29",
      hour: 12,
      id: "e-web-1",
      photoId: photos[0]!.id,
    }).state;

    await driver.persistState(state);

    // localStorage payload must stay tiny and NEVER contain base64 photo data
    assert.ok(box.raw !== null);
    assert.equal(box.raw.includes("/9j/"), false);
    const parsedRaw = JSON.parse(box.raw) as FoodLogState;
    assert.deepEqual(parsedRaw.foodPhotos, []);
    assert.equal(parsedRaw.entries.length, 1);

    // Fresh driver reloads all 60 photos from the photo store
    const driver2 = createWebFoodLogPersistence({
      readRaw: async () => box.raw,
      writeRaw: async (payload) => {
        box.raw = payload;
      },
      removeRaw: async () => {
        box.raw = null;
      },
      parseLegacyState: parseTestState,
      photoStore,
    });
    const reloaded = await driver2.loadState();
    assert.equal(reloaded.status, "ok");
    assert.equal(reloaded.state.foodPhotos.length, 60);
    assert.equal(reloaded.state.foodPhotos[0]?.imageBase64, photos[0]!.imageBase64);

    // Differential delete removes the deleted photo from the photo store
    const afterDelete = removeFoodPhoto(reloaded.state, photos[0]!.id);
    await driver2.persistState(afterDelete);
    assert.equal((await photoStore.getAll()).length, 59);

    // wipeState clears both localStorage and the photo store
    await driver2.wipeState();
    assert.equal(box.raw, null);
    assert.deepEqual(await photoStore.getAll(), []);
  });

  it("migrates legacy foodPhotos out of localStorage JSON into the photo store on next save", async () => {
    const legacyPhoto = makePhoto("legacy-photo-1", 2_000);
    let rawStorage: string | null = JSON.stringify({
      ...createInitialFoodLogState(),
      foodPhotos: [legacyPhoto],
    });
    const photoStore = createInMemoryPhotoStore();
    const driver = createWebFoodLogPersistence({
      readRaw: async () => rawStorage,
      writeRaw: async (payload) => {
        rawStorage = payload;
      },
      removeRaw: async () => {
        rawStorage = null;
      },
      parseLegacyState: parseTestState,
      photoStore,
    });

    const loaded = await driver.loadState();
    assert.equal(loaded.status, "ok");
    assert.deepEqual(loaded.state.foodPhotos, [legacyPhoto]);

    // Next save migrates legacy photo to photoStore and strips it from localStorage
    await driver.persistState(loaded.state);
    assert.equal(rawStorage!.includes("/9j/"), false);
    assert.deepEqual(await photoStore.getAll(), [legacyPhoto]);
  });

  it("survives gracefully when IndexedDB is unavailable or fails", async () => {
    let rawStorage: string | null = null;
    const fallbackStore = createIndexedDbPhotoStore(null);
    const driver = createWebFoodLogPersistence({
      readRaw: async () => rawStorage,
      writeRaw: async (payload) => {
        rawStorage = payload;
      },
      removeRaw: async () => {
        rawStorage = null;
      },
      parseLegacyState: parseTestState,
      photoStore: fallbackStore,
    });

    const photo = makePhoto("fallback-photo-1", 1_000);
    const state = addFoodPhoto(createInitialFoodLogState(), photo);
    await driver.persistState(state);
    assert.equal(rawStorage!.includes("/9j/"), false);

    const reloaded = await driver.loadState();
    assert.equal(reloaded.status, "ok");
    assert.deepEqual(reloaded.state.foodPhotos, [photo]);

    // Even if a photoStore throws on every operation, persistState and loadState never throw
    const throwingStore: WebPhotoStore = {
      getAll: async () => {
        throw new Error("IDB blocked");
      },
      putMany: async () => {
        throw new Error("IDB blocked");
      },
      deleteMany: async () => {
        throw new Error("IDB blocked");
      },
      clear: async () => {
        throw new Error("IDB blocked");
      },
    };
    const resilientDriver = createWebFoodLogPersistence({
      readRaw: async () => rawStorage,
      writeRaw: async (payload) => {
        rawStorage = payload;
      },
      removeRaw: async () => {
        rawStorage = null;
      },
      parseLegacyState: parseTestState,
      photoStore: throwingStore,
    });
    await resilientDriver.persistState(state);
    const loadedDespiteFailure = await resilientDriver.loadState();
    assert.equal(loadedDespiteFailure.status, "ok");
    assert.deepEqual(loadedDespiteFailure.state.foodPhotos, []);
  });

  it("recovers after a transient IndexedDB failure, propagates wipeState clear errors, and clears orphan photos on empty loadState", async () => {
    const idbBacking = new Map<string, FoodPhoto>();
    let failNextPutTx = false;
    let failAllClearTx = false;
    let failDeleteDatabase = false;
    let openCount = 0;

    function createMockIndexedDb(): IDBFactory {
      const makeDb = (): IDBDatabase => {
        const db = {
          objectStoreNames: {
            contains: () => true,
          },
          createObjectStore: () => ({}),
          close: () => {},
          transaction: (_storeName: string, _mode: IDBTransactionMode) => {
            const tx: {
              oncomplete: (() => void) | null;
              onerror: (() => void) | null;
              onabort: (() => void) | null;
              error: Error | null;
              objectStore: () => unknown;
            } = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore: () => ({
                getAll: () => {
                  const req: {
                    result: unknown;
                    error: Error | null;
                    onsuccess: (() => void) | null;
                    onerror: (() => void) | null;
                  } = {
                    result: Array.from(idbBacking.values()),
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };
                  queueMicrotask(() => {
                    req.onsuccess?.();
                    tx.oncomplete?.();
                  });
                  return req;
                },
                put: (item: FoodPhoto) => {
                  if (failNextPutTx) {
                    failNextPutTx = false;
                    tx.error = new Error("Transient IDB put failure");
                    queueMicrotask(() => tx.onerror?.());
                    return;
                  }
                  idbBacking.set(item.id, item);
                  queueMicrotask(() => tx.oncomplete?.());
                },
                delete: (id: string) => {
                  idbBacking.delete(id);
                  queueMicrotask(() => tx.oncomplete?.());
                },
                clear: () => {
                  if (failAllClearTx) {
                    tx.error = new Error("Persistent IDB clear failure");
                    queueMicrotask(() => tx.onerror?.());
                    return;
                  }
                  idbBacking.clear();
                  queueMicrotask(() => tx.oncomplete?.());
                },
              }),
            };
            return tx as unknown as IDBTransaction;
          },
        };
        return db as unknown as IDBDatabase;
      };

      return {
        open: () => {
          openCount += 1;
          const req: {
            result: IDBDatabase | null;
            error: Error | null;
            onupgradeneeded: (() => void) | null;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: null,
            error: null,
            onupgradeneeded: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => {
            req.result = makeDb();
            req.onsuccess?.();
          });
          return req as unknown as IDBOpenDBRequest;
        },
        deleteDatabase: () => {
          const req: {
            error: Error | null;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
            onblocked: (() => void) | null;
          } = {
            error: null,
            onsuccess: null,
            onerror: null,
            onblocked: null,
          };
          queueMicrotask(() => {
            if (failDeleteDatabase) {
              req.error = new Error("Persistent IDB deleteDatabase failure");
              req.onerror?.();
            } else {
              idbBacking.clear();
              req.onsuccess?.();
            }
          });
          return req as unknown as IDBOpenDBRequest;
        },
      } as unknown as IDBFactory;
    }

    const mockIdb = createMockIndexedDb();
    const photoStore = createIndexedDbPhotoStore(mockIdb);
    const photoA = makePhoto("photo-a", 1_000);
    const photoB = makePhoto("photo-b", 1_000);

    // 1. Save photo A, then inject a single transaction failure while saving photo B.
    await photoStore.putMany([photoA]);
    assert.equal(idbBacking.has("photo-a"), true);

    failNextPutTx = true;
    await assert.rejects(() => photoStore.putMany([photoB]), /Transient IDB put failure/);
    const opensAfterFailure = openCount;

    // 2. Subsequent deleteMany(["photo-a"]) MUST reopen and execute against IndexedDB so A never reappears.
    await photoStore.deleteMany(["photo-a"]);
    assert.ok(openCount > opensAfterFailure, "expected IndexedDB to reopen after transient failure");
    assert.equal(idbBacking.has("photo-a"), false);
    assert.deepEqual(await photoStore.getAll(), []);

    // 3. Re-save photo A and verify wipeState() clears IndexedDB and propagates if clear() persistently fails.
    let rawStorage: string | null = JSON.stringify({ ...createInitialFoodLogState(), foodPhotos: [] });
    const driver = createWebFoodLogPersistence({
      readRaw: async () => rawStorage,
      writeRaw: async (payload) => {
        rawStorage = payload;
      },
      removeRaw: async () => {
        rawStorage = null;
      },
      parseLegacyState: parseTestState,
      photoStore,
    });
    await photoStore.putMany([photoA]);
    assert.equal(idbBacking.size, 1);

    failAllClearTx = true;
    failDeleteDatabase = true;
    await assert.rejects(() => driver.wipeState(), /Persistent IDB/);
    // Even though wipeState threw on clear(), main rawStorage was removed and error was NOT swallowed.
    assert.equal(rawStorage, null);

    // Once IndexedDB recovers, wipeState() clears IndexedDB cleanly.
    failAllClearTx = false;
    failDeleteDatabase = false;
    await driver.wipeState();
    assert.equal(idbBacking.size, 0);

    // 4. loadState() when main state is missing (raw === null) clears any leftover photos in IndexedDB.
    await photoStore.putMany([photoA, photoB]);
    assert.equal(idbBacking.size, 2);
    rawStorage = null;
    const emptyLoad = await driver.loadState();
    assert.equal(emptyLoad.status, "empty");
    assert.equal(idbBacking.size, 0);
  });

  it("marks photosLoadFailed when IndexedDB getAll() fails and does not wipe stored photos on subsequent commits", async () => {
    let rawStorage: string | null = JSON.stringify({ ...createInitialFoodLogState(), foodPhotos: [] });
    const persistedPhoto = makePhoto("photo-preserved", 1_000);
    const backing = new Map<string, FoodPhoto>([[persistedPhoto.id, persistedPhoto]]);
    let failGetAll = true;
    let clearCalls = 0;

    const flakyPhotoStore: WebPhotoStore = {
      async getAll() {
        if (failGetAll) throw new Error("IDB getAll failed");
        return Array.from(backing.values());
      },
      async putMany(photos) {
        for (const p of photos) backing.set(p.id, p);
      },
      async deleteMany(ids) {
        for (const id of ids) backing.delete(id);
      },
      async clear() {
        clearCalls += 1;
        backing.clear();
      },
    };

    const driver = createWebFoodLogPersistence({
      readRaw: async () => rawStorage,
      writeRaw: async (payload) => {
        rawStorage = payload;
      },
      removeRaw: async () => {
        rawStorage = null;
      },
      parseLegacyState: parseTestState,
      photoStore: flakyPhotoStore,
    });

    const loaded = await driver.loadState();
    assert.equal(loaded.status, "ok");
    if (loaded.status === "ok") {
      assert.equal(loaded.photosLoadFailed, true);
      assert.deepEqual(loaded.state.foodPhotos, []);

      // 1. Unrelated commit (e.g. toggling showAlcohol) must NOT clear IndexedDB!
      await driver.persistState({ ...loaded.state, showAlcohol: false, foodPhotos: [] });
      assert.equal(clearCalls, 0);
      assert.equal(backing.has(persistedPhoto.id), true);

      // 2. Adding a new photo and then removing it in the degraded session must NOT wipe unknown photos!
      const tempPhoto = makePhoto("photo-temp", 1_000);
      await driver.persistState({ ...loaded.state, foodPhotos: [tempPhoto] });
      assert.equal(backing.has(tempPhoto.id), true);
      assert.equal(backing.has(persistedPhoto.id), true);

      await driver.persistState({ ...loaded.state, foodPhotos: [] });
      assert.equal(clearCalls, 0);
      assert.equal(backing.has(tempPhoto.id), false);
      assert.equal(backing.has(persistedPhoto.id), true);
    }

    // 3. Subsequent healthy reload still has the original persisted photo.
    failGetAll = false;
    const healthyLoad = await driver.loadState();
    assert.equal(healthyLoad.status, "ok");
    if (healthyLoad.status === "ok") {
      assert.equal(healthyLoad.photosLoadFailed, undefined);
      assert.deepEqual(
        healthyLoad.state.foodPhotos.map((p) => p.id),
        [persistedPhoto.id],
      );
    }
  });
});
