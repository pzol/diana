import assert from "node:assert/strict";
import Module from "node:module";
import { after, before, beforeEach, mock, test } from "node:test";
import type { FoodItem } from "@diana/contracts";

type FoodSearchModule = typeof import("./foodSearch");
type CuratedCacheModule = typeof import("./curatedFoodsCache");
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown };
type Responder = (url: string) => { status?: number; body: unknown } | Promise<never>;

const SKYR: FoodItem = {
  id: "off-5900000000001",
  name: "Skyr naturalny",
  source: "openfoodfacts-pl",
  per100g: { kcal: 60, protein: 11, fat: 0, carbs: 4 },
  servings: [{ id: "g", label: "g", grams: 1 }],
  defaultServingId: "g",
  defaultAmount: 100,
};

const platform = { OS: "web" };
let sqliteStatsCalls = 0;

// foodSearch.ts imports native modules that Node cannot load, so they are replaced before it is imported.
const nativeStubs = new Map<string, unknown>([
  ["react-native", { Platform: platform }],
  ["expo-constants", { __esModule: true, default: {} }],
  [
    "@react-native-async-storage/async-storage",
    {
      __esModule: true,
      default: {
        getItem: async () => null,
        setItem: async () => {},
        removeItem: async () => {},
      },
    },
  ],
  [
    "./localSqliteFoods",
    {
      searchLocalSqliteFoods: async () => [],
      lookupLocalSqliteBarcode: async () => null,
      getLocalSqliteFoodStats: async () => {
        sqliteStatsCalls += 1;
        return { available: true, productCount: 10 + sqliteStatsCalls, updatedAt: null };
      },
    },
  ],
]);

const loader = Module as unknown as Loader;
const originalLoad = loader._load;
const originalFetch = globalThis.fetch;
const originalApiUrl = process.env.EXPO_PUBLIC_API_URL;

let lib: FoodSearchModule;
let curatedLib: CuratedCacheModule;
let requests: { url: string; signal: AbortSignal | undefined }[] = [];
let respond: Responder;

const never = () => new Promise<never>(() => {});
const search = (remoteStatus: string) => ({
  body: { query: "q", items: [SKYR], sources: { localCount: 0, remoteCount: 1, remoteStatus } },
});

before(async () => {
  process.env.EXPO_PUBLIC_API_URL = "http://bff.test";
  loader._load = function (this: unknown, request: string, ...rest: unknown[]) {
    return nativeStubs.has(request) ? nativeStubs.get(request) : originalLoad.call(this, request, ...rest);
  };
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    requests.push({ url, signal });
    return new Promise<Response>((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
      void Promise.resolve(respond(url)).then(
        (r) => resolve(Response.json(r.body, { status: r.status ?? 200 })),
        reject,
      );
    });
  }) as typeof fetch;
  lib = await import("./foodSearch");
  curatedLib = await import("./curatedFoodsCache");
});

after(() => {
  loader._load = originalLoad;
  globalThis.fetch = originalFetch;
  if (originalApiUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = originalApiUrl;
});

beforeEach(() => {
  lib.clearFoodSearchCaches();
  curatedLib.clearCuratedFoodsCacheForTests();
  platform.OS = "web";
  sqliteStatsCalls = 0;
  requests = [];
  respond = () => search("ok");
});

test("a repeated ok search is served from cache, keyed by query, limit and online setting", async () => {
  const first = await lib.searchRemotePolishFoods("skyr", { limit: 15 });
  assert.equal(first.status, "ok");
  assert.deepEqual(await lib.searchRemotePolishFoods(" skyr ", { limit: 15 }), first);
  assert.equal(requests.length, 1);

  await lib.searchRemotePolishFoods("skyr", { limit: 12 });
  assert.equal(requests.length, 2);
  assert.equal((await lib.searchRemotePolishFoods("skyr", { limit: 15, enabled: false })).status, "skipped");
});

test("cached searches expire after the TTL", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000 });
  try {
    await lib.searchRemotePolishFoods("skyr");
    mock.timers.tick(5 * 60 * 1000 - 1);
    await lib.searchRemotePolishFoods("skyr");
    assert.equal(requests.length, 1);
    mock.timers.tick(1);
    await lib.searchRemotePolishFoods("skyr");
    assert.equal(requests.length, 2);
  } finally {
    mock.timers.reset();
  }
});

test("the search cache evicts the least recently used query beyond 50 entries", async () => {
  for (let i = 0; i < 50; i++) await lib.searchRemotePolishFoods(`food ${i}`);
  await lib.searchRemotePolishFoods("food 0");
  await lib.searchRemotePolishFoods("food 50");
  assert.equal(requests.length, 51);
  await lib.searchRemotePolishFoods("food 0");
  assert.equal(requests.length, 51);
  await lib.searchRemotePolishFoods("food 1");
  assert.equal(requests.length, 52);
});

test("degraded searches are never cached, whether reported by the BFF or caused by failures", async () => {
  respond = () => search("degraded");
  assert.equal((await lib.searchRemotePolishFoods("skyr")).status, "degraded");
  respond = () => ({ status: 503, body: {} });
  assert.equal((await lib.searchRemotePolishFoods("skyr")).status, "degraded");
  respond = () => search("ok");
  assert.equal((await lib.searchRemotePolishFoods("skyr")).status, "ok");
});

test("a search whose broadening request failed is returned but not cached", async () => {
  let offCalls = 0;
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    offCalls += 1;
    return offCalls === 1 ? { body: { hits: [] } } : { status: 503, body: {} };
  };
  assert.equal((await lib.searchRemotePolishFoods("skyr piatnica")).status, "ok");
  const before = requests.length;
  await lib.searchRemotePolishFoods("skyr piatnica");
  assert.ok(requests.length > before);
});

test("aborting cancels the request at once, starts no fallback and leaves the cache clean", async () => {
  respond = never;
  const controller = new AbortController();
  const pending = lib.searchRemotePolishFoods("skyr", { signal: controller.signal });
  assert.equal(requests.length, 1);
  controller.abort();
  assert.deepEqual(await pending, { items: [], status: "skipped" });
  assert.equal(requests[0]?.signal?.aborted, true);
  assert.equal(requests.length, 1);

  respond = () => search("ok");
  assert.equal((await lib.searchRemotePolishFoods("skyr")).items.length, 1);
  assert.equal(requests.length, 2);
});

test("aborting during the direct Open Food Facts fallback also resolves as skipped", async () => {
  respond = (url) => (url.startsWith("http://bff.test") ? { status: 503, body: {} } : never());
  const controller = new AbortController();
  const pending = lib.searchRemotePolishFoods("skyr", { signal: controller.signal });
  while (requests.length < 2) await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  assert.deepEqual(await pending, { items: [], status: "skipped" });
  assert.equal(requests.length, 2);
});

test("an already aborted signal never reaches the network", async () => {
  const result = await lib.searchRemotePolishFoods("skyr", { signal: AbortSignal.abort() });
  assert.equal(result.status, "skipped");
  assert.equal(requests.length, 0);
});

test("concurrent searches share one request, and another caller's abort does not cancel it", async () => {
  const controller = new AbortController();
  const shared = [lib.searchRemotePolishFoods("skyr"), lib.searchRemotePolishFoods("skyr")];
  const abortable = lib.searchRemotePolishFoods("skyr", { signal: controller.signal });
  assert.equal(requests.length, 2);
  controller.abort();
  assert.equal((await abortable).status, "skipped");
  assert.deepEqual(
    (await Promise.all(shared)).map((r) => r.status),
    ["ok", "ok"],
  );
  assert.equal(requests[0]?.signal?.aborted, false);
});

test("barcode lookups dedupe and cache ok answers, retry degraded ones, and prefer custom foods", async () => {
  const code = "5900000000001";
  respond = () => ({ body: { barcode: code, item: null, remoteStatus: "degraded" } });
  assert.equal((await lib.lookupBarcodePolish(code)).status, "degraded");
  respond = () => ({ body: { barcode: code, item: null, remoteStatus: "ok" } });
  await Promise.all([lib.lookupBarcodePolish(code), lib.lookupBarcodePolish(code)]);
  await lib.lookupBarcodePolish(code);
  assert.equal(requests.length, 2);

  const custom: FoodItem = { ...SKYR, id: "custom-1", source: "custom", barcode: code };
  assert.equal((await lib.lookupBarcodePolish(code, { customFoods: [custom] })).item?.id, "custom-1");
});

test("database stats are cached per online setting until forceRefresh", async () => {
  platform.OS = "android";
  const first = await lib.getPolishFoodDatabaseStats({ forceRefresh: false });
  assert.equal(await lib.getPolishFoodDatabaseStats(), first);
  assert.equal(sqliteStatsCalls, 1);
  assert.equal((await lib.getPolishFoodDatabaseStats({ onlineEnabled: false })).onlineReachable, false);
  assert.equal(sqliteStatsCalls, 2);

  const refreshed = await lib.getPolishFoodDatabaseStats({ forceRefresh: true });
  assert.equal(sqliteStatsCalls, 3);
  assert.notEqual(refreshed.productCount, first.productCount);
  assert.equal(await lib.getPolishFoodDatabaseStats(), refreshed);
  assert.equal(sqliteStatsCalls, 3);
});

test("unreachable database stats are retried instead of cached", async () => {
  respond = () => ({ status: 503, body: {} });
  assert.equal((await lib.getPolishFoodDatabaseStats()).source, "staples-only");
  respond = () => ({ body: { ok: true, sqlite: { available: true, productCount: 7, importedAt: null } } });
  assert.equal((await lib.getPolishFoodDatabaseStats()).source, "bff-sqlite");
});

test("curated overlay foods rank in local search, dedupe remote hits, and override barcode lookups", async () => {
  const curatedMandarynka: FoodItem = {
    id: "diana-mandarynka",
    name: "Mandarynka",
    source: "polish-staples",
    barcode: "5900000000001",
    per100g: { kcal: 53, protein: 0.8, fat: 0.3, carbs: 13.3 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  const curatedSkyr: FoodItem = {
    ...SKYR,
    id: "diana-skyr",
    source: "polish-staples",
    barcode: "5900000000001",
  };
  curatedLib.setCuratedFoodsForTests([curatedMandarynka, curatedSkyr], {
    updatedAt: "2026-12-27T12:00:00.000Z",
  });

  const localHits = lib.searchLocalPolishCatalog("mandarynka", []);
  assert.equal(localHits[0]?.id, "diana-mandarynka");

  // Remote OFF Skyr hit shares barcode/name with curatedSkyr and is suppressed.
  const remote = await lib.searchRemotePolishFoods("skyr");
  assert.equal(remote.status, "ok");
  assert.equal(remote.items.length, 0);

  // Barcode lookup prefers customFoods -> curated overlay -> remote.
  const curatedBarcodeHit = await lib.lookupBarcodePolish("5900000000001");
  assert.equal(curatedBarcodeHit.item?.id, "diana-mandarynka");

  const customOverride: FoodItem = { ...SKYR, id: "custom-override", source: "custom", barcode: "5900000000001" };
  const customBarcodeHit = await lib.lookupBarcodePolish("5900000000001", { customFoods: [customOverride] });
  assert.equal(customBarcodeHit.item?.id, "custom-override");
});

test("forceRefresh database stats refreshes curated overlay cache", async () => {
  const curatedItem: FoodItem = {
    id: "diana-pomelo",
    name: "Pomelo",
    source: "polish-staples",
    per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = (url) => {
    if (url.endsWith("/api/foods/curated")) {
      return {
        body: {
          items: [curatedItem],
          updatedAt: "2026-12-27T14:00:00.000Z",
          count: 1,
        },
      };
    }
    return { body: { ok: true, sqlite: { available: true, productCount: 42, importedAt: null } } };
  };

  const status = await lib.getPolishFoodDatabaseStats({ forceRefresh: true, onlineEnabled: true });
  assert.equal(status.source, "bff-sqlite");
  assert.equal(curatedLib.getCuratedFoodsSnapshot().count, 1);
  assert.equal(curatedLib.getCuratedFoodsSnapshot().updatedAt, "2026-12-27T14:00:00.000Z");
  assert.ok(requests.some((r) => r.url.endsWith("/api/foods/curated")));
});

test("BFF search preserves server-curated overlay items even before local overlay syncs", async () => {
  const serverCurated: FoodItem = {
    id: "diana-pomelo",
    name: "Pomelo",
    source: "polish-staples",
    per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  const bundledStapleEcho: FoodItem = {
    id: "pl-jajko-kurze",
    name: "Jajko kurze (klasa M)",
    source: "polish-staples",
    per100g: { kcal: 143, protein: 12.6, fat: 9.5, carbs: 0.7 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = () => ({
    body: {
      query: "pomelo",
      items: [serverCurated, bundledStapleEcho, SKYR],
      sources: { localCount: 2, remoteCount: 1, remoteStatus: "ok" },
    },
  });

  const res = await lib.searchRemotePolishFoods("pomelo");
  assert.equal(res.status, "ok");
  assert.deepEqual(
    res.items.map((item) => item.id),
    ["diana-pomelo", SKYR.id],
  );
});
