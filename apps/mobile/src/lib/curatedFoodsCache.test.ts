import assert from "node:assert/strict";
import Module from "node:module";
import { after, before, beforeEach, test } from "node:test";
import type { FoodItem } from "@diana/contracts";

type CuratedFoodsCacheModule = typeof import("./curatedFoodsCache");
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown };

const MANDARYNKA: FoodItem = {
  id: "diana-mandarynka",
  name: "Mandarynka",
  source: "polish-staples",
  category: "Owoce",
  aliases: ["mandarynki", "tangerine"],
  per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
  servings: [
    { id: "g", label: "g", grams: 1 },
    { id: "szt", label: "sztuka", grams: 75 },
  ],
  defaultServingId: "szt",
  defaultAmount: 1,
};

const POMELO: FoodItem = {
  id: "diana-pomelo",
  name: "Pomelo",
  source: "polish-staples",
  barcode: "0590123456789",
  category: "Owoce",
  per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
  servings: [{ id: "g", label: "g", grams: 1 }],
  defaultServingId: "g",
  defaultAmount: 150,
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

let lib: CuratedFoodsCacheModule;

before(async () => {
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) {
    return nativeStubs.has(request) ? nativeStubs.get(request) : originalLoad.call(this, request, ...rest);
  };
  lib = await import("./curatedFoodsCache");
});

after(() => {
  loader._load = originalLoad;
});

beforeEach(() => {
  storage.clear();
  platform.OS = "android";
  lib.clearCuratedFoodsCacheForTests();
});

test("hydrates valid cached items from AsyncStorage and ignores corrupt payloads", async () => {
  storage.set(
    lib.CURATED_FOODS_STORAGE_KEY,
    JSON.stringify({
      items: [MANDARYNKA],
      etag: '"v1"',
      updatedAt: "2026-12-27T10:00:00.000Z",
      fetchedAt: 1_000,
    }),
  );

  const items = await lib.hydrateCuratedFoodsCache();
  assert.equal(items.length, 1);
  assert.equal(items[0]?.id, "diana-mandarynka");
  assert.equal(lib.getCuratedFoodsSnapshot().count, 1);
  assert.equal(lib.getCuratedFoodsSnapshot().updatedAt, "2026-12-27T10:00:00.000Z");

  // Idempotent second call does not re-read altered storage.
  storage.set(lib.CURATED_FOODS_STORAGE_KEY, "not-valid-json");
  const again = await lib.hydrateCuratedFoodsCache();
  assert.equal(again.length, 1);

  // Corrupt payload on fresh start is safely ignored.
  lib.clearCuratedFoodsCacheForTests();
  storage.set(lib.CURATED_FOODS_STORAGE_KEY, "{broken");
  const corruptItems = await lib.hydrateCuratedFoodsCache();
  assert.deepEqual(corruptItems, []);
  assert.equal(lib.getCuratedFoodsSnapshot().count, 0);
});

test("refreshes catalog, stores ETag, handles 304 Not Modified, and throttles to 15 minutes", async () => {
  const calls: { url: string; ifNoneMatch: string | null }[] = [];
  let mode: "200" | "304" = "200";

  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    calls.push({ url, ifNoneMatch: headers.get("if-none-match") });
    if (mode === "304") {
      return new Response(null, { status: 304, headers: { ETag: '"etag-1"' } });
    }
    return Response.json(
      { items: [MANDARYNKA, POMELO], updatedAt: "2026-12-27T12:00:00.000Z", count: 2 },
      { status: 200, headers: { ETag: '"etag-1"' } },
    );
  }) as typeof fetch;

  const first = await lib.refreshCuratedFoodsCache({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000,
  });
  assert.equal(first.status, "ok");
  assert.equal(first.items.length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "https://api.example.test/api/foods/curated");
  assert.equal(calls[0]?.ifNoneMatch, null);

  // Within 15-minute throttle window -> skipped without hitting network.
  const throttled = await lib.refreshCuratedFoodsCache({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 14 * 60 * 1000,
  });
  assert.equal(throttled.status, "skipped");
  assert.equal(throttled.items.length, 2);
  assert.equal(calls.length, 1);

  // Forced refresh sends If-None-Match and handles 304 without dropping cached items.
  mode = "304";
  const notModified = await lib.refreshCuratedFoodsCache({
    force: true,
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 14 * 60 * 1000,
  });
  assert.equal(notModified.status, "not-modified");
  assert.equal(notModified.items.length, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.ifNoneMatch, '"etag-1"');

  // After 15 minutes from the 304 fetchedAt, refresh runs again.
  const afterTtl = await lib.refreshCuratedFoodsCache({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 10_000 + 14 * 60 * 1000 + lib.CURATED_FOODS_REFRESH_TTL_MS,
  });
  assert.equal(afterTtl.status, "not-modified");
  assert.equal(calls.length, 3);
});

test("deduplicates concurrent in-flight refreshes and preserves cache on offline or error", async () => {
  let fetchCount = 0;
  let resolveFetch!: (res: Response) => void;
  const fetchImpl = (() => {
    fetchCount += 1;
    return new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  }) as typeof fetch;

  const p1 = lib.refreshCuratedFoodsCache({ apiBaseUrl: "https://api.example.test", fetchImpl, now: 1_000 });
  const p2 = lib.refreshCuratedFoodsCache({ apiBaseUrl: "https://api.example.test", fetchImpl, now: 1_000 });
  assert.equal(fetchCount, 1);

  resolveFetch(
    Response.json(
      { items: [MANDARYNKA], updatedAt: "2026-12-27T12:00:00.000Z", count: 1 },
      { status: 200, headers: { ETag: '"e1"' } },
    ),
  );
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, "ok");
  assert.equal(r2.status, "ok");

  // Offline skips and keeps cached items.
  const offline = await lib.refreshCuratedFoodsCache({
    force: true,
    onlineEnabled: false,
    apiBaseUrl: "https://api.example.test",
    fetchImpl: () => {
      throw new Error("should not call fetch when offline");
    },
  });
  assert.equal(offline.status, "skipped");
  assert.equal(offline.items.length, 1);

  // Network error never throws and keeps cached items.
  const errored = await lib.refreshCuratedFoodsCache({
    force: true,
    apiBaseUrl: "https://api.example.test",
    fetchImpl: (async () => {
      throw new Error("network down");
    }) as typeof fetch,
  });
  assert.equal(errored.status, "error");
  assert.equal(errored.items.length, 1);
  assert.equal(lib.getCuratedFoodsSnapshot().count, 1);
});

test("findCuratedFoodByBarcode matches exact and UPC-A/EAN-13 equivalent barcodes", () => {
  lib.setCuratedFoodsForTests([MANDARYNKA, POMELO]);
  assert.equal(lib.findCuratedFoodByBarcode("0590123456789")?.id, "diana-pomelo");
  assert.equal(lib.findCuratedFoodByBarcode("590123456789")?.id, "diana-pomelo");
  assert.equal(lib.findCuratedFoodByBarcode("9999999999999"), null);
  assert.equal(lib.findCuratedFoodByBarcode("12"), null);
});

test("force refresh sends cache: no-store and does not join a non-forced in-flight refresh", async () => {
  const calls: { cache: RequestCache | undefined; resolve: (res: Response) => void }[] = [];
  const fetchImpl = ((_input: string | URL | Request, init?: RequestInit) => {
    return new Promise<Response>((resolve) => {
      calls.push({ cache: init?.cache, resolve });
    });
  }) as typeof fetch;

  const normalPromise = lib.refreshCuratedFoodsCache({
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 1_000,
  });
  const forcedPromise = lib.refreshCuratedFoodsCache({
    force: true,
    apiBaseUrl: "https://api.example.test",
    fetchImpl,
    now: 1_001,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.cache, undefined);
  assert.equal(calls[1]?.cache, "no-store");

  calls[0]?.resolve(
    Response.json({ items: [MANDARYNKA], updatedAt: "2026-12-27T12:00:00.000Z", count: 1 }, { status: 200 }),
  );
  calls[1]?.resolve(
    Response.json({ items: [MANDARYNKA, POMELO], updatedAt: "2026-12-27T12:05:00.000Z", count: 2 }, { status: 200 }),
  );

  const [normalRes, forcedRes] = await Promise.all([normalPromise, forcedPromise]);
  assert.equal(normalRes.status, "ok");
  assert.equal(forcedRes.status, "ok");
  assert.equal(forcedRes.items.length, 2);
});
