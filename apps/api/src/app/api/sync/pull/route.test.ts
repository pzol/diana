import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DIANA_API_VERSION_HEADER,
  MEAL_MEDAL_SYNC_RECORD_ID,
  SYNC_SCHEMA_VERSION,
  createInitialMealMedalState,
  type SyncPushRequest,
} from "@diana/contracts";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests } from "@/lib/syncDb";
import { POST as pushPost } from "../push/route";
import { GET as pullGet } from "./route";

function makePushRequest(records: SyncPushRequest["records"], ownerId = "owner-pull"): Request {
  const body: SyncPushRequest = {
    schemaVersion: SYNC_SCHEMA_VERSION,
    ownerId,
    deviceId: "device-1",
    platform: "ios",
    records,
  };
  return new Request("http://localhost:8000/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("GET /api/sync/pull meal_medal capability gating", () => {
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

  async function seedFoodAndMedal(ownerId = "owner-pull") {
    const medalPayload = {
      ...createInitialMealMedalState(),
      totalXp: 50,
      starterClaimed: true,
      updatedAt: "2026-12-29T12:00:00.000Z",
    };

    const res = await pushPost(
      makePushRequest(
        [
          {
            mutationId: "mut-food-1",
            ownerId,
            entityType: "food_entry",
            recordId: "entry-1",
            op: "upsert",
            updatedAt: "2026-12-29T11:59:00.000Z",
            dateKey: "2026-12-29",
            payload: { id: "entry-1", name: "Owsianka", kcal: 380 },
          },
          {
            mutationId: "mut-medal-1",
            ownerId,
            entityType: "meal_medal",
            recordId: MEAL_MEDAL_SYNC_RECORD_ID,
            op: "upsert",
            updatedAt: "2026-12-29T12:00:00.000Z",
            payload: medalPayload,
          },
        ],
        ownerId,
      ),
    );
    expect(res.status).toBe(200);
    return medalPayload;
  }

  it("excludes meal_medal records when syncCaps does not include meal_medal", async () => {
    await seedFoodAndMedal("owner-pull");

    const res = await pullGet(new Request("http://localhost:8000/api/sync/pull?ownerId=owner-pull"));
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      records: Array<{ entityType: string; recordId: string }>;
    };
    expect(body.records.map((r) => r.entityType)).toEqual(["food_entry"]);
  });

  it("returns meal_medal records and X-Diana-Api-Version: 4 when syncCaps=meal_medal is sent", async () => {
    const medalPayload = await seedFoodAndMedal("owner-pull");

    const res = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-pull&syncCaps=meal_medal"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe("4");

    const body = (await res.json()) as {
      records: Array<{ entityType: string; recordId: string; payload: Record<string, unknown> }>;
    };
    expect(body.records.map((r) => r.entityType)).toEqual(["food_entry", "meal_medal"]);
    const medalRec = body.records.find((r) => r.entityType === "meal_medal");
    expect(medalRec?.recordId).toBe(MEAL_MEDAL_SYNC_RECORD_ID);
    expect(medalRec?.payload).toEqual(medalPayload);
  });

  it("returns meal_medal records cleanly when entityType=meal_medal is explicitly requested", async () => {
    const medalPayload = await seedFoodAndMedal("owner-pull");

    const res = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-pull&entityType=meal_medal"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get(DIANA_API_VERSION_HEADER)).toBe("4");

    const body = (await res.json()) as {
      records: Array<{ entityType: string; recordId: string; payload: Record<string, unknown> }>;
    };
    expect(body.records).toHaveLength(1);
    expect(body.records[0]?.entityType).toBe("meal_medal");
    expect(body.records[0]?.recordId).toBe(MEAL_MEDAL_SYNC_RECORD_ID);
    expect(body.records[0]?.payload).toEqual(medalPayload);
  });
});
