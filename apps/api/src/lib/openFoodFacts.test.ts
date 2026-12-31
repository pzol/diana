import { OFF_BARCODE_FIELDS, OFF_SEARCH_FIELDS } from "@diana/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { upsertCuratedFood } from "./curatedFoodsDb";
import { clearFoodCaches, lookupPolishBarcode, mapOffProductToFoodItem, searchPolishFoods } from "./openFoodFacts";
import { createSyncDbClient } from "./syncDb";

describe("Open Food Facts Poland adapter", () => {
  beforeEach(() => {
    clearFoodCaches();
  });

  it("maps Polish OFF products with kcal, macros, and serving quantity", () => {
    const item = mapOffProductToFoodItem({
      code: "5900512320105",
      product_name_pl: "Skyr naturalny",
      brands: "Piątnica, OSM Piątnica",
      serving_size: "150 g",
      nutriments: {
        "energy-kcal_100g": 64,
        "proteins_100g": 12,
        "fat_100g": 0,
        "carbohydrates_100g": 4.1,
      },
    });
    expect(item).not.toBeNull();
    expect(item?.id).toBe("off-5900512320105");
    expect(item?.brand).toBe("Piątnica");
    expect(item?.per100g).toEqual({ kcal: 64, protein: 12, fat: 0, carbs: 4.1 });
    expect(item?.servings).toHaveLength(2);
    expect(item?.defaultServingId).toBe("porcja");
  });

  it("merges local Polish staples with remote OFF PL hits and caches remote search", async () => {
    let calls = 0;
    const stubFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          products: [
            {
              code: "5900512999999",
              product_name_pl: "Twaróg półtłusty Mlekovita",
              brands: "Mlekovita",
              nutriments: {
                "energy-kcal_100g": 135,
                "proteins_100g": 18.5,
                "fat_100g": 4.8,
                "carbohydrates_100g": 3.5,
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const first = await searchPolishFoods("twarog", { fetchImpl: stubFetch, now: 1000, skipCurated: true });
    expect(first.sources.remoteStatus).toBe("ok");
    expect(first.sources.localCount).toBeGreaterThanOrEqual(3);
    // Local staples come first; the remote hit follows them.
    expect(first.items.findIndex((i) => i.id === "off-5900512999999")).toBe(first.sources.localCount);
    expect(calls).toBe(1);

    const second = await searchPolishFoods("twarog", { fetchImpl: stubFetch, now: 2000, skipCurated: true });
    expect(second.sources.remoteStatus).toBe("ok");
    expect(calls).toBe(1);
  });

  it("degrades gracefully to local Polish staples when OFF PL fails", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("network down");
    };
    const res = await searchPolishFoods("pierogi", { fetchImpl: failingFetch, skipCurated: true });
    expect(res.sources.remoteStatus).toBe("degraded");
    expect(res.items.some((i) => i.id === "pl-pierogi-ruskie")).toBe(true);
  });

  it("looks up Polish EAN barcode and caches result", async () => {
    let calls = 0;
    const stubFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          status: 1,
          product: {
            code: "5900512320105",
            product_name_pl: "Serek wiejski",
            brands: "Piątnica",
            serving_quantity: 200,
            nutriments: {
              "energy-kcal_100g": 97,
              "proteins_100g": 11,
              "fat_100g": 5,
              "carbohydrates_100g": 2,
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const first = await lookupPolishBarcode("5900512320105", { fetchImpl: stubFetch, now: 1000, skipCurated: true });
    expect(first.item?.name).toBe("Serek wiejski");
    expect(first.remoteStatus).toBe("ok");
    expect(calls).toBe(1);

    const second = await lookupPolishBarcode("5900512320105", { fetchImpl: stubFetch, now: 2000, skipCurated: true });
    expect(second.item?.name).toBe("Serek wiejski");
    expect(calls).toBe(1);
  });

  it("treats Open Food Facts HTTP 404 barcode lookup as not-found (ok), not degraded", async () => {
    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ code: "5905555", status: 0, status_verbose: "product not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });

    const res = await lookupPolishBarcode("5905555", { fetchImpl: notFoundFetch, now: 1000, skipCurated: true });
    expect(res.item).toBeNull();
    expect(res.remoteStatus).toBe("ok");
  });

  describe("in-flight request coalescing", () => {
    const product = {
      code: "5900512999999",
      product_name_pl: "Skyr testowy",
      nutriments: { "energy-kcal_100g": 64 },
    };

    function deferredFetch() {
      const state = { calls: 0, status: 200, reject: false };
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const fetchImpl: typeof fetch = async () => {
        state.calls += 1;
        await gate;
        if (state.reject) throw new Error("network down");
        return new Response(JSON.stringify({ hits: [product], status: 1, product }), { status: state.status });
      };
      return { state, fetchImpl, release };
    }

    const lookups = [
      {
        name: "searchPolishFoods",
        run: async (options: { fetchImpl: typeof fetch; now?: number; timeoutMs?: number }) =>
          (await searchPolishFoods("skyr", { ...options, skipCurated: true })).sources.remoteStatus,
      },
      {
        name: "lookupPolishBarcode",
        run: async (options: { fetchImpl: typeof fetch; now?: number; timeoutMs?: number }) =>
          (await lookupPolishBarcode("5900512999999", { ...options, skipCurated: true })).remoteStatus,
      },
    ];

    describe.each(lookups)("$name", ({ run }) => {
      it("shares one upstream fetch between concurrent identical calls", async () => {
        const { state, fetchImpl, release } = deferredFetch();
        const pending = Promise.all(Array.from({ length: 5 }, () => run({ fetchImpl })));
        release();
        expect(await pending).toEqual(Array(5).fill("ok"));
        expect(state.calls).toBe(1);
      });

      it.each([
        { failure: "rejected fetch", reject: true, status: 200 },
        { failure: "HTTP 503", reject: false, status: 503 },
      ])("cleans up after a $failure so the next call retries", async ({ reject, status }) => {
        const { state, fetchImpl, release } = deferredFetch();
        Object.assign(state, { reject, status });
        const pending = Promise.all(Array.from({ length: 5 }, () => run({ fetchImpl })));
        release();
        expect(await pending).toEqual(Array(5).fill("degraded"));
        expect(state.calls).toBe(1);

        Object.assign(state, { reject: false, status: 200 });
        expect(await run({ fetchImpl })).toBe("ok");
        expect(state.calls).toBe(2);
      });

      it("does not share between different fetch implementations, timeouts or injected clocks", async () => {
        const a = deferredFetch();
        const b = deferredFetch();
        const pending = Promise.all([
          run({ fetchImpl: a.fetchImpl }),
          run({ fetchImpl: b.fetchImpl }),
          run({ fetchImpl: b.fetchImpl, timeoutMs: 1000 }),
          run({ fetchImpl: b.fetchImpl, now: 1000 }),
        ]);
        a.release();
        b.release();
        await pending;
        expect(a.state.calls).toBe(1);
        expect(b.state.calls).toBe(3);
      });

      it("forgets in-flight requests when the caches are cleared", async () => {
        const { state, fetchImpl, release } = deferredFetch();
        const first = run({ fetchImpl });
        clearFoodCaches();
        const second = run({ fetchImpl });
        release();
        await Promise.all([first, second]);
        expect(state.calls).toBe(2);
      });
    });

    it("keeps each caller's own query and limit when a search is shared", async () => {
      const { state, fetchImpl, release } = deferredFetch();
      const pending = Promise.all([
        searchPolishFoods("SKYR", { fetchImpl, limit: 1, skipCurated: true }),
        searchPolishFoods("skyr", { fetchImpl, limit: 25, skipCurated: true }),
      ]);
      release();
      const [narrow, wide] = await pending;
      expect(state.calls).toBe(1);
      expect(narrow.query).toBe("SKYR");
      expect(narrow.items).toHaveLength(1);
      expect(wide.query).toBe("skyr");
      expect(wide.items.some((item) => item.id === "off-5900512999999")).toBe(true);
    });
  });

  describe("curated_foods SQL overlay precedence", () => {
    it("ranks curated foods ahead of staples and OFF hits and suppresses duplicate OFF items", async () => {
      const client = createSyncDbClient(":memory:");
      try {
        await upsertCuratedFood(client, {
          id: "diana-pomelo",
          name: "Pomelo",
          category: "Owoce",
          barcode: "5900000111222",
          per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6 },
        });
        // Override an existing bundled staple by id
        await upsertCuratedFood(client, {
          id: "pl-pierogi-ruskie",
          name: "Pierogi ruskie (curated)",
          category: "Dania gotowe",
          per100g: { kcal: 170, protein: 6, fat: 5, carbs: 25 },
        });

        const stubFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              hits: [
                {
                  code: "5900000111222",
                  product_name_pl: "Pomelo OFF duplicate",
                  nutriments: { "energy-kcal_100g": 99, "proteins_100g": 1, "fat_100g": 1, "carbohydrates_100g": 20 },
                },
                {
                  code: "5900000999888",
                  product_name_pl: "Pomelo w syropie",
                  nutriments: { "energy-kcal_100g": 75, "proteins_100g": 0.5, "fat_100g": 0, "carbohydrates_100g": 18 },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        const pomeloRes = await searchPolishFoods("pomelo", {
          curatedClient: client,
          fetchImpl: stubFetch,
          now: 1000,
        });
        expect(pomeloRes.items[0]?.id).toBe("diana-pomelo");
        expect(pomeloRes.items.some((i) => i.id === "off-5900000111222")).toBe(false);
        expect(pomeloRes.items.some((i) => i.id === "off-5900000999888")).toBe(true);

        const pierogiRes = await searchPolishFoods("pierogi", {
          curatedClient: client,
          fetchImpl: stubFetch,
          now: 1000,
        });
        const pierogiMatches = pierogiRes.items.filter((i) => i.id === "pl-pierogi-ruskie");
        expect(pierogiMatches).toHaveLength(1);
        expect(pierogiMatches[0]?.name).toBe("Pierogi ruskie (curated)");
      } finally {
        client.close();
      }
    });

    it("returns curated barcode hit before hitting live OFF", async () => {
      const client = createSyncDbClient(":memory:");
      try {
        await upsertCuratedFood(client, {
          id: "diana-skyr-fix",
          name: "Skyr poprawiony",
          barcode: "5900512320105",
          per100g: { kcal: 64, protein: 12, fat: 0, carbs: 4.1 },
        });

        let fetchCalls = 0;
        const stubFetch: typeof fetch = async () => {
          fetchCalls += 1;
          throw new Error("should not call OFF when curated barcode matches");
        };

        const res = await lookupPolishBarcode("5900512320105", {
          curatedClient: client,
          fetchImpl: stubFetch,
          now: 1000,
        });
        expect(res.remoteStatus).toBe("ok");
        expect(res.item?.id).toBe("diana-skyr-fix");
        expect(fetchCalls).toBe(0);
      } finally {
        client.close();
      }
    });

    it("suppresses overridden staple when renamed and searched under the old staple name", async () => {
      const client = createSyncDbClient(":memory:");
      try {
        await upsertCuratedFood(client, {
          id: "pl-pierogi-ruskie",
          name: "Ruskie domowe",
          category: "Dania gotowe",
          per100g: { kcal: 170, protein: 6, fat: 5, carbs: 25 },
        });

        const emptyFetch: typeof fetch = async () =>
          new Response(JSON.stringify({ hits: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });

        const res = await searchPolishFoods("pierogi", {
          curatedClient: client,
          fetchImpl: emptyFetch,
          now: 1000,
        });
        expect(res.items.some((i) => i.id === "pl-pierogi-ruskie")).toBe(false);
      } finally {
        client.close();
      }
    });

    it("suppresses bad OFF row by barcode even when searched under the old OFF name", async () => {
      const client = createSyncDbClient(":memory:");
      try {
        await upsertCuratedFood(client, {
          id: "diana-skyr-fix",
          name: "Skyr waniliowy poprawiony",
          barcode: "5900512320105",
          per100g: { kcal: 70, protein: 11, fat: 0.2, carbs: 6 },
        });

        const stubFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              hits: [
                {
                  code: "5900512320105",
                  product_name_pl: "Błędny serek wiejski",
                  nutriments: { "energy-kcal_100g": 500, "proteins_100g": 1, "fat_100g": 50, "carbohydrates_100g": 10 },
                },
                {
                  code: "5900512320999",
                  product_name_pl: "Serek wiejski inny",
                  nutriments: { "energy-kcal_100g": 97, "proteins_100g": 11, "fat_100g": 5, "carbohydrates_100g": 2 },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        const res = await searchPolishFoods("serek wiejski", {
          curatedClient: client,
          fetchImpl: stubFetch,
          now: 1000,
        });
        expect(res.items.some((i) => i.id === "off-5900512320105")).toBe(false);
        expect(res.items.some((i) => i.id === "off-5900512320999")).toBe(true);
      } finally {
        client.close();
      }
    });
  });

  describe("Open Food Facts US opt-in (includeUs)", () => {
    it("makes zero US requests when includeUs is false or omitted", async () => {
      const requestedQueries: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        requestedQueries.push(url.searchParams.get("q") ?? "");
        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512320105",
                product_name_pl: "Skyr naturalny",
                brands: "Piątnica",
                countries: "en:poland",
                nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await searchPolishFoods("skyr", { fetchImpl: stubFetch, now: 1000, skipCurated: true });
      expect(res.sources.remoteStatus).toBe("ok");
      expect(requestedQueries).toHaveLength(1);
      expect(requestedQueries[0]).not.toContain('countries:"en:united-states"');
    });

    it("queries US-scoped Search-a-licious, merges/dedupes after Polish hits, and isolates PL cache", async () => {
      const requestedQueries: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        const q = url.searchParams.get("q") ?? "";
        requestedQueries.push(q);

        if (q.includes('countries:"en:united-states"')) {
          return new Response(
            JSON.stringify({
              hits: [
                // Duplicate barcode of a Polish hit (with different English name) — should be deduped
                {
                  code: "0894700010045",
                  product_name: "Greek Yogurt Plain (US duplicate)",
                  brands: "Shared Brand",
                  countries: "en:united-states",
                  nutriments: { "energy-kcal_100g": 59, "proteins_100g": 10, "fat_100g": 0, "carbohydrates_100g": 3.6 },
                },
                {
                  code: "0894700010052",
                  product_name: "Chobani Zero Sugar",
                  brands: "Chobani",
                  countries: "en:united-states",
                  serving_size: "150 g",
                  nutriments: {
                    "energy-kcal_100g": 40,
                    "proteins_100g": 7.3,
                    "fat_100g": 0,
                    "carbohydrates_100g": 3.3,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "894700010045",
                product_name_pl: "Jogurt grecki (PL)",
                brands: "Shared Brand",
                countries: "en:poland",
                nutriments: { "energy-kcal_100g": 59, "proteins_100g": 10, "fat_100g": 0, "carbohydrates_100g": 3.6 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const withUs = await searchPolishFoods("chobani", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includeUs: true,
      });
      expect(withUs.sources.remoteStatus).toBe("ok");
      expect(requestedQueries).toHaveLength(2);
      expect(requestedQueries.some((q) => q.includes('countries:"en:united-states"'))).toBe(true);
      expect(requestedQueries.some((q) => !q.includes('countries:"en:united-states"'))).toBe(true);

      // Polish hit ranked before US hit, and 12/13-digit barcode duplicate suppressed
      expect(withUs.items.map((item) => item.id)).toEqual(["off-894700010045", "off-0894700010052"]);
      expect(withUs.items[0]?.source).toBe("openfoodfacts-pl");
      expect(withUs.items[1]?.source).toBe("openfoodfacts-us");
      expect(withUs.items[1]?.defaultServingId).toBe("serving");

      // Subsequent PL-only search uses cached PL results and does not leak US hits
      const plOnly = await searchPolishFoods("chobani", {
        fetchImpl: stubFetch,
        now: 2000,
        skipCurated: true,
        includeUs: false,
      });
      expect(requestedQueries).toHaveLength(2);
      expect(plOnly.items.map((item) => item.id)).toEqual(["off-894700010045"]);
      expect(plOnly.items.some((item) => item.source === "openfoodfacts-us")).toBe(false);
    });

    it("still returns Polish hits with remoteStatus degraded when US search fails", async () => {
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        const q = url.searchParams.get("q") ?? "";
        if (q.includes('countries:"en:united-states"')) {
          return new Response("upstream error", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512320105",
                product_name_pl: "Skyr naturalny",
                brands: "Piątnica",
                countries: "en:poland",
                nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await searchPolishFoods("skyr", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includeUs: true,
      });
      expect(res.sources.remoteStatus).toBe("degraded");
      expect(res.items.some((item) => item.id === "off-5900512320105")).toBe(true);
    });

    it("reclassifies US-only products from PL search as openfoodfacts-us and reserves slots for US hits", async () => {
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        const q = url.searchParams.get("q") ?? "";
        if (q.includes('countries:"en:united-states"')) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  code: "0894700010099",
                  product_name: "US Skyr Vanilla",
                  brands: "Siggi's",
                  countries: ["en:united-states"],
                  serving_size: "150 g",
                  nutriments: { "energy-kcal_100g": 70, "proteins_100g": 10, "fat_100g": 0, "carbohydrates_100g": 7 },
                },
                {
                  code: "0894700010100",
                  product_name: "US Skyr Strawberry",
                  brands: "Siggi's",
                  countries: ["en:united-states"],
                  serving_size: "150 g",
                  nutriments: { "energy-kcal_100g": 72, "proteins_100g": 10, "fat_100g": 0, "carbohydrates_100g": 8 },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        // PL query returns 6 Polish hits + 1 US-only product (e.g. Chobani with en:united-states)
        const polishHits = Array.from({ length: 6 }, (_, i) => ({
          code: `590051200000${i}`,
          product_name_pl: `Skyr polski ${i}`,
          brands: `Marka ${i}`,
          countries: ["en:poland"],
          nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
        }));
        const usOnlyInPl = {
          code: "0894700010088",
          product_name: "Chobani Skyr",
          brands: "Chobani",
          countries: ["en:united-states"],
          serving_size: "150 g",
          nutriments: { "energy-kcal_100g": 60, "proteins_100g": 11, "fat_100g": 0, "carbohydrates_100g": 4 },
        };
        return new Response(JSON.stringify({ hits: [...polishHits, usOnlyInPl] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      // limit=6 -> secondaryReserve = Math.min(5, Math.floor(6 / 3)) = 2
      const res = await searchPolishFoods("xyzskyr", {
        fetchImpl: stubFetch,
        now: 1000,
        limit: 6,
        skipCurated: true,
        includeUs: true,
      });
      expect(res.sources.remoteStatus).toBe("ok");
      expect(res.items).toHaveLength(6);

      const plItems = res.items.filter((i) => i.source === "openfoodfacts-pl");
      const usItems = res.items.filter((i) => i.source === "openfoodfacts-us");
      expect(plItems).toHaveLength(4);
      expect(usItems).toHaveLength(2);
      // Polish hits come first, followed by US hits (including reclassified US-only hit from PL query)
      expect(res.items.slice(0, 4).every((i) => i.source === "openfoodfacts-pl")).toBe(true);
      expect(res.items.slice(4).every((i) => i.source === "openfoodfacts-us")).toBe(true);
      expect(usItems[0]?.id).toBe("off-0894700010088");
      expect(usItems[0]?.defaultServingId).toBe("serving");
    });

    it("skips PL remote search and barcode lookup when includePl is false and includeUs is true", async () => {
      const requestedUrls: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://search.openfoodfacts.org/")) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  code: "0894700010052",
                  product_name: "Fairlife Milk",
                  brands: "Fairlife",
                  countries: ["en:united-states"],
                  nutriments: {
                    "energy-kcal_100g": 50,
                    "proteins_100g": 5.4,
                    "fat_100g": 1.9,
                    "carbohydrates_100g": 2.5,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            status: 1,
            product: {
              code: "0894700010052",
              product_name: "Fairlife Milk",
              brands: "Fairlife",
              countries: ["en:united-states"],
              serving_quantity: 240,
              nutriments: { "energy-kcal_100g": 50, "proteins_100g": 5.4, "fat_100g": 1.9, "carbohydrates_100g": 2.5 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const searchRes = await searchPolishFoods("fairlife", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includePl: false,
        includeUs: true,
      });
      expect(searchRes.sources.remoteStatus).toBe("ok");
      expect(searchRes.items.map((i) => i.id)).toEqual(["off-0894700010052"]);
      expect(requestedUrls).toHaveLength(1);
      expect(new URL(requestedUrls[0]!).searchParams.get("q")).toContain('countries:"en:united-states"');

      const barcodeRes = await lookupPolishBarcode("0894700010052", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includePl: false,
        includeUs: true,
      });
      expect(barcodeRes.remoteStatus).toBe("ok");
      expect(barcodeRes.item?.source).toBe("openfoodfacts-us");
      expect(requestedUrls).toHaveLength(2);
      expect(requestedUrls[1]).toContain("https://us.openfoodfacts.org/");
    });

    it("reclassifies US-only barcode returned by pl.openfoodfacts.org according to includeUs", async () => {
      let calls = 0;
      const stubFetch: typeof fetch = async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            status: 1,
            product: {
              code: "0894700010052",
              product_name: "Chobani Greek Yogurt",
              brands: "Chobani",
              countries: ["en:united-states"],
              serving_quantity: 150,
              nutriments: {
                "energy-kcal_100g": 59,
                "proteins_100g": 10,
                "fat_100g": 0,
                "carbohydrates_100g": 3.6,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const withUs = await lookupPolishBarcode("0894700010052", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includeUs: true,
      });
      expect(withUs.remoteStatus).toBe("ok");
      expect(withUs.item?.source).toBe("openfoodfacts-us");
      expect(withUs.item?.defaultServingId).toBe("serving");
      expect(calls).toBe(1);

      const withoutUs = await lookupPolishBarcode("0894700010052", {
        fetchImpl: stubFetch,
        now: 2000,
        skipCurated: true,
        includeUs: false,
      });
      expect(withoutUs.remoteStatus).toBe("ok");
      expect(withoutUs.item?.source).toBe("openfoodfacts-pl");
      expect(withoutUs.item?.defaultServingId).toBe("porcja");
      expect(calls).toBe(1);
    });

    it("falls back to us.openfoodfacts.org on PL barcode 404 miss and is not hidden by cached PL miss", async () => {
      const requestedUrls: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://pl.openfoodfacts.org/")) {
          return new Response(JSON.stringify({ status: 0 }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        // Simulate UPC-A 12-digit missing on US, 0-prefixed EAN-13 found on US
        if (url.includes("/product/894700010052.json")) {
          return new Response(JSON.stringify({ status: 0 }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/product/0894700010052.json")) {
          return new Response(
            JSON.stringify({
              status: 1,
              product: {
                code: "0894700010052",
                product_name: "Chobani Greek Yogurt",
                brands: "Chobani",
                serving_quantity: 150,
                nutriments: {
                  "energy-kcal_100g": 59,
                  "proteins_100g": 10,
                  "fat_100g": 0,
                  "carbohydrates_100g": 3.6,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("unexpected", { status: 500 });
      };

      // First: PL-only lookup caches a PL miss without calling US
      const plMiss = await lookupPolishBarcode("894700010052", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includeUs: false,
      });
      expect(plMiss.remoteStatus).toBe("ok");
      expect(plMiss.item).toBeNull();
      expect(requestedUrls).toHaveLength(1);
      expect(requestedUrls[0]).toContain("https://pl.openfoodfacts.org/");

      // Second: includeUs: true reuses cached PL miss, then falls back to us.openfoodfacts.org with UPC/EAN candidates
      const usHit = await lookupPolishBarcode("894700010052", {
        fetchImpl: stubFetch,
        now: 2000,
        skipCurated: true,
        includeUs: true,
      });
      expect(usHit.remoteStatus).toBe("ok");
      expect(usHit.item?.id).toBe("off-0894700010052");
      expect(usHit.item?.name).toBe("Chobani Greek Yogurt");
      expect(usHit.item?.source).toBe("openfoodfacts-us");
      expect(requestedUrls.filter((u) => u.startsWith("https://pl.openfoodfacts.org/"))).toHaveLength(1);
      expect(requestedUrls.filter((u) => u.startsWith("https://us.openfoodfacts.org/"))).toHaveLength(2);

      // Third: subsequent includeUs: true hits US cache with zero extra requests
      const usCached = await lookupPolishBarcode("894700010052", {
        fetchImpl: stubFetch,
        now: 3000,
        skipCurated: true,
        includeUs: true,
      });
      expect(usCached.item?.id).toBe("off-0894700010052");
      expect(requestedUrls).toHaveLength(3);

      // Fourth: subsequent includeUs: false still sees the PL miss, not the US hit
      const plAgain = await lookupPolishBarcode("894700010052", {
        fetchImpl: stubFetch,
        now: 4000,
        skipCurated: true,
        includeUs: false,
      });
      expect(plAgain.item).toBeNull();
      expect(requestedUrls).toHaveLength(3);
    });
  });

  describe("FatSecret opt-in (includeFatSecret)", () => {
    const fsEnv = {
      FATSECRET_CLIENT_ID: "fs-id",
      FATSECRET_CLIENT_SECRET: "fs-secret",
      FATSECRET_SCOPE: "basic premier",
    };

    const fsBarcodeEnv = {
      FATSECRET_CLIENT_ID: "fs-id",
      FATSECRET_CLIENT_SECRET: "fs-secret",
      FATSECRET_SCOPE: "basic barcode",
    };

    it("makes zero FatSecret requests when includeFatSecret is false or omitted", async () => {
      const requestedUrls: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512320105",
                product_name_pl: "Skyr naturalny",
                brands: "Piątnica",
                countries: "en:poland",
                nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await searchPolishFoods("skyr", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        fatSecretEnv: fsEnv,
      });
      expect(res.sources.remoteStatus).toBe("ok");
      expect(requestedUrls.some((u) => u.includes("fatsecret.com"))).toBe(false);
    });

    it("merges FatSecret hits after PL and US hits with reserved secondary slots", async () => {
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return new Response(JSON.stringify({ access_token: "fs-tok", expires_in: 3600 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/foods/search/v3")) {
          return new Response(
            JSON.stringify({
              foods_search: {
                results: {
                  food: [
                    {
                      food_id: "701",
                      food_name: "FatSecret Chicken 1",
                      servings: {
                        serving: {
                          serving_id: "7011",
                          serving_description: "100 g",
                          metric_serving_amount: "100",
                          metric_serving_unit: "g",
                          calories: "165",
                          protein: "31",
                          fat: "3.6",
                          carbohydrate: "0",
                        },
                      },
                    },
                    {
                      food_id: "702",
                      food_name: "FatSecret Chicken 2",
                      servings: {
                        serving: {
                          serving_id: "7021",
                          serving_description: "100 g",
                          metric_serving_amount: "100",
                          metric_serving_unit: "g",
                          calories: "180",
                          protein: "28",
                          fat: "6",
                          carbohydrate: "1",
                        },
                      },
                    },
                  ],
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        const q = new URL(url).searchParams.get("q") ?? "";
        if (q.includes('countries:"en:united-states"')) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  code: "0894700010099",
                  product_name: "US Chicken Breast",
                  brands: "Tyson",
                  countries: ["en:united-states"],
                  nutriments: {
                    "energy-kcal_100g": 120,
                    "proteins_100g": 23,
                    "fat_100g": 2.5,
                    "carbohydrates_100g": 0,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        const plHits = Array.from({ length: 6 }, (_, i) => ({
          code: `590051210000${i}`,
          product_name_pl: `Kurczak polski ${i}`,
          brands: `Marka ${i}`,
          countries: ["en:poland"],
          nutriments: { "energy-kcal_100g": 110, "proteins_100g": 22, "fat_100g": 2, "carbohydrates_100g": 0 },
        }));
        return new Response(JSON.stringify({ hits: plHits }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      };

      const res = await searchPolishFoods("xyzchicken", {
        fetchImpl: stubFetch,
        now: 1000,
        limit: 6,
        skipCurated: true,
        includePl: true,
        includeUs: true,
        includeFatSecret: true,
        fatSecretEnv: fsEnv,
      });

      expect(res.sources.remoteStatus).toBe("ok");
      expect(res.items).toHaveLength(6);
      const sources = res.items.map((item) => item.source);
      const firstUsIdx = sources.indexOf("openfoodfacts-us");
      const firstFsIdx = sources.indexOf("fatsecret");
      expect(firstUsIdx).toBeGreaterThan(0);
      expect(firstFsIdx).toBeGreaterThan(firstUsIdx);
      expect(sources.filter((s) => s === "fatsecret")).toHaveLength(2);
    });

    it("handles unconfigured and failing FatSecret status accurately", async () => {
      const okPlFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes("fatsecret.com")) {
          return new Response("down", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512320105",
                product_name_pl: "Skyr naturalny",
                brands: "Piątnica",
                countries: ["en:poland"],
                nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      // Unconfigured FatSecret alongside healthy PL -> remains "ok"
      const plWithUnconfiguredFs = await searchPolishFoods("skyr", {
        fetchImpl: okPlFetch,
        now: 1000,
        skipCurated: true,
        includePl: true,
        includeFatSecret: true,
        fatSecretEnv: {},
      });
      expect(plWithUnconfiguredFs.sources.remoteStatus).toBe("ok");
      expect(plWithUnconfiguredFs.items.some((i) => i.id === "off-5900512320105")).toBe(true);

      // Unconfigured FatSecret as the ONLY enabled online source -> "degraded"
      const fsOnlyUnconfigured = await searchPolishFoods("skyr", {
        fetchImpl: okPlFetch,
        now: 2000,
        skipCurated: true,
        includePl: false,
        includeUs: false,
        includeFatSecret: true,
        fatSecretEnv: {},
      });
      expect(fsOnlyUnconfigured.sources.remoteStatus).toBe("degraded");

      // Configured FatSecret upstream failure alongside PL -> "degraded"
      const plWithFailingFs = await searchPolishFoods("skyr", {
        fetchImpl: okPlFetch,
        now: 3000,
        skipCurated: true,
        includePl: true,
        includeFatSecret: true,
        fatSecretEnv: fsEnv,
      });
      expect(plWithFailingFs.sources.remoteStatus).toBe("degraded");
      expect(plWithFailingFs.items.some((i) => i.id === "off-5900512320105")).toBe(true);
    });

    it("falls back to FatSecret barcode when barcode scope is enabled, and does not downgrade PL ok when skipped", async () => {
      const requestedUrls: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://pl.openfoodfacts.org/")) {
          return new Response(JSON.stringify({ status: 0 }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return new Response(JSON.stringify({ access_token: "fs-bc-tok", expires_in: 3600 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/food/barcode/find-by-id/v3")) {
          return new Response(
            JSON.stringify({
              food: {
                food_id: "8800",
                food_name: "FatSecret Granola",
                brand_name: "Nature Valley",
                servings: {
                  serving: {
                    serving_id: "88001",
                    serving_description: "1 bar",
                    metric_serving_amount: "42",
                    metric_serving_unit: "g",
                    calories: "190",
                    protein: "3",
                    fat: "7",
                    carbohydrate: "29",
                  },
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("unexpected", { status: 500 });
      };

      // Basic tier (no barcode scope): PL misses cleanly (ok), FatSecret skips -> overall stays "ok"
      const skippedRes = await lookupPolishBarcode("5900123456789", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includePl: true,
        includeFatSecret: true,
        fatSecretEnv: fsEnv,
      });
      expect(skippedRes.item).toBeNull();
      expect(skippedRes.remoteStatus).toBe("ok");
      expect(requestedUrls.some((u) => u.includes("fatsecret.com"))).toBe(false);

      // With barcode scope enabled: falls back to FatSecret v3 directly and returns mapped item
      const hitRes = await lookupPolishBarcode("5900123456789", {
        fetchImpl: stubFetch,
        now: 2000,
        skipCurated: true,
        includePl: true,
        includeFatSecret: true,
        fatSecretEnv: fsBarcodeEnv,
      });
      expect(hitRes.remoteStatus).toBe("ok");
      expect(hitRes.item?.id).toBe("fs-8800");
      expect(hitRes.item?.source).toBe("fatsecret");
      expect(hitRes.item?.barcode).toBe("5900123456789");
      expect(requestedUrls.some((u) => u.includes("/rest/food/v4"))).toBe(false);
    });

    it("preserves PL results when FatSecret returns malformed JSON or exceeds overall deadline", async () => {
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return new Response("null", { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512320105",
                product_name_pl: "Skyr naturalny",
                brands: "Piątnica",
                countries: ["en:poland"],
                nutriments: { "energy-kcal_100g": 64, "proteins_100g": 12, "fat_100g": 0, "carbohydrates_100g": 4.1 },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await searchPolishFoods("skyr", {
        fetchImpl: stubFetch,
        timeoutMs: 20,
        now: 1000,
        skipCurated: true,
        includePl: true,
        includeFatSecret: true,
        fatSecretEnv: fsEnv,
      });
      expect(res.sources.remoteStatus).toBe("degraded");
      expect(res.items.some((i) => i.id === "off-5900512320105")).toBe(true);
    });
  });

  describe("Open Food Facts health metadata propagation", () => {
    it("requests health fields and preserves classified health metadata in PL and US live search", async () => {
      const requestedFields: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        requestedFields.push(url.searchParams.get("fields") ?? "");
        const q = url.searchParams.get("q") ?? "";

        if (q.includes('countries:"en:united-states"')) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  code: "0894700099901",
                  product_name: "US Protein Bar",
                  brands: "Quest",
                  countries: ["en:united-states"],
                  nova_group: 3,
                  allergens_tags: ["en:soybeans"],
                  traces_tags: ["en:peanuts"],
                  nutriments: {
                    "energy-kcal_100g": 330,
                    "proteins_100g": 33,
                    "fat_100g": 12,
                    "carbohydrates_100g": 28,
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(
          JSON.stringify({
            hits: [
              {
                code: "5900512888801",
                product_name_pl: "Sos pomidorowy z czosnkiem",
                brands: "Pudliszki",
                countries: ["en:poland"],
                nova_group: 4,
                allergens_tags: ["en:milk", "en:gluten"],
                traces_tags: ["en:nuts"],
                ingredients_text_pl: "Pomidory, mąka pszenna, mleko, czosnek, cebula",
                nutriments: {
                  "energy-kcal_100g": 82,
                  "proteins_100g": 2.1,
                  "fat_100g": 1.8,
                  "carbohydrates_100g": 13.5,
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await searchPolishFoods("xyzhealthsauce", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includePl: true,
        includeUs: true,
      });

      expect(res.sources.remoteStatus).toBe("ok");
      expect(requestedFields).toHaveLength(2);
      for (const fields of requestedFields) {
        expect(fields).toBe(OFF_SEARCH_FIELDS);
        expect(fields).toContain("nova_group");
        expect(fields).toContain("allergens_tags");
        expect(fields).toContain("traces_tags");
        expect(fields).toContain("ingredients_text_pl");
        expect(fields).toContain("ingredients_text");
      }

      const plItem = res.items.find((item) => item.id === "off-5900512888801");
      expect(plItem).toBeDefined();
      expect(plItem?.novaGroup).toBe(4);
      expect(plItem?.allergens).toEqual(["gluten", "dairy", "lactose"]);
      expect(plItem?.traces).toEqual(["tree-nuts"]);
      expect(plItem?.dietaryTags).toEqual(
        expect.arrayContaining(["fodmap-onion-garlic", "fodmap-wheat", "fodmap-lactose"]),
      );
      expect(plItem?.ingredientMetadataSource).toBe("off-tags");

      const usItem = res.items.find((item) => item.id === "off-0894700099901");
      expect(usItem).toBeDefined();
      expect(usItem?.novaGroup).toBe(3);
      expect(usItem?.allergens).toEqual(["soy"]);
      expect(usItem?.traces).toEqual(["peanuts"]);
      expect(usItem?.ingredientMetadataSource).toBe("off-tags");
    });

    it("requests health fields and preserves classified health metadata in PL and US barcode lookups", async () => {
      const requestedFields: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = new URL(String(input));
        requestedFields.push(url.searchParams.get("fields") ?? "");

        if (url.href.includes("/product/5900512888802.json")) {
          return new Response(
            JSON.stringify({
              status: 1,
              product: {
                code: "5900512888802",
                product_name_pl: "Makaron pszenny jajeczny",
                brands: "Lubella",
                countries: ["en:poland"],
                nova_group: 3,
                allergens_tags: ["en:gluten", "en:eggs"],
                traces_tags: ["en:soybeans"],
                ingredients_text_pl: "Mąka z pszenicy durum, jaja",
                nutriments: {
                  "energy-kcal_100g": 360,
                  "proteins_100g": 13,
                  "fat_100g": 2.5,
                  "carbohydrates_100g": 70,
                },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        if (url.href.startsWith("https://pl.openfoodfacts.org/")) {
          return new Response(JSON.stringify({ status: 0 }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(
          JSON.stringify({
            status: 1,
            product: {
              code: "0894700099902",
              product_name: "US Almond Butter",
              brands: "Justin's",
              countries: ["en:united-states"],
              nova_group: 3,
              allergens_tags: ["en:almonds"],
              traces_tags: ["en:peanuts"],
              nutriments: {
                "energy-kcal_100g": 625,
                "proteins_100g": 21,
                "fat_100g": 55,
                "carbohydrates_100g": 19,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const plRes = await lookupPolishBarcode("5900512888802", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
      });
      expect(plRes.remoteStatus).toBe("ok");
      expect(plRes.item?.novaGroup).toBe(3);
      expect(plRes.item?.allergens).toEqual(["gluten", "eggs"]);
      expect(plRes.item?.traces).toEqual(["soy"]);
      expect(plRes.item?.dietaryTags).toContain("fodmap-wheat");
      expect(plRes.item?.ingredientMetadataSource).toBe("off-tags");

      const usRes = await lookupPolishBarcode("0894700099902", {
        fetchImpl: stubFetch,
        now: 1000,
        skipCurated: true,
        includeUs: true,
      });
      expect(usRes.remoteStatus).toBe("ok");
      expect(usRes.item?.source).toBe("openfoodfacts-us");
      expect(usRes.item?.novaGroup).toBe(3);
      expect(usRes.item?.allergens).toEqual(["tree-nuts"]);
      expect(usRes.item?.traces).toEqual(["peanuts"]);
      expect(usRes.item?.ingredientMetadataSource).toBe("off-tags");

      expect(requestedFields.length).toBeGreaterThanOrEqual(2);
      for (const fields of requestedFields) {
        expect(fields).toBe(OFF_BARCODE_FIELDS);
      }
    });
  });
});
