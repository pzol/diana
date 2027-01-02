import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DIANA_API_VERSION_HEADER,
  FOOD_PHOTO_MAX_BASE64_LENGTH,
  MEAL_MEDAL_SYNC_RECORD_ID,
  SYNC_SCHEMA_VERSION,
  createInitialMealMedalState,
  type SyncPushRequest,
} from "@diana/contracts";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests } from "@/lib/syncDb";
import { GET as pullGet } from "../pull/route";
import { POST as pushPost } from "./route";

function makeValidFoodPhotoPayload(overrides?: Partial<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: "photo-1",
    date: "2026-12-29",
    mimeType: "image/jpeg",
    width: 480,
    height: 360,
    imageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==",
    createdAt: "2026-12-29T12:00:00.000Z",
    ...overrides,
  };
}

function makePushRequest(records: SyncPushRequest["records"], ownerId = "owner-photo", deviceId = "device-1"): Request {
  const body: SyncPushRequest = {
    schemaVersion: SYNC_SCHEMA_VERSION,
    ownerId,
    deviceId,
    platform: "ios",
    records,
  };
  return new Request("http://localhost:8000/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/sync/push food_photo validation", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalRequireAuth = process.env.DIANA_REQUIRE_AUTH;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_REQUIRE_AUTH;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
    if (originalRequireAuth === undefined) {
      delete process.env.DIANA_REQUIRE_AUTH;
    } else {
      process.env.DIANA_REQUIRE_AUTH = originalRequireAuth;
    }
  });

  it("accepts a valid food_photo upsert and replicates it via GET /api/sync/pull?entityType=food_photo", async () => {
    const payload = makeValidFoodPhotoPayload();
    const pushRes = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-ok",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-29",
          payload,
        },
      ]),
    );
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as { ok: boolean; applied: number; ackedMutationIds: string[] };
    expect(pushBody.ok).toBe(true);
    expect(pushBody.applied).toBe(1);
    expect(pushBody.ackedMutationIds).toEqual(["mut-photo-ok"]);

    const pullRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-photo&entityType=food_photo"),
    );
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as {
      records: Array<{ entityType: string; recordId: string; payload: Record<string, unknown> }>;
    };
    expect(pullBody.records).toHaveLength(1);
    expect(pullBody.records[0]?.entityType).toBe("food_photo");
    expect(pullBody.records[0]?.recordId).toBe("photo-1");
    expect(pullBody.records[0]?.payload).toEqual(payload);
  });

  it("accepts a food_photo delete tombstone without payload", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-del",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "delete",
          updatedAt: "2026-12-29T12:05:00.000Z",
          dateKey: "2026-12-29",
        },
      ]),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; applied: number };
    expect(body.ok).toBe(true);
    expect(body.applied).toBe(1);
  });

  it("rejects oversized imageBase64 (> FOOD_PHOTO_MAX_BASE64_LENGTH) with 400", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-big",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-29",
          payload: makeValidFoodPhotoPayload({
            imageBase64: "/9j/" + "A".repeat(FOOD_PHOTO_MAX_BASE64_LENGTH),
          }),
        },
      ]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string; issues: Array<{ path: unknown[] }> };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/food_photo/i);
    expect(body.issues.some((issue) => issue.path.join(".") === "records.0.payload.imageBase64")).toBe(true);
  });

  it("rejects non-JPEG base64 imageBase64 with 400", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-non-jpeg-b64",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-29",
          payload: makeValidFoodPhotoPayload({
            imageBase64: "AAAA",
          }),
        },
      ]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string; issues: Array<{ path: unknown[] }> };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/food_photo/i);
    expect(body.issues.some((issue) => issue.path.join(".") === "records.0.payload.imageBase64")).toBe(true);
  });

  it("rejects non-JPEG mimeType with 400", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-png",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-29",
          payload: makeValidFoodPhotoPayload({ mimeType: "image/png" }),
        },
      ]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string; issues: Array<{ path: unknown[] }> };
    expect(body.ok).toBe(false);
    expect(body.issues.some((issue) => issue.path.join(".") === "records.0.payload.mimeType")).toBe(true);
  });

  it("rejects mismatched payload.id and recordId with 400", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-mismatch-id",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-expected",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-29",
          payload: makeValidFoodPhotoPayload({ id: "photo-other" }),
        },
      ]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      ok: boolean;
      error: string;
      issues: Array<{ path: unknown[]; message: string }>;
    };
    expect(body.ok).toBe(false);
    expect(body.issues).toEqual([
      {
        path: ["records", 0, "payload", "id"],
        message: "Food photo payload id must match recordId",
      },
    ]);
  });

  it("rejects mismatched record dateKey and payload.date with 400", async () => {
    const res = await pushPost(
      makePushRequest([
        {
          mutationId: "mut-photo-mismatch-date",
          ownerId: "owner-photo",
          entityType: "food_photo",
          recordId: "photo-1",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          dateKey: "2026-12-28",
          payload: makeValidFoodPhotoPayload({ date: "2026-12-29" }),
        },
      ]),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      ok: boolean;
      error: string;
      issues: Array<{ path: unknown[]; message: string }>;
    };
    expect(body.ok).toBe(false);
    expect(body.issues).toEqual([
      {
        path: ["records", 0, "dateKey"],
        message: "Food photo record dateKey must match payload date",
      },
    ]);
  });
});

describe("POST /api/sync/push meal_medal validation", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalRequireAuth = process.env.DIANA_REQUIRE_AUTH;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_REQUIRE_AUTH;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
    if (originalRequireAuth === undefined) {
      delete process.env.DIANA_REQUIRE_AUTH;
    } else {
      process.env.DIANA_REQUIRE_AUTH = originalRequireAuth;
    }
  });

  it("accepts a valid meal_medal upsert and returns X-Diana-Api-Version: 4", async () => {
    const payload = {
      ...createInitialMealMedalState(),
      totalXp: 30,
      starterClaimed: true,
      updatedAt: "2026-12-29T12:00:00.000Z",
    };

    const res = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-medal-ok",
            ownerId: "owner-medal",
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "upsert",
            updatedAt: "2026-12-29T12:00:00.000Z",
            payload,
          },
        ],
        "owner-medal",
      ),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe("4");
    const body = (await res.json()) as { ok: boolean; applied: number; ackedMutationIds: string[] };
    expect(body.ok).toBe(true);
    expect(body.applied).toBe(1);
    expect(body.ackedMutationIds).toEqual(["mut-medal-ok"]);
  });

  it("rejects an invalid meal_medal upsert with 400 and structured issues", async () => {
    const res = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-medal-bad",
            ownerId: "owner-medal",
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "upsert",
            updatedAt: "2026-12-29T12:00:00.000Z",
            payload: {
              version: 1,
              totalXp: -10,
            },
          },
        ],
        "owner-medal",
      ),
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      ok: boolean;
      error: string;
      issues: Array<{ path: unknown[]; message: string }>;
    };
    expect(body.ok).toBe(false);
    expect(body.error).toMatch(/meal_medal/i);
    expect(body.issues.length).toBeGreaterThan(0);
    expect(body.issues.some((issue) => issue.path.join(".") === "records.0.payload.totalXp")).toBe(true);
  });

  it("accepts a meal_medal delete tombstone without payload", async () => {
    const res = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-medal-del",
            ownerId: "owner-medal",
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "delete",
            updatedAt: "2026-12-29T12:05:00.000Z",
          },
        ],
        "owner-medal",
      ),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; applied: number };
    expect(body.ok).toBe(true);
    expect(body.applied).toBe(1);
  });

  it("continues accepting legacy client payloads without meal_medal unchanged", async () => {
    const res = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-legacy-food",
            ownerId: "owner-legacy",
            entityType: "food_entry",
            recordId: "entry-1",
            op: "upsert",
            updatedAt: "2026-12-29T12:00:00.000Z",
            dateKey: "2026-12-29",
            payload: {
              id: "entry-1",
              name: "Jajecznica",
              kcal: 320,
            },
          },
        ],
        "owner-legacy",
      ),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; applied: number; ackedMutationIds: string[] };
    expect(body.ok).toBe(true);
    expect(body.applied).toBe(1);
    expect(body.ackedMutationIds).toEqual(["mut-legacy-food"]);
  });

  it("preserves showMealMedals: false when a legacy preferences upsert omits showMealMedals", async () => {
    const firstRes = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-pref-modern",
            ownerId: "owner-pref-medal",
            entityType: "preferences",
            recordId: "preferences",
            op: "upsert",
            updatedAt: "2026-12-29T12:00:00.000Z",
            payload: {
              unitSystem: "metric",
              showMealMedals: false,
            },
          },
        ],
        "owner-pref-medal",
        "device-modern",
      ),
    );
    expect(firstRes.status).toBe(200);

    const legacyRes = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-pref-legacy",
            ownerId: "owner-pref-medal",
            entityType: "preferences",
            recordId: "preferences",
            op: "upsert",
            updatedAt: "2026-12-29T12:05:00.000Z",
            payload: {
              unitSystem: "imperial",
            },
          },
        ],
        "owner-pref-medal",
        "device-legacy",
      ),
    );
    expect(legacyRes.status).toBe(200);

    const pullRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-pref-medal&entityType=preferences"),
    );
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as {
      records: Array<{ entityType: string; recordId: string; payload: Record<string, unknown> }>;
    };
    expect(pullBody.records).toHaveLength(1);
    expect(pullBody.records[0]?.payload).toEqual({
      unitSystem: "imperial",
      showMealMedals: false,
    });
  });

  it("merges concurrent meal_medal pushes from two devices without overwriting either device's awards or XP", async () => {
    const awardA = {
      id: "award-protein-1",
      medalId: "protein-anchor" as const,
      seasonKey: "2026-Q4",
      date: "2026-12-29",
      hour: 13 as const,
      slotKey: "2026-12-29#13",
      rarity: "common" as const,
      tier: "bronze" as const,
      previousTier: null,
      seasonCount: 1,
      lifetimeCount: 1,
      prestigeStars: 0,
      isNewSeasonDiscovery: true,
      xpAwarded: 30,
      xpBreakdown: [
        { reason: "medal-common" as const, label: "Protein Anchor", xp: 10 },
        { reason: "new-discovery" as const, label: "New Season Discovery", xp: 20 },
      ],
      mealKcal: 540,
      reasonDetail: "42g protein",
      awardedAt: "2026-12-29T12:00:00.000Z",
      seenAt: null,
    };

    const awardB = {
      id: "award-early-1",
      medalId: "early-bird" as const,
      seasonKey: "2026-Q4",
      date: "2026-12-29",
      hour: 7 as const,
      slotKey: "2026-12-29#7",
      rarity: "common" as const,
      tier: "bronze" as const,
      previousTier: null,
      seasonCount: 1,
      lifetimeCount: 1,
      prestigeStars: 0,
      isNewSeasonDiscovery: true,
      xpAwarded: 30,
      xpBreakdown: [
        { reason: "medal-common" as const, label: "Early Bird", xp: 10 },
        { reason: "new-discovery" as const, label: "New Season Discovery", xp: 20 },
      ],
      mealKcal: 410,
      reasonDetail: "Logged before 08:30",
      awardedAt: "2026-12-29T07:30:00.000Z",
      seenAt: null,
    };

    const stateA = {
      ...createInitialMealMedalState(),
      totalXp: 40,
      awards: [awardA],
      rolledSlotKeys: ["2026-12-29#13"],
      fiberBonusDates: ["2026-12-29"],
      updatedAt: "2026-12-29T12:05:00.000Z",
    };

    const stateB = {
      ...createInitialMealMedalState(),
      totalXp: 50,
      awards: [awardB],
      rolledSlotKeys: ["2026-12-29#7"],
      activityBonusByDate: { "2026-12-29": "high" as const },
      updatedAt: "2026-12-29T12:01:00.000Z",
    };

    // Device A pushes first with a newer timestamp (12:05Z).
    const resA = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-medal-a",
            ownerId: "owner-medal-merge",
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "upsert",
            updatedAt: "2026-12-29T12:05:00.000Z",
            payload: stateA,
          },
        ],
        "owner-medal-merge",
        "device-a",
      ),
    );
    expect(resA.status).toBe(200);

    // Device B pushes concurrently with an older timestamp (12:01Z) and distinct award + activity XP.
    const resB = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-medal-b",
            ownerId: "owner-medal-merge",
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "upsert",
            updatedAt: "2026-12-29T12:01:00.000Z",
            payload: stateB,
          },
        ],
        "owner-medal-merge",
        "device-b",
      ),
    );
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as { ok: boolean; applied: number; ignoredStale: number };
    expect(bodyB.ok).toBe(true);
    expect(bodyB.applied).toBe(1);
    expect(bodyB.ignoredStale).toBe(0);

    const pullRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-medal-merge&entityType=meal_medal"),
    );
    expect(pullRes.status).toBe(200);
    const pullBody = (await pullRes.json()) as {
      records: Array<{
        entityType: string;
        recordId: string;
        clientUpdatedAt: string;
        payload: {
          totalXp: number;
          awards: Array<{ id: string }>;
          fiberBonusDates: string[];
          activityBonusByDate: Record<string, string>;
          rolledSlotKeys: string[];
        };
      }>;
    };
    expect(pullBody.records).toHaveLength(1);
    const merged = pullBody.records[0]!;
    expect(merged.clientUpdatedAt).toBe("2026-12-29T12:05:00.000Z");
    expect(merged.payload.awards.map((a) => a.id)).toEqual(["award-early-1", "award-protein-1"]);
    expect(merged.payload.fiberBonusDates).toEqual(["2026-12-29"]);
    expect(merged.payload.activityBonusByDate).toEqual({ "2026-12-29": "high" });
    expect(merged.payload.rolledSlotKeys).toEqual(["2026-12-29#13", "2026-12-29#7"]);
    // 30 (awardA) + 30 (awardB) + 10 (dailyFiber) + 20 (activity high) = 90
    expect(merged.payload.totalXp).toBe(90);
  });
});
