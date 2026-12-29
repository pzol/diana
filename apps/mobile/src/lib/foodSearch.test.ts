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
let sqliteSearchHits: FoodItem[] = [];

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
      searchLocalSqliteFoods: async () => sqliteSearchHits,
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
  sqliteSearchHits = [];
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
  assert.equal(status.curatedRefreshStatus, "ok");
  assert.equal(curatedLib.getCuratedFoodsSnapshot().count, 1);
  assert.equal(curatedLib.getCuratedFoodsSnapshot().updatedAt, "2026-12-27T14:00:00.000Z");
  assert.ok(requests.some((r) => r.url.endsWith("/api/foods/curated")));
});

test("H2: forceRefresh database stats reports curatedRefreshStatus: 'error' when curated refresh fails", async () => {
  platform.OS = "android";
  respond = (url) => {
    if (url.endsWith("/api/foods/curated")) {
      return { status: 503, body: {} };
    }
    return { status: 503, body: {} };
  };

  const status = await lib.getPolishFoodDatabaseStats({ forceRefresh: true, onlineEnabled: true });
  assert.equal(status.source, "device-sqlite");
  assert.equal(status.curatedRefreshStatus, "error");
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

test("usEnabled keys search cache separately, passes &us=1 to BFF, and preserves openfoodfacts-us items", async () => {
  const usSkyr: FoodItem = {
    id: "off-0894700010045",
    name: "Chobani Greek Yogurt",
    barcode: "0894700010045",
    source: "openfoodfacts-us",
    per100g: { kcal: 59, protein: 10, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = (url) => ({
    body: {
      query: "skyr",
      items: url.includes("&us=1") ? [SKYR, usSkyr] : [SKYR],
      sources: { localCount: 0, remoteCount: url.includes("&us=1") ? 2 : 1, remoteStatus: "ok" },
    },
  });

  const plOnly = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: false });
  assert.deepEqual(
    plOnly.items.map((i) => i.id),
    [SKYR.id],
  );
  assert.equal(requests[0]?.url.includes("&us=1"), false);

  const withUs = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: true });
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url.includes("&us=1"), true);
  assert.deepEqual(
    withUs.items.map((i) => i.id),
    [SKYR.id, usSkyr.id],
  );
});

test("direct Search-a-licious fallback merges PL hits before US hits, deduplicates by barcode, and works when PL online is off", async () => {
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    if (url.includes("united-states")) {
      return {
        body: {
          hits: [
            {
              code: "5900000000001",
              product_name: "Skyr Duplicate",
              countries: "en:united-states",
              nutriments: { "energy-kcal_100g": 60, proteins_100g: 11, fat_100g: 0, carbohydrates_100g: 4 },
            },
            {
              code: "0894700010045",
              product_name: "Chobani Skyr",
              countries: "en:united-states",
              nutriments: { "energy-kcal_100g": 65, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 5 },
            },
          ],
        },
      };
    }
    return {
      body: {
        hits: [
          {
            code: "5900000000001",
            product_name_pl: "Skyr naturalny PL",
            countries: "en:poland",
            lang: "pl",
            nutriments: { "energy-kcal_100g": 60, proteins_100g: 11, fat_100g: 0, carbohydrates_100g: 4 },
          },
        ],
      },
    };
  };

  const both = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: true, limit: 10 });
  assert.equal(both.status, "ok");
  assert.deepEqual(
    both.items.map((i) => ({ id: i.id, source: i.source })),
    [
      { id: "off-5900000000001", source: "openfoodfacts-pl" },
      { id: "off-0894700010045", source: "openfoodfacts-us" },
    ],
  );

  // Works when PL online is disabled but US online is enabled (only US Search-a-licious query runs).
  requests = [];
  const usOnly = await lib.searchRemotePolishFoods("skyr", { enabled: false, usEnabled: true, limit: 10 });
  assert.equal(usOnly.status, "ok");
  assert.equal(
    requests.filter((r) => r.url.includes("search.openfoodfacts.org") && !r.url.includes("united-states")).length,
    0,
  );
  assert.equal(
    requests.filter((r) => r.url.includes("search.openfoodfacts.org") && r.url.includes("united-states")).length,
    1,
  );
  assert.equal(usOnly.items[0]?.source, "openfoodfacts-us");
});

test("on native, usEnabled does not short-circuit on SQLite hits and merges Polish SQLite before OFF US", async () => {
  platform.OS = "android";
  sqliteSearchHits = [
    {
      ...SKYR,
      barcode: "5900000000001",
    },
  ];
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    return {
      body: {
        hits: [
          {
            code: "5900000000001",
            product_name: "Skyr Duplicate",
            countries: "en:united-states",
            nutriments: { "energy-kcal_100g": 60, proteins_100g: 11, fat_100g: 0, carbohydrates_100g: 4 },
          },
          {
            code: "0894700010045",
            product_name: "US Skyr",
            countries: "en:united-states",
            nutriments: { "energy-kcal_100g": 62, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 5 },
          },
        ],
      },
    };
  };

  // With usEnabled: false, native SQLite short-circuits with zero network requests.
  const offlinePl = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: false });
  assert.equal(offlinePl.status, "ok");
  assert.equal(requests.length, 0);
  assert.deepEqual(
    offlinePl.items.map((i) => i.id),
    [SKYR.id],
  );

  // With usEnabled: true, native SQLite hits come first, followed by deduplicated OFF US hits.
  const merged = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: true, limit: 10 });
  assert.equal(merged.status, "ok");
  assert.deepEqual(
    merged.items.map((i) => ({ id: i.id, source: i.source })),
    [
      { id: "off-5900000000001", source: "openfoodfacts-pl" },
      { id: "off-0894700010045", source: "openfoodfacts-us" },
    ],
  );
  // Because localHits were non-empty, PL Search-a-licious was not queried — only US Search-a-licious.
  assert.equal(
    requests.filter((r) => r.url.includes("search.openfoodfacts.org") && !r.url.includes("united-states")).length,
    0,
  );
  assert.equal(
    requests.filter((r) => r.url.includes("search.openfoodfacts.org") && r.url.includes("united-states")).length,
    1,
  );
});

test("lookupBarcodePolish keys cache by usEnabled, passes ?us=1 to BFF, and falls back to us.openfoodfacts.org with UPC/EAN candidates", async () => {
  const upc = "894700010045"; // 12-digit UPC-A -> candidates ["894700010045", "0894700010045"]

  // First lookup with usEnabled: false misses on BFF and caches miss under 0|upc.
  respond = (url) => {
    if (url.startsWith("http://bff.test")) {
      if (url.includes("?us=1")) {
        return { status: 503, body: {} };
      }
      return { body: { barcode: upc, item: null, remoteStatus: "ok" } };
    }
    if (url.startsWith("https://pl.openfoodfacts.org")) {
      return { status: 404, body: { status: 0 } };
    }
    if (url.includes(`/product/${upc}.json`)) {
      return { status: 404, body: { status: 0 } };
    }
    if (url.includes(`/product/0${upc}.json`)) {
      return {
        body: {
          status: 1,
          product: {
            code: `0${upc}`,
            product_name: "Chobani Zero Sugar",
            brands: "Chobani",
            serving_quantity: 150,
            nutriments: { "energy-kcal_100g": 40, proteins_100g: 7.3, fat_100g: 0, carbohydrates_100g: 3.3 },
          },
        },
      };
    }
    return { status: 404, body: {} };
  };

  const plMiss = await lib.lookupBarcodePolish(upc, { usEnabled: false });
  assert.equal(plMiss.status, "ok");
  assert.equal(plMiss.item, null);

  // Enabling US must NOT reuse the cached PL miss; BFF gets ?us=1, fails over to PL (404), then US candidates.
  const usHit = await lib.lookupBarcodePolish(upc, { usEnabled: true });
  assert.equal(usHit.status, "ok");
  assert.equal(usHit.item?.source, "openfoodfacts-us");
  assert.equal(usHit.item?.name, "Chobani Zero Sugar");
  assert.equal(usHit.item?.barcode, `0${upc}`);
  assert.ok(requests.some((r) => r.url === `http://bff.test/api/foods/barcode/${upc}?us=1`));
  assert.ok(requests.some((r) => r.url.startsWith(`https://us.openfoodfacts.org/api/v2/product/0${upc}.json`)));
});

test("R1: direct PL barcode lookup classifies US-only products as openfoodfacts-us with serving when usEnabled is true", async () => {
  const code = "0041303001234";
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    if (url.startsWith("https://pl.openfoodfacts.org")) {
      return {
        body: {
          status: 1,
          product: {
            code,
            product_name: "Fairlife Milk",
            brands: "Fairlife",
            countries: ["en:united-states"],
            serving_quantity: 240,
            nutriments: { "energy-kcal_100g": 50, proteins_100g: 5.4, fat_100g: 1.9, carbohydrates_100g: 2.5 },
          },
        },
      };
    }
    return { status: 404, body: {} };
  };

  const withUs = await lib.lookupBarcodePolish(code, { usEnabled: true });
  assert.equal(withUs.status, "ok");
  assert.equal(withUs.item?.source, "openfoodfacts-us");
  assert.equal(withUs.item?.defaultServingId, "serving");
  assert.ok(withUs.item?.servings.some((s) => s.id === "serving"));

  const withoutUs = await lib.lookupBarcodePolish(code, { usEnabled: false });
  assert.equal(withoutUs.status, "ok");
  assert.equal(withoutUs.item?.source, "openfoodfacts-pl");
  assert.equal(withoutUs.item?.defaultServingId, "porcja");
  assert.ok(withoutUs.item?.servings.some((s) => s.id === "porcja"));
});

test("R2: PL Search-a-licious reclassifies US-only hits and reserves slots so US hits remain visible", async () => {
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    if (url.includes("united-states")) {
      return {
        body: {
          hits: [
            {
              code: "0894700010099",
              product_name: "Chobani US Direct",
              countries: "en:united-states",
              nutriments: { "energy-kcal_100g": 65, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 5 },
            },
          ],
        },
      };
    }
    return {
      body: {
        hits: [
          ...Array.from({ length: 6 }, (_, i) => ({
            code: `590000000010${i}`,
            product_name_pl: `Jogurt PL ${i}`,
            countries: "en:poland",
            lang: "pl",
            nutriments: { "energy-kcal_100g": 60, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 4 },
          })),
          {
            code: "0894700010088",
            product_name: "Fage US From PL Query",
            countries: "en:united-states",
            nutriments: { "energy-kcal_100g": 55, proteins_100g: 10, fat_100g: 0, carbohydrates_100g: 3 },
          },
        ],
      },
    };
  };

  // limit = 6 -> usReserve = min(5, floor(6/3)) = 2 -> 4 PL hits + 2 US hits (1 from US query + 1 reclassified from PL query).
  const res = await lib.searchRemotePolishFoods("jogurt", { enabled: true, usEnabled: true, limit: 6 });
  assert.equal(res.status, "ok");
  assert.equal(res.items.length, 6);
  const plHits = res.items.filter((i) => i.source === "openfoodfacts-pl");
  const usHits = res.items.filter((i) => i.source === "openfoodfacts-us");
  assert.equal(plHits.length, 4);
  assert.equal(usHits.length, 2);
  assert.deepEqual(
    usHits.map((i) => i.id),
    ["off-0894700010099", "off-0894700010088"],
  );
  // All Polish hits appear before US hits.
  assert.ok(res.items.slice(0, 4).every((i) => i.source === "openfoodfacts-pl"));
  assert.ok(res.items.slice(4).every((i) => i.source === "openfoodfacts-us"));
});

test("R3: enabled: false with usEnabled: true sends pl=0&us=1 to a working BFF", async () => {
  const usItem: FoodItem = {
    id: "off-0894700010045",
    name: "Chobani Greek Yogurt",
    barcode: "0894700010045",
    source: "openfoodfacts-us",
    per100g: { kcal: 59, protein: 10, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = () => ({
    body: {
      query: "chobani",
      items: [usItem],
      sources: { localCount: 0, remoteCount: 1, remoteStatus: "ok" },
    },
  });

  const res = await lib.searchRemotePolishFoods("chobani", { enabled: false, usEnabled: true, limit: 15 });
  assert.equal(res.status, "ok");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "http://bff.test/api/foods/search?q=chobani&limit=15&pl=0&us=1");
  assert.deepEqual(
    res.items.map((i) => i.id),
    [usItem.id],
  );
});

test("R7: direct barcode lookup falls back to us.openfoodfacts.org when pl.openfoodfacts.org returns HTTP 503", async () => {
  const upc = "894700010045";
  respond = (url) => {
    if (url.startsWith("http://bff.test")) return { status: 503, body: {} };
    if (url.startsWith("https://pl.openfoodfacts.org")) return { status: 503, body: {} };
    if (url.startsWith(`https://us.openfoodfacts.org/api/v2/product/${upc}.json`)) {
      return {
        body: {
          status: 1,
          product: {
            code: upc,
            product_name: "Chobani Flip",
            brands: "Chobani",
            countries: "en:united-states",
            serving_quantity: 128,
            nutriments: { "energy-kcal_100g": 120, proteins_100g: 7, fat_100g: 3, carbohydrates_100g: 16 },
          },
        },
      };
    }
    return { status: 404, body: {} };
  };

  const res = await lib.lookupBarcodePolish(upc, { usEnabled: true });
  assert.equal(res.status, "ok");
  assert.equal(res.item?.source, "openfoodfacts-us");
  assert.equal(res.item?.name, "Chobani Flip");
  assert.ok(requests.some((r) => r.url.startsWith(`https://pl.openfoodfacts.org/api/v2/product/${upc}.json`)));
  assert.ok(requests.some((r) => r.url.startsWith(`https://us.openfoodfacts.org/api/v2/product/${upc}.json`)));
});

test("R2 (native + BFF): server Polish hits do not consume US reserved slots when device SQLite fills limit", async () => {
  platform.OS = "android";
  const makeFood = (id: string, barcode: string, source: "openfoodfacts-pl" | "openfoodfacts-us"): FoodItem => ({
    id,
    name: `Food ${id}`,
    barcode,
    source,
    per100g: { kcal: 60, protein: 10, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  });

  // Device SQLite returns 6 Polish items (fills limit = 6).
  sqliteSearchHits = Array.from({ length: 6 }, (_, i) =>
    makeFood(`off-local-${i}`, `590000000100${i}`, "openfoodfacts-pl"),
  );

  // BFF (e.g. without a local mirror) returns 4 different Polish items + 2 US items.
  respond = () => ({
    body: {
      query: "skyr",
      items: [
        ...Array.from({ length: 4 }, (_, i) => makeFood(`off-bff-pl-${i}`, `590000000200${i}`, "openfoodfacts-pl")),
        makeFood("off-bff-us-0", "0894700010001", "openfoodfacts-us"),
        makeFood("off-bff-us-1", "0894700010002", "openfoodfacts-us"),
      ],
      sources: { localCount: 0, remoteCount: 6, remoteStatus: "ok" },
    },
  });

  // limit = 6 -> bffReserve = 2 -> 4 local Polish hits + 2 US hits (not crowded out by off-bff-pl-*).
  const res = await lib.searchRemotePolishFoods("skyr", { enabled: true, usEnabled: true, limit: 6 });
  assert.equal(res.status, "ok");
  assert.equal(res.items.length, 6);
  const plHits = res.items.filter((i) => i.source === "openfoodfacts-pl");
  const usHits = res.items.filter((i) => i.source === "openfoodfacts-us");
  assert.equal(plHits.length, 4);
  assert.equal(usHits.length, 2);
  assert.deepEqual(
    usHits.map((i) => i.id),
    ["off-bff-us-0", "off-bff-us-1"],
  );
});

test("fatSecretEnabled keys search cache separately, passes &fs=1 to BFF, and preserves fatsecret items", async () => {
  const fsItem: FoodItem = {
    id: "fs-12345",
    name: "Big Mac",
    brand: "McDonald's",
    source: "fatsecret",
    per100g: { kcal: 257, protein: 12, fat: 14, carbs: 21 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = (url) => ({
    body: {
      query: "skyr",
      items: url.includes("&fs=1") ? [SKYR, fsItem] : [SKYR],
      sources: { localCount: 0, remoteCount: url.includes("&fs=1") ? 2 : 1, remoteStatus: "ok" },
    },
  });

  const withoutFs = await lib.searchRemotePolishFoods("skyr", { enabled: true, fatSecretEnabled: false });
  assert.deepEqual(
    withoutFs.items.map((i) => i.id),
    [SKYR.id],
  );
  assert.equal(requests[0]?.url.includes("&fs=1"), false);

  const withFs = await lib.searchRemotePolishFoods("skyr", { enabled: true, fatSecretEnabled: true });
  assert.equal(requests.length, 2);
  assert.equal(requests[1]?.url.includes("&fs=1"), true);
  assert.deepEqual(
    withFs.items.map((i) => i.id),
    [SKYR.id, fsItem.id],
  );
});

test("fatSecretEnabled on native does not short-circuit on SQLite hits and reserves slots for FatSecret (and US when both on)", async () => {
  platform.OS = "android";
  const makeFood = (
    id: string,
    barcode: string | undefined,
    source: "openfoodfacts-pl" | "openfoodfacts-us" | "fatsecret",
  ): FoodItem => ({
    id,
    name: `Food ${id}`,
    ...(barcode ? { barcode } : {}),
    source,
    per100g: { kcal: 60, protein: 10, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  });

  sqliteSearchHits = Array.from({ length: 6 }, (_, i) =>
    makeFood(`off-local-${i}`, `590000000100${i}`, "openfoodfacts-pl"),
  );

  respond = () => ({
    body: {
      query: "skyr",
      items: [
        makeFood("off-bff-us-0", "0894700010001", "openfoodfacts-us"),
        makeFood("off-bff-us-1", "0894700010002", "openfoodfacts-us"),
        makeFood("fs-1", undefined, "fatsecret"),
        makeFood("fs-2", undefined, "fatsecret"),
      ],
      sources: { localCount: 0, remoteCount: 4, remoteStatus: "ok" },
    },
  });

  // FatSecret only (usEnabled: false): limit = 6 -> reserve 2 slots for FatSecret after 4 local PL hits.
  const fsOnly = await lib.searchRemotePolishFoods("skyr", {
    enabled: true,
    usEnabled: false,
    fatSecretEnabled: true,
    limit: 6,
  });
  assert.equal(fsOnly.status, "ok");
  assert.equal(fsOnly.items.length, 6);
  assert.equal(fsOnly.items.filter((i) => i.source === "openfoodfacts-pl").length, 4);
  assert.deepEqual(
    fsOnly.items.filter((i) => i.source === "fatsecret").map((i) => i.id),
    ["fs-1", "fs-2"],
  );

  // Both US and FatSecret enabled: limit = 6 -> 4 PL + 1 US + 1 FatSecret, ordered PL -> US -> FatSecret.
  const both = await lib.searchRemotePolishFoods("skyr", {
    enabled: true,
    usEnabled: true,
    fatSecretEnabled: true,
    limit: 6,
  });
  assert.equal(both.status, "ok");
  assert.deepEqual(
    both.items.map((i) => i.source),
    ["openfoodfacts-pl", "openfoodfacts-pl", "openfoodfacts-pl", "openfoodfacts-pl", "openfoodfacts-us", "fatsecret"],
  );
});

test("FatSecret is strictly BFF-only: sends pl=0&fs=1 when PL/US are off and returns degraded without direct FatSecret calls if BFF fails", async () => {
  const fsItem: FoodItem = {
    id: "fs-99",
    name: "Chipotle Bowl",
    source: "fatsecret",
    per100g: { kcal: 150, protein: 10, fat: 5, carbs: 16 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };
  respond = () => ({
    body: {
      query: "chipotle",
      items: [fsItem],
      sources: { localCount: 0, remoteCount: 1, remoteStatus: "ok" },
    },
  });

  const okRes = await lib.searchRemotePolishFoods("chipotle", {
    enabled: false,
    usEnabled: false,
    fatSecretEnabled: true,
    limit: 15,
  });
  assert.equal(okRes.status, "ok");
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "http://bff.test/api/foods/search?q=chipotle&limit=15&pl=0&fs=1");
  assert.deepEqual(
    okRes.items.map((i) => i.id),
    ["fs-99"],
  );

  // When BFF fails, returns degraded with zero direct FatSecret or OFF network calls.
  requests = [];
  lib.clearFoodSearchCaches();
  respond = () => ({ status: 503, body: {} });

  const degradedSearch = await lib.searchRemotePolishFoods("chipotle", {
    enabled: false,
    usEnabled: false,
    fatSecretEnabled: true,
    limit: 15,
  });
  assert.equal(degradedSearch.status, "degraded");
  assert.deepEqual(degradedSearch.items, []);
  assert.equal(requests.length, 1);
  assert.ok(requests[0]?.url.startsWith("http://bff.test/api/foods/search"));
  assert.equal(
    requests.some((r) => r.url.includes("fatsecret") || r.url.includes("openfoodfacts")),
    false,
  );
});

test("lookupBarcodePolish keys cache by fatSecretEnabled, passes fs=1 to BFF, and stays BFF-only for FatSecret", async () => {
  const code = "0041303001234";
  const fsBarcodeItem: FoodItem = {
    id: "fs-777",
    name: "FatSecret Barcode Food",
    barcode: code,
    source: "fatsecret",
    per100g: { kcal: 120, protein: 8, fat: 4, carbs: 12 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  };

  respond = (url) => ({
    body: {
      barcode: code,
      item: url.includes("fs=1") ? fsBarcodeItem : null,
      remoteStatus: "ok",
    },
  });

  const withoutFs = await lib.lookupBarcodePolish(code, { fatSecretEnabled: false });
  assert.equal(withoutFs.status, "ok");
  assert.equal(withoutFs.item, null);

  // Enabling fatSecretEnabled must not reuse the cached miss and must pass ?fs=1.
  const withFs = await lib.lookupBarcodePolish(code, { fatSecretEnabled: true });
  assert.equal(withFs.status, "ok");
  assert.equal(withFs.item?.id, "fs-777");
  assert.equal(requests[1]?.url, `http://bff.test/api/foods/barcode/${code}?fs=1`);

  // With PL and US off + FatSecret on, failing BFF returns degraded with zero direct OFF/FatSecret calls.
  requests = [];
  lib.clearFoodSearchCaches();
  respond = () => ({ status: 503, body: {} });
  const fsOnlyFailed = await lib.lookupBarcodePolish(code, {
    onlineEnabled: false,
    usEnabled: false,
    fatSecretEnabled: true,
  });
  assert.equal(fsOnlyFailed.status, "degraded");
  assert.equal(fsOnlyFailed.item, null);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, `http://bff.test/api/foods/barcode/${code}?pl=0&fs=1`);
});

test("L2: duplicate BFF FatSecret/US hits do not shrink merged native SQLite results below limit", async () => {
  platform.OS = "android";
  const makeFood = (
    id: string,
    barcode: string | undefined,
    source: "openfoodfacts-pl" | "openfoodfacts-us" | "fatsecret",
  ): FoodItem => ({
    id,
    name: `Food ${id}`,
    ...(barcode ? { barcode } : {}),
    source,
    per100g: { kcal: 60, protein: 10, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
  });

  sqliteSearchHits = Array.from({ length: 6 }, (_, i) =>
    makeFood(`off-local-${i}`, `590000000100${i}`, "openfoodfacts-pl"),
  );

  // FatSecret returns items that duplicate local SQLite hits by ID and barcode; US has 2 unique items.
  respond = () => ({
    body: {
      query: "skyr",
      items: [
        makeFood("off-bff-us-0", "0894700010001", "openfoodfacts-us"),
        makeFood("off-bff-us-1", "0894700010002", "openfoodfacts-us"),
        makeFood("off-local-0", "5900000001000", "fatsecret"),
        makeFood("fs-dup-barcode", "5900000001001", "fatsecret"),
      ],
      sources: { localCount: 0, remoteCount: 4, remoteStatus: "ok" },
    },
  });

  const res = await lib.searchRemotePolishFoods("skyr", {
    enabled: true,
    usEnabled: true,
    fatSecretEnabled: true,
    limit: 6,
  });
  assert.equal(res.status, "ok");
  assert.equal(res.items.length, 6);
  assert.equal(res.items.filter((i) => i.source === "openfoodfacts-pl").length, 4);
  assert.deepEqual(
    res.items.filter((i) => i.source === "openfoodfacts-us").map((i) => i.id),
    ["off-bff-us-0", "off-bff-us-1"],
  );
  assert.equal(res.items.filter((i) => i.source === "fatsecret").length, 0);
});

test("L6: native SQLite hits are returned with degraded status when FatSecret is enabled and BFF is unreachable", async () => {
  platform.OS = "android";
  sqliteSearchHits = [
    {
      ...SKYR,
      barcode: "5900000000001",
    },
  ];
  respond = () => ({ status: 503, body: {} });

  // PL online enabled + FatSecret enabled, BFF fails -> SQLite hits returned cleanly, status degraded, no direct FatSecret/OFF calls.
  const withPl = await lib.searchRemotePolishFoods("skyr", {
    enabled: true,
    usEnabled: false,
    fatSecretEnabled: true,
    limit: 15,
  });
  assert.equal(withPl.status, "degraded");
  assert.deepEqual(
    withPl.items.map((i) => i.id),
    [SKYR.id],
  );
  assert.equal(requests.length, 1);
  assert.ok(requests[0]?.url.startsWith("http://bff.test/api/foods/search"));
  assert.equal(
    requests.some((r) => r.url.includes("fatsecret") || r.url.includes("openfoodfacts")),
    false,
  );

  // PL/US online disabled + FatSecret enabled, BFF fails -> SQLite hits still returned cleanly with degraded status.
  requests = [];
  lib.clearFoodSearchCaches();
  const fsOnly = await lib.searchRemotePolishFoods("skyr", {
    enabled: false,
    usEnabled: false,
    fatSecretEnabled: true,
    limit: 15,
  });
  assert.equal(fsOnly.status, "degraded");
  assert.deepEqual(
    fsOnly.items.map((i) => i.id),
    [SKYR.id],
  );
  assert.equal(requests.length, 1);
  assert.ok(requests[0]?.url.startsWith("http://bff.test/api/foods/search"));
  assert.equal(
    requests.some((r) => r.url.includes("fatsecret") || r.url.includes("openfoodfacts")),
    false,
  );
});
