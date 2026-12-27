import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AI_PHOTO_MAX_BODY_BYTES,
  AiCreditsBalanceResponseSchema,
  AiNutritionLabelResponseSchema,
} from "@diana/contracts";
import { AiGatewayError, setAiLabelGatewayForTests } from "@/lib/aiGateway";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as creditsGet } from "../credits/route";
import { OPTIONS as labelOptions, POST as labelPost } from "./route";

const SAMPLE_IMAGE_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk";

async function createSessionToken(sub = "sub-label-user", ownerId = "owner-label-user"): Promise<string> {
  const { client } = getDefaultSyncDb();
  const res = await bindGoogleAccountAndCreateSession(
    client,
    { sub, email: `${sub}@example.com`, name: "Label Tester" },
    { currentOwnerId: ownerId, deviceId: "test-device" },
  );
  return res.sessionToken;
}

describe("POST /api/ai/recognize-nutrition-label", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalInitialCredits = process.env.DIANA_AI_INITIAL_FREE_CREDITS;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    setAiLabelGatewayForTests(null);
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    setAiLabelGatewayForTests(null);
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    if (originalInitialCredits === undefined) delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    else process.env.DIANA_AI_INITIAL_FREE_CREDITS = originalInitialCredits;
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = labelOptions(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", { method: "OPTIONS" }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("rejects missing or invalid Bearer tokens with 401", async () => {
    const missingRes = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(missingRes.status).toBe(401);

    const invalidRes = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: "Bearer invalid-token-does-not-exist",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(invalidRes.status).toBe(401);
  });

  it("returns 400 on invalid JSON or invalid schema", async () => {
    const token = await createSessionToken();

    const badJson = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: "{bad-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badMime = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/gif" }),
      }),
    );
    expect(badMime.status).toBe(400);
  });

  it("returns 413 when payload exceeds 4 MB cap", async () => {
    const token = await createSessionToken();

    const oversized = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Content-Length": String(AI_PHOTO_MAX_BODY_BYTES + 1),
        },
        body: "{}",
      }),
    );
    expect(oversized.status).toBe(413);
  });

  it("succeeds with 200 for an owner with 0 AI credits, deducts 0 credits, and records nutrition_label telemetry", async () => {
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "0";
    const token = await createSessionToken("sub-zero-credits", "owner-zero-credits");

    setAiLabelGatewayForTests(async () => ({
      per100g: {
        kcal: 382,
        protein: 12.6,
        fat: 6.8,
        carbs: 65.1,
        fiber: 8.5,
        sugars: 1.2,
        saturatedFat: 1.2,
        salt: 0.02,
      },
      servingGrams: 50,
      servingLabel: "1 porcja (50 g)",
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
      usage: {
        inputTokens: 950,
        outputTokens: 180,
        cachedTokens: 0,
        estimatedCostUsd: 0.000735,
      },
    }));

    const res = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
          locale: "pl",
        }),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = AiNutritionLabelResponseSchema.parse(await res.json());
    expect(body).toEqual({
      ok: true,
      per100g: {
        kcal: 382,
        protein: 12.6,
        fat: 6.8,
        carbs: 65.1,
        fiber: 8.5,
        sugars: 1.2,
        saturatedFat: 1.2,
        salt: 0.02,
      },
      servingGrams: 50,
      servingLabel: "1 porcja (50 g)",
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
    });

    // Credit balance remains 0 and nothing was deducted
    const creditsRes = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(creditsRes.status).toBe(200);
    const creditsBody = AiCreditsBalanceResponseSchema.parse(await creditsRes.json());
    expect(creditsBody).toMatchObject({
      ok: true,
      balance: 0,
      totalGranted: 0,
      totalSpent: 0,
      initialFreeGrant: 0,
    });
    expect(creditsBody.dailyUsageLast7d).toHaveLength(7);
    expect(creditsBody.dailyUsageLast7d?.every((point) => point.creditsUsed === 0)).toBe(true);

    // Usage event recorded with feature = "nutrition_label"
    const { client } = getDefaultSyncDb();
    const usage = await client.execute(
      `SELECT feature, model, input_tokens, output_tokens, cached_tokens, estimated_cost_usd, status FROM ai_usage_events`,
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({
      feature: "nutrition_label",
      model: "gemini-4-hydrogen",
      input_tokens: 950,
      output_tokens: 180,
      cached_tokens: 0,
      estimated_cost_usd: 0.000735,
      status: "success",
    });
  });

  it("maps upstream AiGatewayError statuses (502/503/504) cleanly without creditsRemaining and records error telemetry", async () => {
    const token = await createSessionToken("sub-label-err", "owner-label-err");

    // 503 AI_NOT_CONFIGURED
    setAiLabelGatewayForTests(async () => {
      throw new AiGatewayError("AI recognition is not configured on this server", 503, "AI_NOT_CONFIGURED");
    });
    const res503 = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(res503.status).toBe(503);
    const json503 = (await res503.json()) as Record<string, unknown>;
    expect(json503).toEqual({
      ok: false,
      error: "AI recognition is not configured on this server",
      code: "AI_NOT_CONFIGURED",
    });
    expect("creditsRemaining" in json503).toBe(false);

    // 504 AI_TIMEOUT
    setAiLabelGatewayForTests(async () => {
      throw new AiGatewayError("AI recognition timed out. Please try again.", 504, "AI_TIMEOUT");
    });
    const res504 = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(res504.status).toBe(504);
    expect(await res504.json()).toEqual({
      ok: false,
      error: "AI recognition timed out. Please try again.",
      code: "AI_TIMEOUT",
    });

    // 502 AI_UPSTREAM_ERROR with usage attached
    setAiLabelGatewayForTests(async () => {
      throw new AiGatewayError("AI service returned malformed JSON.", 502, "AI_UPSTREAM_ERROR", {
        inputTokens: 700,
        outputTokens: 120,
        cachedTokens: 0,
        estimatedCostUsd: 0.00051,
      });
    });
    const res502 = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(res502.status).toBe(502);
    expect(await res502.json()).toEqual({
      ok: false,
      error: "AI service returned malformed JSON.",
      code: "AI_UPSTREAM_ERROR",
    });

    // Unknown error -> 502 AI_UPSTREAM_ERROR
    setAiLabelGatewayForTests(async () => {
      throw new Error("unexpected boom");
    });
    const resUnknown = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(resUnknown.status).toBe(502);
    expect(await resUnknown.json()).toEqual({
      ok: false,
      error: "AI nutrition label recognition failed. Please try again.",
      code: "AI_UPSTREAM_ERROR",
    });

    const { client } = getDefaultSyncDb();
    const events = await client.execute(
      `SELECT feature, status, input_tokens, output_tokens, estimated_cost_usd FROM ai_usage_events ORDER BY rowid ASC`,
    );
    expect(events.rows).toHaveLength(4);
    for (const row of events.rows) {
      expect(row.feature).toBe("nutrition_label");
      expect(row.status).toBe("error");
    }
    expect(events.rows[2]).toMatchObject({
      feature: "nutrition_label",
      status: "error",
      input_tokens: 700,
      output_tokens: 120,
      estimated_cost_usd: 0.00051,
    });
  });

  it("enforces rate limiting (429) on POST /api/ai/recognize-nutrition-label", async () => {
    const token = await createSessionToken("sub-label-rl", "owner-label-rl");
    setAiLabelGatewayForTests(async () => ({
      per100g: { kcal: 250, protein: 10, fat: 8, carbs: 35 },
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
      usage: { inputTokens: 500, outputTokens: 100, cachedTokens: 0, estimatedCostUsd: 0.0004 },
    }));

    for (let i = 0; i < 10; i++) {
      const res = await labelPost(
        new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "x-forwarded-for": "203.0.113.42",
          },
          body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const limited = await labelPost(
      new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.42",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });

  it("enforces per-owner daily limit across multiple IPs", async () => {
    const prevLimit = process.env.DIANA_AI_LABEL_DAILY_LIMIT;
    process.env.DIANA_AI_LABEL_DAILY_LIMIT = "2";
    try {
      const token = await createSessionToken("sub-label-owner-rl", "owner-label-owner-rl");
      setAiLabelGatewayForTests(async () => ({
        per100g: { kcal: 250, protein: 10, fat: 8, carbs: 35 },
        confidence: "high",
        warnings: [],
        model: "gemini-4-hydrogen",
        usage: { inputTokens: 500, outputTokens: 100, cachedTokens: 0, estimatedCostUsd: 0.0004 },
      }));

      for (const ip of ["198.51.100.1", "198.51.100.2"]) {
        const res = await labelPost(
          new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
              "x-forwarded-for": ip,
            },
            body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
          }),
        );
        expect(res.status).toBe(200);
      }

      const blocked = await labelPost(
        new Request("http://localhost:8000/api/ai/recognize-nutrition-label", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.3",
          },
          body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
        }),
      );
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toBeTruthy();
    } finally {
      if (prevLimit === undefined) {
        delete process.env.DIANA_AI_LABEL_DAILY_LIMIT;
      } else {
        process.env.DIANA_AI_LABEL_DAILY_LIMIT = prevLimit;
      }
    }
  });
});
