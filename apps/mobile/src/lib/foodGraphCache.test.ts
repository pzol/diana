import assert from "node:assert/strict";
import Module from "node:module";
import { after, before, beforeEach, test } from "node:test";
import { BUNDLED_FOOD_GRAPH_SNAPSHOT, type FoodGraphSnapshot } from "@diana/contracts";

type FoodGraphCacheModule = typeof import("./foodGraphCache");
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown };

const OVERLAY_SNAPSHOT: FoodGraphSnapshot = {
  version: BUNDLED_FOOD_GRAPH_SNAPSHOT.version,
  updatedAt: "2026-12-29T12:00:00.000Z",
  concepts: [
    ...BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts,
    {
      id: "veg.asparagus",
      label: "Asparagus",
      mealRole: "vegetable",
      flavorProfile: "savory",
      representativeFoodId: "pl-brokuly",
      typicalPortionGrams: 150,
      imageKey: "broccoli",
      categoryFallback: "Owoce i warzywa",
    },
  ],
  edges: [
    ...BUNDLED_FOOD_GRAPH_SNAPSHOT.edges,
    {
      sourceConceptId: "poultry.lean",
      targetConceptId: "veg.asparagus",
      relation: "PAIRS_WITH",
      weight: 0.85,
    },
  ],
};

const storage = new Map<string, string>();
const platform = { OS: "android" };

const asyncStorageStub = {
  __esModule: true,
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: async (key: string) => {
      storage.delete(key);
    },
  },
};

const nativeStubs = new Map<string, unknown>([
  ["react-native", { Platform: platform }],
  ["expo-constants", { __esModule: true, default: {} }],
  ["@react-native-async-storage/async-storage", asyncStorageStub],
]);

const loader = Module as unknown as Loader;
const originalLoad = loader._load;

let lib: FoodGraphCacheModule;

before(async () => {
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) {
    return nativeStubs.has(request) ? nativeStubs.get(request) : originalLoad.call(this, request, ...rest);
  };
  lib = await import("./foodGraphCache");
});

after(() => {
  loader._load = originalLoad;
});

beforeEach(() => {
  storage.clear();
  platform.OS = "android";
  lib.resetFoodGraphCacheForTests();
});

test("returns bundled food graph snapshot immediately by default", () => {
  const snap = lib.getFoodGraphSnapshot();
  assert.equal(snap.version, BUNDLED_FOOD_GRAPH_SNAPSHOT.version);
  assert.equal(snap.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
  assert.equal(snap.edges.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length);
});

test("hydrates valid cached snapshot from AsyncStorage and falls back safely on corrupt payloads", async () => {
  storage.set(
    lib.FOOD_GRAPH_STORAGE_KEY,
    JSON.stringify({
      snapshot: OVERLAY_SNAPSHOT,
      etag: '"graph-v1"',
      fetchedAt: 1_000,
    }),
  );

  const hydrated = await lib.hydrateFoodGraphCache();
  assert.equal(hydrated.updatedAt, "2026-12-29T12:00:00.000Z");
  assert.equal(hydrated.concepts.length, OVERLAY_SNAPSHOT.concepts.length);
  assert.equal(lib.getFoodGraphSnapshot().concepts.length, OVERLAY_SNAPSHOT.concepts.length);

  // Idempotent second call does not re-read altered storage.
  storage.set(lib.FOOD_GRAPH_STORAGE_KEY, "not-valid-json");
  const again = await lib.hydrateFoodGraphCache();
  assert.equal(again.concepts.length, OVERLAY_SNAPSHOT.concepts.length);

  // Corrupt payload on fresh start falls back to bundled snapshot.
  lib.resetFoodGraphCacheForTests();
  storage.set(lib.FOOD_GRAPH_STORAGE_KEY, "{broken");
  const corruptSnap = await lib.hydrateFoodGraphCache();
  assert.equal(corruptSnap.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
  assert.equal(lib.getFoodGraphSnapshot().concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
});

test("refreshes graph on 200, persists ETag, handles 304 Not Modified, and throttles to 30 minutes", async () => {
  const calls: { url: string; ifNoneMatch: string | null }[] = [];
  let mode: "200" | "304" = "200";

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    calls.push({ url, ifNoneMatch: headers.get("if-none-match") });
    if (mode === "304") {
      return new Response(null, { status: 304, headers: { ETag: '"graph-etag-1"' } });
    }
    return Response.json(OVERLAY_SNAPSHOT, { status: 200, headers: { ETag: '"graph-etag-1"' } });
  }) as typeof fetch;

  const first = await lib.refreshFoodGraph({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000,
  });
  assert.equal(first.status, "ok");
  assert.equal(first.snapshot.concepts.length, OVERLAY_SNAPSHOT.concepts.length);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://api.example.test/api/foods/graph");
  assert.equal(calls[0]?.ifNoneMatch, null);

  // Verify persisted ETag in AsyncStorage.
  const persistedRaw = storage.get(lib.FOOD_GRAPH_STORAGE_KEY);
  assert.ok(persistedRaw);
  const persisted = JSON.parse(persistedRaw) as { etag: string | null };
  assert.equal(persisted.etag, '"graph-etag-1"');

  // Within 30-minute TTL window -> skipped without hitting network.
  const throttled = await lib.refreshFoodGraph({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 29 * 60 * 1000,
  });
  assert.equal(throttled.status, "skipped");
  assert.equal(calls.length, 1);

  // Forced refresh sends If-None-Match and handles 304 without dropping cached snapshot.
  mode = "304";
  const notModified = await lib.refreshFoodGraph({
    force: true,
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 29 * 60 * 1000,
  });
  assert.equal(notModified.status, "not-modified");
  assert.equal(notModified.snapshot.concepts.length, OVERLAY_SNAPSHOT.concepts.length);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.ifNoneMatch, '"graph-etag-1"');

  // After 30 minutes from the 304 fetchedAt, refresh runs again.
  const afterTtl = await lib.refreshFoodGraph({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 29 * 60 * 1000 + lib.FOOD_GRAPH_REFRESH_TTL_MS,
  });
  assert.equal(afterTtl.status, "not-modified");
  assert.equal(calls.length, 3);
});

test("preserves snapshot on offline, network error, and invalid payload responses", async () => {
  // Offline skips without calling fetch.
  const offline = await lib.refreshFoodGraph({
    onlineEnabled: false,
    apiBaseUrl: "https://api.example.test",
    fetchImpl: () => {
      throw new Error("should not call fetch when offline");
    },
  });
  assert.equal(offline.status, "skipped");
  assert.equal(offline.snapshot.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);

  // Network error fails silently and preserves bundled snapshot.
  const networkErr = await lib.refreshFoodGraph({
    apiBaseUrl: "https://api.example.test",
    fetchImpl: (async () => {
      throw new Error("network down");
    }) as typeof fetch,
  });
  assert.equal(networkErr.status, "error");
  assert.equal(networkErr.snapshot.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);

  // Invalid 200 payload is rejected safely without mutating the snapshot.
  const invalidPayload = await lib.refreshFoodGraph({
    apiBaseUrl: "https://api.example.test",
    fetchImpl: (async () => Response.json({ version: "bad", concepts: "nope" }, { status: 200 })) as typeof fetch,
  });
  assert.equal(invalidPayload.status, "error");
  assert.equal(invalidPayload.snapshot.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
  assert.equal(lib.getFoodGraphSnapshot().concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
});

test("ignores cached and remote snapshots older than the bundled graph version", async () => {
  const originalVersion = BUNDLED_FOOD_GRAPH_SNAPSHOT.version;
  BUNDLED_FOOD_GRAPH_SNAPSHOT.version = originalVersion + 1;
  lib.resetFoodGraphCacheForTests();

  try {
    // Stale cached snapshot (version < bundled version) is ignored in favor of bundled snapshot.
    storage.set(
      lib.FOOD_GRAPH_STORAGE_KEY,
      JSON.stringify({
        snapshot: OVERLAY_SNAPSHOT,
        etag: '"graph-v1-stale"',
        fetchedAt: 1_000,
      }),
    );

    const hydrated = await lib.hydrateFoodGraphCache();
    assert.equal(hydrated.version, BUNDLED_FOOD_GRAPH_SNAPSHOT.version);
    assert.equal(hydrated.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
    assert.equal(lib.getFoodGraphSnapshot().concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);

    // Stale remote 200 snapshot (version < bundled version) is ignored and not persisted.
    storage.clear();
    const remoteStale = await lib.refreshFoodGraph({
      apiBaseUrl: "https://api.example.test",
      fetchImpl: (async () =>
        Response.json(OVERLAY_SNAPSHOT, { status: 200, headers: { ETag: '"graph-v1-stale"' } })) as typeof fetch,
      now: 20_000,
    });
    assert.equal(remoteStale.status, "skipped");
    assert.equal(remoteStale.snapshot.version, BUNDLED_FOOD_GRAPH_SNAPSHOT.version);
    assert.equal(remoteStale.snapshot.concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
    assert.equal(lib.getFoodGraphSnapshot().concepts.length, BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
    assert.equal(storage.get(lib.FOOD_GRAPH_STORAGE_KEY), undefined);
  } finally {
    BUNDLED_FOOD_GRAPH_SNAPSHOT.version = originalVersion;
    lib.resetFoodGraphCacheForTests();
  }
});
