import { beforeEach, describe, expect, it } from "vitest";
import {
  clearFatSecretCaches,
  isFatSecretConfigured,
  lookupFatSecretBarcode,
  searchFatSecretFoods,
  type FatSecretEnv,
} from "./fatSecret";

const BASIC_ENV: FatSecretEnv = {
  FATSECRET_CLIENT_ID: "test-client-id",
  FATSECRET_CLIENT_SECRET: "test-client-secret",
};

const PREMIER_LOC_ENV: FatSecretEnv = {
  FATSECRET_CLIENT_ID: "test-client-id",
  FATSECRET_CLIENT_SECRET: "test-client-secret",
  FATSECRET_SCOPE: "basic premier localization",
  FATSECRET_REGION: "PL",
  FATSECRET_LANGUAGE: "pl",
};

const BARCODE_ENV: FatSecretEnv = {
  FATSECRET_CLIENT_ID: "test-client-id",
  FATSECRET_CLIENT_SECRET: "test-client-secret",
  FATSECRET_SCOPE: "basic barcode",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("FatSecret Platform API client", () => {
  beforeEach(() => {
    clearFatSecretCaches();
  });

  describe("isFatSecretConfigured", () => {
    it("returns false when client ID or secret is missing or blank", () => {
      expect(isFatSecretConfigured({})).toBe(false);
      expect(isFatSecretConfigured({ FATSECRET_CLIENT_ID: "id" })).toBe(false);
      expect(isFatSecretConfigured({ FATSECRET_CLIENT_SECRET: "secret" })).toBe(false);
      expect(isFatSecretConfigured({ FATSECRET_CLIENT_ID: "  ", FATSECRET_CLIENT_SECRET: "secret" })).toBe(false);
    });

    it("returns true when both client ID and secret are provided", () => {
      expect(isFatSecretConfigured(BASIC_ENV)).toBe(true);
    });
  });

  describe("OAuth 2.0 token acquisition, caching & coalescing", () => {
    it("exchanges Basic credentials for a bearer token, caches until 60s before expiry, and refreshes after", async () => {
      const tokenRequests: Array<{ auth: string | null; body: string }> = [];
      let tokenCounter = 0;

      const stubFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          tokenCounter += 1;
          const headers = new Headers(init?.headers);
          tokenRequests.push({
            auth: headers.get("Authorization"),
            body: String(init?.body ?? ""),
          });
          return jsonResponse({
            access_token: `tok-${tokenCounter}`,
            expires_in: 300,
            token_type: "Bearer",
          });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/foods/search/v3")) {
          return jsonResponse({ foods_search: { results: { food: [] } } });
        }
        return jsonResponse({}, 404);
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };

      // T=1000: acquires tok-1 (expiresAt = 1000 + (300 - 60) * 1000 = 241000)
      await searchFatSecretFoods("chicken", { fetchImpl: stubFetch, now: 1000, env });
      expect(tokenRequests).toHaveLength(1);
      const expectedBasic = `Basic ${Buffer.from("test-client-id:test-client-secret").toString("base64")}`;
      expect(tokenRequests[0]?.auth).toBe(expectedBasic);
      expect(tokenRequests[0]?.body).toBe("grant_type=client_credentials&scope=premier");

      // T=200000: still before expiry, reuses tok-1 for a different query
      await searchFatSecretFoods("salmon", { fetchImpl: stubFetch, now: 200_000, env });
      expect(tokenRequests).toHaveLength(1);

      // T=241000: at expiry boundary, refreshes to tok-2
      await searchFatSecretFoods("beef", { fetchImpl: stubFetch, now: 241_000, env });
      expect(tokenRequests).toHaveLength(2);
    });

    it("coalesces concurrent token requests and never caches failed token responses", async () => {
      let tokenCalls = 0;
      let shouldFail = true;
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });

      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          tokenCalls += 1;
          await gate;
          if (shouldFail) return jsonResponse({ error: "invalid_client" }, 401);
          return jsonResponse({ access_token: "fresh-tok", expires_in: 3600 });
        }
        return jsonResponse({ foods_search: { results: { food: [] } } });
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const failedBatch = Promise.all([
        searchFatSecretFoods("apple", { fetchImpl: stubFetch, env }),
        searchFatSecretFoods("banana", { fetchImpl: stubFetch, env }),
        searchFatSecretFoods("cherry", { fetchImpl: stubFetch, env }),
      ]);
      release();
      const failedResults = await failedBatch;
      expect(tokenCalls).toBe(1);
      expect(failedResults.every((r) => r.remoteStatus === "degraded")).toBe(true);

      // Next call retries token acquisition because failed token was not cached
      shouldFail = false;
      const ok = await searchFatSecretFoods("orange", { fetchImpl: stubFetch, env });
      expect(tokenCalls).toBe(2);
      expect(ok.remoteStatus).toBe("ok");
    });

    it("invalidates cached token and retries once on HTTP 401 without looping", async () => {
      let tokenCalls = 0;
      let apiCalls = 0;

      const stubFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          tokenCalls += 1;
          return jsonResponse({ access_token: `tok-${tokenCalls}`, expires_in: 3600 });
        }
        apiCalls += 1;
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth === "Bearer tok-1") {
          return new Response("Unauthorized", { status: 401 });
        }
        return jsonResponse({
          foods_search: {
            results: {
              food: {
                food_id: "101",
                food_name: "Greek Yogurt",
                servings: {
                  serving: {
                    serving_id: "1",
                    serving_description: "100 g",
                    metric_serving_amount: "100",
                    metric_serving_unit: "g",
                    calories: "59",
                    protein: "10",
                    fat: "0",
                    carbohydrate: "3.6",
                  },
                },
              },
            },
          },
        });
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const res = await searchFatSecretFoods("yogurt", { fetchImpl: stubFetch, now: 1000, env });
      expect(res.remoteStatus).toBe("ok");
      expect(res.items).toHaveLength(1);
      expect(tokenCalls).toBe(2);
      expect(apiCalls).toBe(2);

      // Verify persistent 401 does not infinite-loop
      let always401ApiCalls = 0;
      const always401Fetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bad-tok", expires_in: 3600 });
        }
        always401ApiCalls += 1;
        return new Response("Unauthorized", { status: 401 });
      };
      const degraded = await searchFatSecretFoods("milk", { fetchImpl: always401Fetch, now: 2000, env });
      expect(degraded.remoteStatus).toBe("degraded");
      expect(always401ApiCalls).toBe(2);
    });

    it("invalidates cached token and retries once on FatSecret JSON error code 13", async () => {
      let tokenCalls = 0;
      let apiCalls = 0;

      const stubFetch: typeof fetch = async (input, init) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          tokenCalls += 1;
          return jsonResponse({ access_token: `tok-${tokenCalls}`, expires_in: 3600 });
        }
        apiCalls += 1;
        const auth = new Headers(init?.headers).get("Authorization");
        if (auth === "Bearer tok-1") {
          return jsonResponse({ error: { code: 13, message: "Invalid token" } });
        }
        return jsonResponse({
          foods_search: {
            results: {
              food: {
                food_id: "131",
                food_name: "Cottage Cheese",
                servings: {
                  serving: {
                    serving_id: "1311",
                    serving_description: "100 g",
                    metric_serving_amount: "100",
                    metric_serving_unit: "g",
                    calories: "98",
                    protein: "11",
                    fat: "4.3",
                    carbohydrate: "3.4",
                  },
                },
              },
            },
          },
        });
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const res = await searchFatSecretFoods("cottage", { fetchImpl: stubFetch, now: 1000, env });
      expect(res.remoteStatus).toBe("ok");
      expect(res.items.map((i) => i.id)).toEqual(["fs-131"]);
      expect(tokenCalls).toBe(2);
      expect(apiCalls).toBe(2);
    });
  });

  describe("searchFatSecretFoods", () => {
    it("skips with zero HTTP calls when unconfigured or query is too short", async () => {
      let calls = 0;
      const stubFetch: typeof fetch = async () => {
        calls += 1;
        return jsonResponse({});
      };

      expect(await searchFatSecretFoods("chicken", { fetchImpl: stubFetch, env: {} })).toEqual({
        items: [],
        remoteStatus: "skipped",
      });
      expect(await searchFatSecretFoods("a", { fetchImpl: stubFetch, env: BASIC_ENV })).toEqual({
        items: [],
        remoteStatus: "skipped",
      });
      expect(calls).toBe(0);
    });

    it("uses foods.search + parallel food.get.v4 hydration on basic scope with fallback to summary", async () => {
      const requestedUrls: string[] = [];
      let detailCallsFor10 = 0;

      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "basic-tok", expires_in: 3600 });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/server.api")) {
          return jsonResponse({
            foods: {
              food: [
                {
                  food_id: "10",
                  food_name: "Grilled Chicken Breast",
                  food_description: "Per 100g - Calories: 165kcal | Fat: 3.60g | Carbs: 0.00g | Protein: 31.00g",
                },
                {
                  food_id: "20",
                  food_name: "Protein Bar",
                  brand_name: "Quest",
                  food_description: "Per 60g - Calories: 190kcal | Fat: 8.00g | Carbs: 21.00g | Protein: 21.00g",
                },
              ],
            },
          });
        }
        if (url.includes("food_id=10")) {
          detailCallsFor10 += 1;
          return jsonResponse({
            food: {
              food_id: "10",
              food_name: "Grilled Chicken Breast",
              servings: {
                serving: {
                  serving_id: "1001",
                  serving_description: "1 breast",
                  metric_serving_amount: "150",
                  metric_serving_unit: "g",
                  calories: "248",
                  protein: "46.5",
                  fat: "5.4",
                  carbohydrate: "0",
                  fiber: "0",
                  sodium: "110",
                },
              },
            },
          });
        }
        if (url.includes("food_id=20")) {
          // Simulate individual food.get.v4 failure -> should fall back to summary
          return new Response("upstream error", { status: 503 });
        }
        return jsonResponse({}, 404);
      };

      const res = await searchFatSecretFoods("chicken", {
        fetchImpl: stubFetch,
        now: 1000,
        limit: 5,
        env: BASIC_ENV,
      });

      expect(res.remoteStatus).toBe("ok");
      expect(res.items).toHaveLength(2);
      expect(res.items[0]?.id).toBe("fs-10");
      expect(res.items[0]?.source).toBe("fatsecret");
      expect(res.items[0]?.servings.some((s) => s.id === "fs-1001" && s.grams === 150)).toBe(true);
      // Fallback item mapped from summary description (60g -> per100g)
      expect(res.items[1]?.id).toBe("fs-20");
      expect(res.items[1]?.brand).toBe("Quest");
      expect(res.items[1]?.per100g.kcal).toBe(317);

      // Search cache hit: zero extra calls for same query
      const cachedRes = await searchFatSecretFoods("CHICKEN", {
        fetchImpl: stubFetch,
        now: 2000,
        limit: 5,
        env: BASIC_ENV,
      });
      expect(cachedRes.items).toHaveLength(2);
      expect(detailCallsFor10).toBe(1);

      // Another query returning food_id=10 hits the 30-min food detail cache
      const res2 = await searchFatSecretFoods("breast", {
        fetchImpl: stubFetch,
        now: 3000,
        limit: 1,
        env: BASIC_ENV,
      });
      expect(res2.items[0]?.id).toBe("fs-10");
      expect(detailCallsFor10).toBe(1);
    });

    it("uses foods/search/v3 on premier scope and includes region/language only when localization scope is set", async () => {
      const requestedUrls: string[] = [];

      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "prem-tok", expires_in: 3600 });
        }
        return jsonResponse({
          foods_search: {
            results: {
              food: {
                food_id: "505",
                food_name: "Skyr Naturalny",
                brand_name: "Piątnica",
                servings: {
                  serving: [
                    {
                      serving_id: "5051",
                      serving_description: "1 cup",
                      metric_serving_amount: "150",
                      metric_serving_unit: "g",
                      calories: "96",
                      protein: "18",
                      fat: "0",
                      carbohydrate: "6.2",
                    },
                  ],
                },
              },
            },
          },
        });
      };

      const withLoc = await searchFatSecretFoods("skyr", {
        fetchImpl: stubFetch,
        now: 1000,
        env: PREMIER_LOC_ENV,
      });
      expect(withLoc.remoteStatus).toBe("ok");
      expect(withLoc.items).toHaveLength(1);
      expect(withLoc.items[0]?.id).toBe("fs-505");

      const locSearchUrl = new URL(requestedUrls.find((u) => u.includes("/foods/search/v3"))!);
      expect(locSearchUrl.searchParams.get("region")).toBe("PL");
      expect(locSearchUrl.searchParams.get("language")).toBe("pl");

      // Without localization scope, region/language must NOT be sent even if env vars are present
      const noLocEnv: FatSecretEnv = {
        ...PREMIER_LOC_ENV,
        FATSECRET_SCOPE: "premier",
      };
      await searchFatSecretFoods("skyr", { fetchImpl: stubFetch, now: 2000, env: noLocEnv });
      const searchUrls = requestedUrls.filter((u) => u.includes("/foods/search/v3")).map((u) => new URL(u));
      expect(searchUrls).toHaveLength(2);
      expect(searchUrls[1]?.searchParams.get("region")).toBeNull();
      expect(searchUrls[1]?.searchParams.get("language")).toBeNull();
    });

    it("detects HTTP 200 FatSecret JSON error payloads and treats them as degraded without caching", async () => {
      let searchCalls = 0;
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "tok", expires_in: 3600 });
        }
        searchCalls += 1;
        if (searchCalls === 1) {
          return jsonResponse({ error: { code: 21, message: "Invalid IP address" } }, 200);
        }
        return jsonResponse({ foods_search: { results: { food: [] } } }, 200);
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const first = await searchFatSecretFoods("oats", { fetchImpl: stubFetch, now: 1000, env });
      expect(first).toEqual({ items: [], remoteStatus: "degraded" });

      // Not cached, so next call succeeds
      const second = await searchFatSecretFoods("oats", { fetchImpl: stubFetch, now: 2000, env });
      expect(second).toEqual({ items: [], remoteStatus: "ok" });
      expect(searchCalls).toBe(2);
    });

    it("returns degraded and does not cache when all food.get.v4 hydrations fail on non-metric summaries", async () => {
      let failDetail = true;
      let searchCalls = 0;

      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "basic-tok", expires_in: 3600 });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/server.api")) {
          searchCalls += 1;
          return jsonResponse({
            foods: {
              food: [
                {
                  food_id: "404",
                  food_name: "Mystery Wrap",
                  food_description: "Per 1 wrap - Calories: 320kcal | Fat: 10.00g | Carbs: 40.00g | Protein: 16.00g",
                },
              ],
            },
          });
        }
        if (url.includes("food_id=404")) {
          if (failDetail) return new Response("upstream down", { status: 503 });
          return jsonResponse({
            food: {
              food_id: "404",
              food_name: "Mystery Wrap",
              servings: {
                serving: {
                  serving_id: "4041",
                  serving_description: "1 wrap",
                  metric_serving_amount: "160",
                  metric_serving_unit: "g",
                  calories: "320",
                  protein: "16",
                  fat: "10",
                  carbohydrate: "40",
                },
              },
            },
          });
        }
        return jsonResponse({}, 404);
      };

      const first = await searchFatSecretFoods("wrap", { fetchImpl: stubFetch, now: 1000, env: BASIC_ENV });
      expect(first).toEqual({ items: [], remoteStatus: "degraded" });

      // Failed hydration must not have been cached -> retry succeeds
      failDetail = false;
      const second = await searchFatSecretFoods("wrap", { fetchImpl: stubFetch, now: 2000, env: BASIC_ENV });
      expect(second.remoteStatus).toBe("ok");
      expect(second.items.map((i) => i.id)).toEqual(["fs-404"]);
      expect(searchCalls).toBe(2);
    });

    it("handles null JSON bodies and null elements in food arrays without throwing", async () => {
      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };

      const nullBodyFetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "tok", expires_in: 3600 });
        }
        return jsonResponse(null);
      };
      const degraded = await searchFatSecretFoods("nullbody", { fetchImpl: nullBodyFetch, now: 1000, env });
      expect(degraded).toEqual({ items: [], remoteStatus: "degraded" });

      const nullElementFetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "tok", expires_in: 3600 });
        }
        return jsonResponse({
          foods_search: {
            results: {
              food: [
                null,
                "bad-element",
                {
                  food_id: "77",
                  food_name: "Valid Apple",
                  servings: {
                    serving: {
                      serving_id: "771",
                      serving_description: "100 g",
                      metric_serving_amount: "100",
                      metric_serving_unit: "g",
                      calories: "52",
                      protein: "0.3",
                      fat: "0.2",
                      carbohydrate: "14",
                    },
                  },
                },
              ],
            },
          },
        });
      };
      const filtered = await searchFatSecretFoods("nullelem", { fetchImpl: nullElementFetch, now: 2000, env });
      expect(filtered.remoteStatus).toBe("ok");
      expect(filtered.items.map((i) => i.id)).toEqual(["fs-77"]);
    });

    it("does not collide premier search cache across different effective limits", async () => {
      const seenMaxResults: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "prem-tok", expires_in: 3600 });
        }
        const maxResults = new URL(url).searchParams.get("max_results") ?? "0";
        seenMaxResults.push(maxResults);
        const count = Number(maxResults);
        return jsonResponse({
          foods_search: {
            results: {
              food: Array.from({ length: count }, (_, idx) => ({
                food_id: String(idx + 1),
                food_name: `Rice ${idx + 1}`,
                servings: {
                  serving: {
                    serving_id: `${idx + 1}0`,
                    serving_description: "100 g",
                    metric_serving_amount: "100",
                    metric_serving_unit: "g",
                    calories: "130",
                    protein: "2.7",
                    fat: "0.3",
                    carbohydrate: "28",
                  },
                },
              })),
            },
          },
        });
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const narrow = await searchFatSecretFoods("rice", { fetchImpl: stubFetch, now: 1000, limit: 20, env });
      const wide = await searchFatSecretFoods("rice", { fetchImpl: stubFetch, now: 2000, limit: 35, env });
      expect(narrow.items).toHaveLength(20);
      expect(wide.items).toHaveLength(35);
      expect(seenMaxResults).toEqual(["20", "35"]);
    });

    it("enforces an overall deadline across token + search steps", async () => {
      let searchCalls = 0;
      const slowTokenFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return jsonResponse({ access_token: "slow-tok", expires_in: 3600 });
        }
        searchCalls += 1;
        return jsonResponse({ foods_search: { results: { food: [] } } });
      };

      const env: FatSecretEnv = { ...BASIC_ENV, FATSECRET_SCOPE: "premier" };
      const res = await searchFatSecretFoods("deadline", {
        fetchImpl: slowTokenFetch,
        timeoutMs: 15,
        now: 1000,
        env,
      });
      expect(res).toEqual({ items: [], remoteStatus: "degraded" });
      expect(searchCalls).toBe(0);
    });

    it("enforces FATSECRET_DAILY_CALL_BUDGET and resets on UTC date rollover", async () => {
      let httpCalls = 0;
      const stubFetch: typeof fetch = async (input) => {
        httpCalls += 1;
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "budget-tok", expires_in: 86_400 });
        }
        return jsonResponse({ foods_search: { results: { food: [] } } });
      };

      const env: FatSecretEnv = {
        ...BASIC_ENV,
        FATSECRET_SCOPE: "premier",
        FATSECRET_DAILY_CALL_BUDGET: "2",
      };
      const day1 = Date.UTC(2026, 4, 1, 10, 0, 0);
      const day2 = Date.UTC(2026, 4, 2, 10, 0, 0);

      // Call 1 uses token (1) + search (2) = 2 calls -> ok
      const first = await searchFatSecretFoods("budget-a", { fetchImpl: stubFetch, now: day1, env });
      expect(first.remoteStatus).toBe("ok");
      expect(httpCalls).toBe(2);

      // Call 2 on same UTC day exceeds budget -> degraded with zero extra HTTP calls
      const capped = await searchFatSecretFoods("budget-b", { fetchImpl: stubFetch, now: day1 + 1000, env });
      expect(capped).toEqual({ items: [], remoteStatus: "degraded" });
      expect(httpCalls).toBe(2);

      // Next UTC day resets budget -> token refreshes (expired by 60s margin) + search succeeds
      const nextDay = await searchFatSecretFoods("budget-c", { fetchImpl: stubFetch, now: day2, env });
      expect(nextDay.remoteStatus).toBe("ok");
      expect(httpCalls).toBe(4);
    });
  });

  describe("lookupFatSecretBarcode", () => {
    it("skips with zero HTTP calls when unconfigured or barcode scope is absent", async () => {
      let calls = 0;
      const stubFetch: typeof fetch = async () => {
        calls += 1;
        return jsonResponse({});
      };

      expect(await lookupFatSecretBarcode("0894700010052", { fetchImpl: stubFetch, env: {} })).toEqual({
        item: null,
        remoteStatus: "skipped",
      });
      expect(await lookupFatSecretBarcode("0894700010052", { fetchImpl: stubFetch, env: BASIC_ENV })).toEqual({
        item: null,
        remoteStatus: "skipped",
      });
      expect(calls).toBe(0);
    });

    it("pads UPC to GTIN-13, maps v3 { food } directly without extra food.get.v4 call, and caches result", async () => {
      const requestedUrls: string[] = [];

      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bc-tok", expires_in: 3600 });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/food/barcode/find-by-id/v3")) {
          return jsonResponse({
            food: {
              food_id: "9988",
              food_name: "Kind Almond Bar",
              brand_name: "KIND",
              servings: {
                serving: {
                  serving_id: "99881",
                  serving_description: "1 bar",
                  metric_serving_amount: "40",
                  metric_serving_unit: "g",
                  calories: "200",
                  protein: "6",
                  fat: "15",
                  carbohydrate: "16",
                  fiber: "7",
                  sugar: "5",
                },
              },
            },
          });
        }
        return jsonResponse({}, 404);
      };

      // 12-digit UPC-A should be padded to 13 digits
      const res = await lookupFatSecretBarcode("894700010052", {
        fetchImpl: stubFetch,
        now: 1000,
        env: BARCODE_ENV,
      });
      expect(res.remoteStatus).toBe("ok");
      expect(res.item?.id).toBe("fs-9988");
      expect(res.item?.source).toBe("fatsecret");
      expect(res.item?.barcode).toBe("894700010052");
      expect(requestedUrls.some((u) => u.includes("/rest/food/v4"))).toBe(false);

      const barcodeUrl = new URL(requestedUrls.find((u) => u.includes("/barcode/find-by-id/v3"))!);
      expect(barcodeUrl.searchParams.get("barcode")).toBe("0894700010052");

      // Second call uses barcode cache (zero extra HTTP calls)
      const callCountBefore = requestedUrls.length;
      const cached = await lookupFatSecretBarcode("0894700010052", {
        fetchImpl: stubFetch,
        now: 2000,
        env: BARCODE_ENV,
      });
      expect(cached.item?.id).toBe("fs-9988");
      expect(requestedUrls).toHaveLength(callCountBefore);
    });

    it("falls back to food.get.v4 when barcode endpoint returns food_id instead of food", async () => {
      const requestedUrls: string[] = [];
      const stubFetch: typeof fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bc-tok", expires_in: 3600 });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/food/barcode/find-by-id/v3")) {
          return jsonResponse({ food_id: { value: "9989" } });
        }
        if (url.startsWith("https://platform.fatsecret.com/rest/food/v4")) {
          return jsonResponse({
            food: {
              food_id: "9989",
              food_name: "Legacy Barcode Bar",
              servings: {
                serving: {
                  serving_id: "99891",
                  serving_description: "1 bar",
                  metric_serving_amount: "50",
                  metric_serving_unit: "g",
                  calories: "210",
                  protein: "10",
                  fat: "8",
                  carbohydrate: "24",
                },
              },
            },
          });
        }
        return jsonResponse({}, 404);
      };

      const res = await lookupFatSecretBarcode("5900111222333", {
        fetchImpl: stubFetch,
        now: 1000,
        env: BARCODE_ENV,
      });
      expect(res.remoteStatus).toBe("ok");
      expect(res.item?.id).toBe("fs-9989");
      expect(requestedUrls.some((u) => u.includes("/rest/food/v4"))).toBe(true);
    });

    it("treats error code 211 and food_id 0 as cached not-found (ok), and other errors as degraded", async () => {
      let code211Calls = 0;
      const code211Fetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bc-tok", expires_in: 3600 });
        }
        code211Calls += 1;
        return jsonResponse({ error: { code: 211, message: "No food item detected" } });
      };

      const miss211 = await lookupFatSecretBarcode("5900000000211", {
        fetchImpl: code211Fetch,
        now: 1000,
        env: BARCODE_ENV,
      });
      expect(miss211).toEqual({ item: null, remoteStatus: "ok" });
      expect(code211Calls).toBe(1);

      // Cached miss -> zero extra HTTP calls
      const cached211 = await lookupFatSecretBarcode("5900000000211", {
        fetchImpl: code211Fetch,
        now: 2000,
        env: BARCODE_ENV,
      });
      expect(cached211).toEqual({ item: null, remoteStatus: "ok" });
      expect(code211Calls).toBe(1);

      const notFoundFetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bc-tok", expires_in: 3600 });
        }
        return jsonResponse({ food_id: { value: "0" } });
      };

      const miss = await lookupFatSecretBarcode("5900000000001", {
        fetchImpl: notFoundFetch,
        now: 1000,
        env: BARCODE_ENV,
      });
      expect(miss).toEqual({ item: null, remoteStatus: "ok" });

      const errorFetch: typeof fetch = async (input) => {
        if (String(input) === "https://oauth.fatsecret.com/connect/token") {
          return jsonResponse({ access_token: "bc-tok", expires_in: 3600 });
        }
        return jsonResponse({ error: { code: 12, message: "Invalid scope" } });
      };

      const degraded = await lookupFatSecretBarcode("5900000000002", {
        fetchImpl: errorFetch,
        now: 1000,
        env: BARCODE_ENV,
      });
      expect(degraded).toEqual({ item: null, remoteStatus: "degraded" });
    });
  });
});
