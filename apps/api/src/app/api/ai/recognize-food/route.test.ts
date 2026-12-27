import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_PHOTO_MAX_BODY_BYTES, AiCreditsBalanceResponseSchema, AiFoodPhotoResponseSchema } from "@diana/contracts";
import { AiGatewayError, setAiGatewayForTests } from "@/lib/aiGateway";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as creditsGet } from "../credits/route";
import { OPTIONS as recognizeOptions, POST as recognizePost } from "./route";

const SAMPLE_IMAGE_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk";

async function createSessionToken(sub = "sub-ai-user", ownerId = "owner-ai-user"): Promise<string> {
  const { client } = getDefaultSyncDb();
  const res = await bindGoogleAccountAndCreateSession(
    client,
    { sub, email: `${sub}@example.com`, name: "AI Tester" },
    { currentOwnerId: ownerId, deviceId: "test-device" },
  );
  return res.sessionToken;
}

describe("POST /api/ai/recognize-food & GET /api/ai/credits", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalInitialCredits = process.env.DIANA_AI_INITIAL_FREE_CREDITS;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    setAiGatewayForTests(null);
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    setAiGatewayForTests(null);
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    if (originalInitialCredits === undefined) delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    else process.env.DIANA_AI_INITIAL_FREE_CREDITS = originalInitialCredits;
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = recognizeOptions(new Request("http://localhost:8000/api/ai/recognize-food", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("rejects unauthenticated requests with 401 on both endpoints", async () => {
    const creditsRes = await creditsGet(new Request("http://localhost:8000/api/ai/credits"));
    expect(creditsRes.status).toBe(401);

    const postRes = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(postRes.status).toBe(401);
  });

  it("returns 400 on invalid JSON or invalid schema", async () => {
    const token = await createSessionToken();

    const badJson = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: "{bad-json",
      }),
    );
    expect(badJson.status).toBe(400);

    const badMime = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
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

    const oversized = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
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

  it("returns 402 INSUFFICIENT_CREDITS without calling Gemini when balance is 0", async () => {
    process.env.DIANA_AI_INITIAL_FREE_CREDITS = "0";
    const token = await createSessionToken("sub-empty", "owner-empty");

    const spy = vi.fn();
    setAiGatewayForTests(spy);

    const res = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );

    expect(res.status).toBe(402);
    expect(spy).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({
      ok: false,
      error: "Out of AI credits",
      code: "INSUFFICIENT_CREDITS",
      creditsRemaining: 0,
    });

    const { client } = getDefaultSyncDb();
    const events = await client.execute(`SELECT status, estimated_cost_usd FROM ai_usage_events`);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]).toMatchObject({ status: "insufficient_credits", estimated_cost_usd: 0 });
  });

  it("deducts 1 credit (100 -> 99), records usage, and returns validated food recognition on 200", async () => {
    const token = await createSessionToken("sub-ok", "owner-ok");

    setAiGatewayForTests(async () => ({
      mealTitle: "Chicken & Rice",
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
      items: [
        {
          name: "Grilled chicken breast",
          estimatedGrams: 180,
          per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
          confidence: "high",
        },
        {
          name: "Brown rice",
          estimatedGrams: 150,
          per100g: { kcal: 123, protein: 2.7, fat: 1, carbs: 25.6, fiber: 1.6 },
          confidence: "high",
        },
        {
          name: "Pale ale",
          estimatedGrams: 420,
          per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 },
          confidence: "high",
        },
      ],
      usage: {
        inputTokens: 1100,
        outputTokens: 320,
        cachedTokens: 0,
        estimatedCostUsd: 0.00113,
      },
    }));

    const res = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const parsed = AiFoodPhotoResponseSchema.parse(await res.json());
    expect(parsed.creditsRemaining).toBe(99);
    expect(parsed.mealTitle).toBe("Chicken & Rice");
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]?.per100g.fiber).toBeUndefined();
    expect(parsed.items[1]?.per100g.fiber).toBe(1.6);
    expect(parsed.items[2]?.per100g.alcohol).toBe(3.4);

    // GET /api/ai/credits reflects 99 remaining
    const creditsRes = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(creditsRes.status).toBe(200);
    const creditsBody = AiCreditsBalanceResponseSchema.parse(await creditsRes.json());
    expect(creditsBody).toMatchObject({
      ok: true,
      balance: 99,
      totalGranted: 100,
      totalSpent: 1,
      initialFreeGrant: 100,
    });
    expect(creditsBody.dailyUsageLast7d).toHaveLength(7);
    expect(creditsBody.dailyUsageLast7d?.[6]?.creditsUsed).toBe(1);

    // Usage event recorded without food names or image data
    const { client } = getDefaultSyncDb();
    const usage = await client.execute(
      `SELECT feature, model, input_tokens, output_tokens, estimated_cost_usd, status FROM ai_usage_events`,
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({
      feature: "food_photo",
      model: "gemini-4-hydrogen",
      input_tokens: 1100,
      output_tokens: 320,
      estimated_cost_usd: 0.00113,
      status: "success",
    });
  });

  it("refunds credit back to 100 on 502 upstream failure and records error usage event", async () => {
    const token = await createSessionToken("sub-err", "owner-err");

    setAiGatewayForTests(async () => {
      throw new AiGatewayError("Upstream failed", 502, "AI_UPSTREAM_ERROR");
    });

    const res = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      ok: false,
      error: "Upstream failed",
      code: "AI_UPSTREAM_ERROR",
      creditsRemaining: 100,
    });

    const creditsRes = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const creditsBody = AiCreditsBalanceResponseSchema.parse(await creditsRes.json());
    expect(creditsBody.balance).toBe(100);
    expect(creditsBody.totalSpent).toBe(0);

    const { client } = getDefaultSyncDb();
    const usage = await client.execute(`SELECT status, estimated_cost_usd FROM ai_usage_events`);
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({ status: "error", estimated_cost_usd: 0 });
  });

  it("records real token/cost usage from AiGatewayError.usage and refunds with unique refund:<id> refId", async () => {
    const token = await createSessionToken("sub-err-usage", "owner-err-usage");

    setAiGatewayForTests(async () => {
      throw new AiGatewayError("AI service returned malformed JSON.", 502, "AI_UPSTREAM_ERROR", {
        inputTokens: 900,
        outputTokens: 350,
        cachedTokens: 100,
        estimatedCostUsd: 0.001123,
      });
    });

    const res = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      ok: false,
      code: "AI_UPSTREAM_ERROR",
      creditsRemaining: 100,
    });

    const { client } = getDefaultSyncDb();
    const usage = await client.execute(
      `SELECT status, input_tokens, output_tokens, cached_tokens, estimated_cost_usd FROM ai_usage_events`,
    );
    expect(usage.rows).toHaveLength(1);
    expect(usage.rows[0]).toMatchObject({
      status: "error",
      input_tokens: 900,
      output_tokens: 350,
      cached_tokens: 100,
      estimated_cost_usd: 0.001123,
    });

    const ledger = await client.execute(
      `SELECT reason, delta, ref_id FROM ai_credit_ledger WHERE owner_id = ? ORDER BY rowid ASC`,
      ["owner-err-usage"],
    );
    const snapRow = ledger.rows.find((r) => r.reason === "food_photo_snap");
    const refundRow = ledger.rows.find((r) => r.reason === "refund_upstream_error");
    expect(String(snapRow?.ref_id)).toMatch(/^snap:[0-9a-f-]{36}$/);
    expect(String(refundRow?.ref_id)).toMatch(/^refund:[0-9a-f-]{36}$/);
    expect(String(refundRow?.ref_id).slice("refund:".length)).toBe(String(snapRow?.ref_id).slice("snap:".length));
  });

  it("enforces rate limiting (429) on POST /api/ai/recognize-food and GET /api/ai/credits", async () => {
    const token = await createSessionToken("sub-rl", "owner-rl");
    setAiGatewayForTests(async () => ({
      mealTitle: "Snack",
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
      items: [],
      usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 0, estimatedCostUsd: 0.00015 },
    }));

    // ai bucket allows 10 req/min; 11th request from same IP must return 429
    for (let i = 0; i < 10; i++) {
      const res = await recognizePost(
        new Request("http://localhost:8000/api/ai/recognize-food", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "x-forwarded-for": "203.0.113.10",
          },
          body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const limitedPost = await recognizePost(
      new Request("http://localhost:8000/api/ai/recognize-food", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }),
      }),
    );
    expect(limitedPost.status).toBe(429);
    expect(limitedPost.headers.get("Retry-After")).toBeTruthy();

    // ai-credits bucket allows 60 req/min; 61st request from same IP must return 429
    for (let i = 0; i < 60; i++) {
      const res = await creditsGet(
        new Request("http://localhost:8000/api/ai/credits", {
          headers: {
            Authorization: `Bearer ${token}`,
            "x-forwarded-for": "203.0.113.11",
          },
        }),
      );
      expect(res.status).toBe(200);
    }

    const limitedCredits = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-forwarded-for": "203.0.113.11",
        },
      }),
    );
    expect(limitedCredits.status).toBe(429);
    expect(limitedCredits.headers.get("Retry-After")).toBeTruthy();
  });
});
