import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AiFoodClientError,
  fetchAiCredits,
  fetchAndCacheAiCredits,
  getCachedAiCredits,
  recognizeFoodPhoto,
  recognizeNutritionLabel,
  requestAiCredits,
  setCachedAiCredits,
  setCachedAiCreditsPendingRequest,
  subscribeAiCreditsCache,
  updateCachedAiCreditsBalance,
} from "./aiFoodClient";

const BASE_URL = "https://api.example.test";
const TOKEN = "diana-session-token-123456";
const SAMPLE_BASE64 = "aGVsbG8td29ybGQtZm9vZC1waG90bw==";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("aiFoodClient", () => {
  describe("fetchAiCredits", () => {
    it("fetches and validates AI credit balance with Bearer auth", async () => {
      let seenUrl = "";
      let seenAuth = "";
      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        return jsonResponse({
          ok: true,
          balance: 97,
          totalGranted: 100,
          totalSpent: 3,
          initialFreeGrant: 100,
        });
      };

      const res = await fetchAiCredits({
        sessionToken: TOKEN,
        baseUrl: `${BASE_URL}/`,
        tzOffsetMinutes: 60,
        fetchImpl: fakeFetch,
      });

      assert.equal(seenUrl, `${BASE_URL}/api/ai/credits?tzOffsetMinutes=60`);
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.equal(res.balance, 97);
      assert.equal(res.totalGranted, 100);
      assert.equal(res.totalSpent, 3);
      assert.equal(res.initialFreeGrant, 100);
    });

    it("defaults tzOffsetMinutes from device timezone, clamps out-of-range values, and parses dailyUsageLast7d", async () => {
      const seenUrls: string[] = [];
      const dailyUsageLast7d = [
        { date: "2026-12-21", creditsUsed: 2 },
        { date: "2026-12-22", creditsUsed: 0 },
        { date: "2026-12-23", creditsUsed: 3 },
        { date: "2026-12-24", creditsUsed: 1 },
        { date: "2026-12-25", creditsUsed: 0 },
        { date: "2026-12-26", creditsUsed: 2 },
        { date: "2026-12-27", creditsUsed: 1 },
      ];
      const fakeFetch: typeof fetch = async (input) => {
        seenUrls.push(String(input));
        return jsonResponse({
          ok: true,
          balance: 91,
          totalGranted: 100,
          totalSpent: 9,
          initialFreeGrant: 100,
          dailyUsageLast7d,
        });
      };

      const defaultRes = await fetchAiCredits({
        sessionToken: TOKEN,
        baseUrl: BASE_URL,
        fetchImpl: fakeFetch,
      });
      const expectedDefaultOffset = -new Date().getTimezoneOffset();
      const expectedNormalizedOffset = Object.is(expectedDefaultOffset, -0) ? 0 : expectedDefaultOffset;
      assert.equal(seenUrls[0], `${BASE_URL}/api/ai/credits?tzOffsetMinutes=${expectedNormalizedOffset}`);
      assert.deepEqual(defaultRes.dailyUsageLast7d, dailyUsageLast7d);

      await fetchAiCredits({
        sessionToken: TOKEN,
        baseUrl: BASE_URL,
        tzOffsetMinutes: 2000,
        fetchImpl: fakeFetch,
      });
      assert.equal(seenUrls[1], `${BASE_URL}/api/ai/credits?tzOffsetMinutes=840`);

      await fetchAiCredits({
        sessionToken: TOKEN,
        baseUrl: BASE_URL,
        tzOffsetMinutes: -2000,
        fetchImpl: fakeFetch,
      });
      assert.equal(seenUrls[2], `${BASE_URL}/api/ai/credits?tzOffsetMinutes=-840`);
    });

    it("stores, updates, and notifies subscribers via shared AI credits cache without inventing totals", () => {
      const ownerId = "owner-cache-test-1";
      assert.equal(getCachedAiCredits(ownerId), null);

      let notifications = 0;
      const unsubscribe = subscribeAiCreditsCache(() => {
        notifications += 1;
      });

      try {
        updateCachedAiCreditsBalance(ownerId, 88);
        assert.equal(notifications, 1);
        const minimal = getCachedAiCredits(ownerId);
        assert.ok(minimal);
        assert.equal(minimal.balance, 88);
        assert.equal(minimal.snapshot, null);
        assert.equal(minimal.fetchedAtMs, null);

        setCachedAiCredits(ownerId, {
          ok: true,
          balance: 85,
          totalGranted: 100,
          totalSpent: 15,
          initialFreeGrant: 100,
          dailyUsageLast7d: [
            { date: "2026-12-21", creditsUsed: 0 },
            { date: "2026-12-22", creditsUsed: 0 },
            { date: "2026-12-23", creditsUsed: 0 },
            { date: "2026-12-24", creditsUsed: 0 },
            { date: "2026-12-25", creditsUsed: 0 },
            { date: "2026-12-26", creditsUsed: 1 },
            { date: "2026-12-27", creditsUsed: 2 },
          ],
        });
        assert.equal(notifications, 2);
        const full = getCachedAiCredits(ownerId);
        assert.equal(full?.balance, 85);
        assert.equal(full?.snapshot?.totalSpent, 15);
        assert.equal(full?.snapshot?.dailyUsageLast7d?.length, 7);

        // Changing balance invalidates stale snapshot so totals/usage are not shown in contradiction.
        updateCachedAiCreditsBalance(ownerId, 84);
        assert.equal(notifications, 3);
        const updated = getCachedAiCredits(ownerId);
        assert.equal(updated?.balance, 84);
        assert.equal(updated?.snapshot, null);
        assert.equal(updated?.fetchedAtMs, null);
      } finally {
        unsubscribe();
      }

      updateCachedAiCreditsBalance(ownerId, 83);
      assert.equal(notifications, 3);
    });

    it("deduplicates in-flight fetches and respects freshness in fetchAndCacheAiCredits", async () => {
      const ownerId = "owner-dedupe-test-1";
      let calls = 0;
      const fakeFetch: typeof fetch = async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return jsonResponse({
          ok: true,
          balance: 90,
          totalGranted: 100,
          totalSpent: 10,
          initialFreeGrant: 100,
        });
      };

      const [a, b] = await Promise.all([
        fetchAndCacheAiCredits({ ownerId, sessionToken: TOKEN, baseUrl: BASE_URL, fetchImpl: fakeFetch }),
        fetchAndCacheAiCredits({ ownerId, sessionToken: TOKEN, baseUrl: BASE_URL, fetchImpl: fakeFetch }),
      ]);
      assert.equal(calls, 1);
      assert.equal(a.balance, 90);
      assert.equal(b.balance, 90);

      // Fresh cache hit skips network call.
      const c = await fetchAndCacheAiCredits({ ownerId, sessionToken: TOKEN, baseUrl: BASE_URL, fetchImpl: fakeFetch });
      assert.equal(calls, 1);
      assert.equal(c.balance, 90);

      // Force bypasses freshness window.
      await fetchAndCacheAiCredits({
        ownerId,
        sessionToken: TOKEN,
        baseUrl: BASE_URL,
        force: true,
        fetchImpl: fakeFetch,
      });
      assert.equal(calls, 2);
    });

    it("maps 401 to AUTH_REQUIRED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Session expired" }, 401);
      await assert.rejects(
        () => fetchAiCredits({ sessionToken: TOKEN, baseUrl: BASE_URL, fetchImpl: fakeFetch }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED" && err.status === 401,
      );
    });

    it("maps network failure to NETWORK_ERROR", async () => {
      const fakeFetch: typeof fetch = async () => {
        throw new TypeError("Network request failed");
      };
      await assert.rejects(
        () => fetchAiCredits({ sessionToken: TOKEN, baseUrl: BASE_URL, fetchImpl: fakeFetch }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "NETWORK_ERROR" && err.status === 0,
      );
    });
  });

  describe("recognizeFoodPhoto", () => {
    it("posts photo payload and returns validated recognition response", async () => {
      let seenUrl = "";
      let seenMethod = "";
      let seenAuth = "";
      let seenBody = "";

      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse({
          ok: true,
          mealTitle: "Grilled Chicken & Rice",
          items: [
            {
              name: "Grilled chicken breast",
              estimatedGrams: 180,
              per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
              confidence: "high",
            },
          ],
          confidence: "high",
          warnings: [],
          model: "gemini-4-hydrogen",
          creditsRemaining: 99,
        });
      };

      const res = await recognizeFoodPhoto({
        sessionToken: TOKEN,
        imageBase64: SAMPLE_BASE64,
        mimeType: "image/jpeg",
        note: "  cooked in olive oil ",
        locale: "pl",
        baseUrl: BASE_URL,
        fetchImpl: fakeFetch,
      });

      assert.equal(seenUrl, `${BASE_URL}/api/ai/recognize-food`);
      assert.equal(seenMethod, "POST");
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.deepEqual(JSON.parse(seenBody), {
        imageBase64: SAMPLE_BASE64,
        mimeType: "image/jpeg",
        note: "cooked in olive oil",
        locale: "pl",
      });
      assert.equal(res.mealTitle, "Grilled Chicken & Rice");
      assert.equal(res.items.length, 1);
      assert.equal(res.creditsRemaining, 99);
    });

    it("maps 401 to AUTH_REQUIRED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Unauthorized" }, 401);
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED" && err.status === 401,
      );
    });

    it("maps 402 to INSUFFICIENT_CREDITS with creditsRemaining", async () => {
      const fakeFetch: typeof fetch = async () =>
        jsonResponse({ code: "INSUFFICIENT_CREDITS", creditsRemaining: 0, error: "Out of credits" }, 402);
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) =>
          err instanceof AiFoodClientError &&
          err.code === "INSUFFICIENT_CREDITS" &&
          err.status === 402 &&
          err.creditsRemaining === 0,
      );
    });

    it("maps 413 to PAYLOAD_TOO_LARGE", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Payload too large" }, 413);
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "PAYLOAD_TOO_LARGE" && err.status === 413,
      );
    });

    it("maps 429 to RATE_LIMITED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Rate limit exceeded" }, 429);
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "RATE_LIMITED" && err.status === 429,
      );
    });

    it("maps 503 to NOT_CONFIGURED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Gemini API key not configured" }, 503);
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "NOT_CONFIGURED" && err.status === 503,
      );
    });

    it("maps network errors to NETWORK_ERROR", async () => {
      const fakeFetch: typeof fetch = async () => {
        throw new Error("ECONNREFUSED");
      };
      await assert.rejects(
        () =>
          recognizeFoodPhoto({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "NETWORK_ERROR" && err.status === 0,
      );
    });
  });

  describe("recognizeNutritionLabel", () => {
    it("posts label payload and returns validated response with extended nutrients and serving", async () => {
      let seenUrl = "";
      let seenMethod = "";
      let seenAuth = "";
      let seenBody = "";

      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse({
          ok: true,
          per100g: {
            kcal: 365,
            protein: 12.4,
            fat: 7.2,
            carbs: 60.5,
            fiber: 8.1,
            sugars: 2.3,
            saturatedFat: 1.4,
            salt: 0.02,
          },
          servingGrams: 50,
          servingLabel: "porcja (50 g)",
          confidence: "high",
          warnings: [],
          model: "gemini-4-hydrogen",
        });
      };

      const res = await recognizeNutritionLabel({
        sessionToken: TOKEN,
        imageBase64: SAMPLE_BASE64,
        mimeType: "image/jpeg",
        locale: "pl",
        baseUrl: `${BASE_URL}/`,
        fetchImpl: fakeFetch,
      });

      assert.equal(seenUrl, `${BASE_URL}/api/ai/recognize-nutrition-label`);
      assert.equal(seenMethod, "POST");
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.deepEqual(JSON.parse(seenBody), {
        imageBase64: SAMPLE_BASE64,
        mimeType: "image/jpeg",
        locale: "pl",
      });
      assert.equal(res.per100g.kcal, 365);
      assert.equal(res.per100g.protein, 12.4);
      assert.equal(res.per100g.fiber, 8.1);
      assert.equal(res.per100g.salt, 0.02);
      assert.equal(res.servingGrams, 50);
      assert.equal(res.servingLabel, "porcja (50 g)");
      assert.equal(res.confidence, "high");
    });

    it("throws AUTH_REQUIRED 401 when sessionToken is missing or blank", async () => {
      let called = false;
      const fakeFetch: typeof fetch = async () => {
        called = true;
        return jsonResponse({ ok: true });
      };
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: "   ",
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED" && err.status === 401,
      );
      assert.equal(called, false);
    });

    it("maps HTTP 401 to AUTH_REQUIRED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Unauthorized" }, 401);
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED" && err.status === 401,
      );
    });

    it("maps HTTP 429 to RATE_LIMITED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Too many requests" }, 429);
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "RATE_LIMITED" && err.status === 429,
      );
    });

    it("maps HTTP 503 to NOT_CONFIGURED", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Service unavailable" }, 503);
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "NOT_CONFIGURED" && err.status === 503,
      );
    });

    it("maps HTTP 500 to SERVER_ERROR", async () => {
      const fakeFetch: typeof fetch = async () => jsonResponse({ error: "Internal server error" }, 500);
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "SERVER_ERROR" && err.status === 500,
      );
    });

    it("throws SERVER_ERROR when response fails schema validation", async () => {
      const fakeFetch: typeof fetch = async () =>
        jsonResponse({
          ok: true,
          per100g: { kcal: 9999 },
          confidence: "high",
          warnings: [],
          model: "gemini-4-hydrogen",
        });
      await assert.rejects(
        () =>
          recognizeNutritionLabel({
            sessionToken: TOKEN,
            imageBase64: SAMPLE_BASE64,
            mimeType: "image/jpeg",
            baseUrl: BASE_URL,
            fetchImpl: fakeFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "SERVER_ERROR" && err.status === 200,
      );
    });
  });

  describe("requestAiCredits", () => {
    it("posts credit request, returns 201 created payload, and updates owner cache pendingRequest", async () => {
      const ownerId = "owner-credit-request-new";
      setCachedAiCredits(ownerId, {
        ok: true,
        balance: 3,
        totalGranted: 100,
        totalSpent: 97,
        initialFreeGrant: 100,
        pendingRequest: null,
      });

      let seenUrl = "";
      let seenMethod = "";
      let seenAuth = "";
      let seenBody = "";

      const fakeFetch: typeof fetch = async (input, init) => {
        seenUrl = String(input);
        seenMethod = init?.method ?? "";
        const headers = init?.headers as Record<string, string> | undefined;
        seenAuth = headers?.Authorization ?? "";
        seenBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse(
          {
            ok: true,
            alreadyPending: false,
            request: {
              id: "req-1",
              requestedAmount: 100,
              note: "logging meals daily",
              createdAt: "2026-12-29T16:00:00.000Z",
            },
          },
          201,
        );
      };

      const res = await requestAiCredits({
        ownerId,
        sessionToken: TOKEN,
        requestedAmount: 100,
        note: "  logging meals daily  ",
        baseUrl: `${BASE_URL}/`,
        fetchImpl: fakeFetch,
      });

      assert.equal(seenUrl, `${BASE_URL}/api/ai/credits/request`);
      assert.equal(seenMethod, "POST");
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.deepEqual(JSON.parse(seenBody), {
        requestedAmount: 100,
        note: "logging meals daily",
      });
      assert.equal(res.alreadyPending, false);
      assert.equal(res.request.id, "req-1");
      assert.equal(res.request.requestedAmount, 100);

      const cached = getCachedAiCredits(ownerId);
      assert.equal(cached?.balance, 3);
      assert.deepEqual(cached?.pendingRequest, res.request);
      assert.deepEqual(cached?.snapshot?.pendingRequest, res.request);

      // Updating balance preserves pendingRequest.
      updateCachedAiCreditsBalance(ownerId, 2);
      const afterSpend = getCachedAiCredits(ownerId);
      assert.equal(afterSpend?.balance, 2);
      assert.deepEqual(afterSpend?.pendingRequest, res.request);
    });

    it("handles 200 alreadyPending response and omits blank note from request body", async () => {
      const ownerId = "owner-credit-request-existing";
      let seenBody = "";
      const fakeFetch: typeof fetch = async (_input, init) => {
        seenBody = typeof init?.body === "string" ? init.body : "";
        return jsonResponse(
          {
            ok: true,
            alreadyPending: true,
            request: {
              id: "req-existing",
              requestedAmount: 50,
              note: null,
              createdAt: "2026-12-29T15:00:00.000Z",
            },
          },
          200,
        );
      };

      const res = await requestAiCredits({
        ownerId,
        sessionToken: TOKEN,
        requestedAmount: 50,
        note: "   ",
        baseUrl: BASE_URL,
        fetchImpl: fakeFetch,
      });

      assert.deepEqual(JSON.parse(seenBody), { requestedAmount: 50 });
      assert.equal(res.alreadyPending, true);
      assert.equal(res.request.id, "req-existing");
      assert.deepEqual(getCachedAiCredits(ownerId)?.pendingRequest, res.request);
    });

    it("updates cached pendingRequest via setCachedAiCreditsPendingRequest and notifies subscribers", () => {
      const ownerId = "owner-pending-cache-direct";
      let notifications = 0;
      const unsubscribe = subscribeAiCreditsCache(() => {
        notifications += 1;
      });

      try {
        const pending = {
          id: "req-direct",
          requestedAmount: 200,
          note: "heavy user",
          createdAt: "2026-12-29T16:10:00.000Z",
        };
        setCachedAiCreditsPendingRequest(ownerId, pending);
        assert.equal(notifications, 1);
        assert.equal(getCachedAiCredits(ownerId)?.balance, null);
        assert.deepEqual(getCachedAiCredits(ownerId)?.pendingRequest, pending);

        setCachedAiCreditsPendingRequest(ownerId, null);
        assert.equal(notifications, 2);
        assert.equal(getCachedAiCredits(ownerId)?.balance, null);
        assert.equal(getCachedAiCredits(ownerId)?.pendingRequest, null);
      } finally {
        unsubscribe();
      }
    });

    it("preserves a newer pendingRequest when an older in-flight balance GET resolves with null", async () => {
      const ownerId = "owner-pending-race";
      let resolveGet!: (res: Response) => void;
      const slowGetFetch: typeof fetch = () =>
        new Promise<Response>((resolve) => {
          resolveGet = resolve;
        });

      const getPromise = fetchAndCacheAiCredits({
        ownerId,
        sessionToken: TOKEN,
        baseUrl: BASE_URL,
        force: true,
        fetchImpl: slowGetFetch,
      });

      const postFetch: typeof fetch = async () =>
        jsonResponse(
          {
            ok: true,
            alreadyPending: false,
            request: {
              id: "req-newer",
              requestedAmount: 100,
              note: "need more",
              createdAt: "2026-12-29T16:15:00.000Z",
            },
          },
          201,
        );

      const postRes = await requestAiCredits({
        ownerId,
        sessionToken: TOKEN,
        requestedAmount: 100,
        note: "need more",
        baseUrl: BASE_URL,
        fetchImpl: postFetch,
      });

      // Now the older GET resolves with pendingRequest: null.
      resolveGet(
        jsonResponse({
          ok: true,
          balance: 0,
          totalGranted: 100,
          totalSpent: 100,
          initialFreeGrant: 100,
          pendingRequest: null,
        }),
      );

      const getRes = await getPromise;
      assert.equal(getRes.balance, 0);
      assert.deepEqual(getRes.pendingRequest, postRes.request);
      assert.deepEqual(getCachedAiCredits(ownerId)?.pendingRequest, postRes.request);
    });

    it("maps 401 and 429 errors via mapHttpError", async () => {
      const unauthorizedFetch: typeof fetch = async () => jsonResponse({ error: "Unauthorized" }, 401);
      await assert.rejects(
        () =>
          requestAiCredits({
            sessionToken: TOKEN,
            requestedAmount: 100,
            baseUrl: BASE_URL,
            fetchImpl: unauthorizedFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "AUTH_REQUIRED" && err.status === 401,
      );

      const rateLimitedFetch: typeof fetch = async () => jsonResponse({ error: "Too many requests" }, 429);
      await assert.rejects(
        () =>
          requestAiCredits({
            sessionToken: TOKEN,
            requestedAmount: 200,
            baseUrl: BASE_URL,
            fetchImpl: rateLimitedFetch,
          }),
        (err: unknown) => err instanceof AiFoodClientError && err.code === "RATE_LIMITED" && err.status === 429,
      );
    });
  });
});
