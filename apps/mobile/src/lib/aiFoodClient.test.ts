import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiFoodClientError, fetchAiCredits, recognizeFoodPhoto, recognizeNutritionLabel } from "./aiFoodClient";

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
        fetchImpl: fakeFetch,
      });

      assert.equal(seenUrl, `${BASE_URL}/api/ai/credits`);
      assert.equal(seenAuth, `Bearer ${TOKEN}`);
      assert.equal(res.balance, 97);
      assert.equal(res.totalGranted, 100);
      assert.equal(res.totalSpent, 3);
      assert.equal(res.initialFreeGrant, 100);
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
});
