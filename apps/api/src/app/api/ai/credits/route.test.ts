import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiCreditsBalanceResponseSchema } from "@diana/contracts";
import { createAiCreditRequest, deductAiCredit, refundAiCredit } from "@/lib/aiCreditsDb";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as creditsGet, OPTIONS as creditsOptions } from "./route";

async function createSessionToken(sub = "sub-credits-route", ownerId = "owner-credits-route"): Promise<string> {
  const { client } = getDefaultSyncDb();
  const res = await bindGoogleAccountAndCreateSession(
    client,
    { sub, email: `${sub}@example.com`, name: "Credits Route Tester" },
    { currentOwnerId: ownerId, deviceId: "test-device" },
  );
  return res.sessionToken;
}

describe("GET /api/ai/credits", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalInitialCredits = process.env.DIANA_AI_INITIAL_FREE_CREDITS;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
  });

  afterEach(() => {
    vi.useRealTimers();
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) delete process.env.DIANA_SYNC_DB_URL;
    else process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    if (originalInitialCredits === undefined) delete process.env.DIANA_AI_INITIAL_FREE_CREDITS;
    else process.env.DIANA_AI_INITIAL_FREE_CREDITS = originalInitialCredits;
  });

  it("handles OPTIONS CORS preflight", () => {
    const res = creditsOptions(new Request("http://localhost:8000/api/ai/credits", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
  });

  it("returns 401 when unauthenticated or bearer token is invalid", async () => {
    const missingAuth = await creditsGet(new Request("http://localhost:8000/api/ai/credits"));
    expect(missingAuth.status).toBe(401);

    const invalidAuth = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: "Bearer invalid-session-token" },
      }),
    );
    expect(invalidAuth.status).toBe(401);
  });

  it("returns 200 with balance and a 7-element dailyUsageLast7d array", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T12:00:00.000Z"));

    const token = await createSessionToken("sub-credits-ok", "owner-credits-ok");
    const { client } = getDefaultSyncDb();
    await deductAiCredit(client, "owner-credits-ok", "food_photo_snap", "snap-1", new Date("2026-12-26T10:00:00.000Z"));
    await deductAiCredit(client, "owner-credits-ok", "food_photo_snap", "snap-2", new Date("2026-12-26T11:00:00.000Z"));
    await refundAiCredit(
      client,
      "owner-credits-ok",
      "refund_upstream_error",
      "refund-2",
      new Date("2026-12-26T11:01:00.000Z"),
    );
    await deductAiCredit(client, "owner-credits-ok", "food_photo_snap", "snap-3", new Date("2026-12-27T09:00:00.000Z"));

    const res = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const body = AiCreditsBalanceResponseSchema.parse(await res.json());
    expect(body).toEqual({
      ok: true,
      balance: 98,
      totalGranted: 100,
      totalSpent: 2,
      initialFreeGrant: 100,
      dailyUsageLast7d: [
        { date: "2026-12-21", creditsUsed: 0 },
        { date: "2026-12-22", creditsUsed: 0 },
        { date: "2026-12-23", creditsUsed: 0 },
        { date: "2026-12-24", creditsUsed: 0 },
        { date: "2026-12-25", creditsUsed: 0 },
        { date: "2026-12-26", creditsUsed: 1 },
        { date: "2026-12-27", creditsUsed: 1 },
      ],
      pendingRequest: null,
    });
  });

  it("includes pendingRequest when an open credit request exists", async () => {
    const token = await createSessionToken("sub-credits-pending", "owner-credits-pending");
    const { client } = getDefaultSyncDb();
    const created = await createAiCreditRequest(client, "owner-credits-pending", 100, {
      note: "logging daily meals",
      now: new Date("2026-12-29T10:00:00.000Z"),
    });

    const res = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = AiCreditsBalanceResponseSchema.parse(await res.json());
    expect(body.pendingRequest).toEqual({
      id: created.request.id,
      requestedAmount: 100,
      note: "logging daily meals",
      createdAt: "2026-12-29T10:00:00.000Z",
    });
  });

  it("applies tzOffsetMinutes query param and safely falls back to UTC on invalid values", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T23:30:00.000Z"));

    const token = await createSessionToken("sub-credits-tz", "owner-credits-tz");
    const { client } = getDefaultSyncDb();
    await deductAiCredit(
      client,
      "owner-credits-tz",
      "food_photo_snap",
      "tz-snap",
      new Date("2026-12-26T23:30:00.000Z"),
    );

    // UTC+1: now is 2026-12-28 local, snap is on 2026-12-27
    const resPlus60 = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits?tzOffsetMinutes=60", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(resPlus60.status).toBe(200);
    const bodyPlus60 = AiCreditsBalanceResponseSchema.parse(await resPlus60.json());
    expect(bodyPlus60.dailyUsageLast7d).toHaveLength(7);
    expect(bodyPlus60.dailyUsageLast7d?.[6]?.date).toBe("2026-12-28");
    expect(bodyPlus60.dailyUsageLast7d?.[5]).toEqual({ date: "2026-12-27", creditsUsed: 1 });

    // Invalid tzOffsetMinutes falls back to 0 (UTC): now is 2026-12-27, snap is on 2026-12-26
    const resInvalid = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits?tzOffsetMinutes=not-a-number", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(resInvalid.status).toBe(200);
    const bodyInvalid = AiCreditsBalanceResponseSchema.parse(await resInvalid.json());
    expect(bodyInvalid.dailyUsageLast7d?.[6]?.date).toBe("2026-12-27");
    expect(bodyInvalid.dailyUsageLast7d?.[5]).toEqual({ date: "2026-12-26", creditsUsed: 1 });

    // Out-of-range integer is clamped to [-840, 840] (UTC+14 -> 2026-12-28)
    const resClamped = await creditsGet(
      new Request("http://localhost:8000/api/ai/credits?tzOffsetMinutes=9999", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(resClamped.status).toBe(200);
    const bodyClamped = AiCreditsBalanceResponseSchema.parse(await resClamped.json());
    expect(bodyClamped.dailyUsageLast7d?.[6]?.date).toBe("2026-12-28");
  });
});
