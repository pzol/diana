import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DIANA_API_VERSION, SYNC_ENTITY_CAPS, SyncEntityTypeSchema } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GET as pullGet } from "@/app/api/sync/pull/route";
import { POST as pushPost } from "@/app/api/sync/push/route";
import { closeSyncDbForTests } from "./syncDb";

/**
 * What released mobile builds send and expect. Everything here is written out by hand on purpose: importing the
 * live constants would let the test move together with a breaking change. Add to these lists; never edit or remove.
 */
const BASELINE_ENTITY_TYPES = [
  "food_entry",
  "weight_entry",
  "body_fat_entry",
  "lean_body_mass_entry",
  "saved_meal",
  "custom_food",
  "daily_targets",
  "goal_plan",
  "preferences",
];
const GATED_ENTITY_TYPES = ["recipe", "bowel_entry", "food_photo"];

const LegacyPullResponseSchema = z.object({
  ownerId: z.string(),
  serverSeq: z.number(),
  hasMore: z.boolean(),
  records: z.array(
    z.object({
      ownerId: z.string(),
      entityType: z.string(),
      recordId: z.string(),
      op: z.enum(["upsert", "delete"]),
      dateKey: z.string().nullable(),
      payload: z.record(z.string(), z.unknown()).nullable(),
      clientUpdatedAt: z.string(),
      serverSeq: z.number(),
      deviceId: z.string(),
      updatedAt: z.string(),
    }),
  ),
});

/** Every route by the DIANA_API_VERSION that introduced it. */
const ROUTES_BY_API_VERSION: Record<number, string[]> = {
  1: [
    "GET /.well-known/oauth-authorization-server",
    "GET /.well-known/oauth-protected-resource",
    "GET /.well-known/oauth-protected-resource/api/mcp",
    "GET /api/ai/credits",
    "POST /api/ai/credits/request",
    "POST /api/ai/recognize-food",
    "POST /api/ai/recognize-nutrition-label",
    "POST /api/analytics/events",
    "DELETE /api/auth/account",
    "POST /api/auth/apple",
    "POST /api/auth/google",
    "POST /api/auth/logout",
    "GET /api/auth/me",
    "POST /api/diagnostics/ai-credit-requests",
    "GET /api/diagnostics/summary",
    "POST /api/diagnostics/telemetry",
    "GET /api/foods/barcode/[code]",
    "GET /api/foods/curated",
    "GET /api/foods/graph",
    "GET /api/foods/search",
    "GET /api/friends",
    "DELETE /api/friends/[friendshipId]",
    "GET /api/friends/[friendshipId]/food-log",
    "POST /api/friends/[friendshipId]/respond",
    "PATCH /api/friends/[friendshipId]/sharing",
    "POST /api/friends/invite",
    "POST /api/friends/invite-link",
    "GET /api/friends/invite-link/[token]",
    "POST /api/friends/invite-link/[token]/accept",
    "GET /api/health",
    "GET /api/leaderboard",
    "DELETE /api/leaderboard/me",
    "PUT /api/leaderboard/me",
    "GET /api/mcp",
    "POST /api/mcp",
    "GET /api/notifications",
    "POST /api/notifications/[notificationId]/dismiss",
    "GET /api/oauth/authorize",
    "POST /api/oauth/authorize",
    "GET /api/oauth/callback",
    "POST /api/oauth/register",
    "POST /api/oauth/revoke",
    "POST /api/oauth/token",
    "POST /api/shares",
    "GET /api/shares/[shareId]",
    "POST /api/shares/send-to-friend",
    "GET /api/shopping-lists/shared",
    "POST /api/shopping-lists/shared/[ownerId]/mutate",
    "PUT /api/shopping-lists/shared/[ownerId]/snapshot",
    "POST /api/shopping-lists/shared/members",
    "DELETE /api/shopping-lists/shared/members/[shareId]",
    "PATCH /api/shopping-lists/shared/members/[shareId]",
    "GET /api/sync/pull",
    "POST /api/sync/push",
    "GET /api/sync/status",
  ],
  2: ["DELETE /api/push/tokens", "POST /api/push/tokens"],
  3: ["POST /api/places/nearby", "POST /api/places/search"],
};

const LegacyPushResponseSchema = z.object({
  ok: z.literal(true),
  ownerId: z.string(),
  serverSeq: z.number(),
  applied: z.number(),
  ignoredStale: z.number(),
  ackedMutationIds: z.array(z.string()),
  serverTime: z.string(),
});

function legacyRecord(entityType: string) {
  return {
    mutationId: `mut-${entityType}`,
    ownerId: "legacy-owner",
    entityType,
    recordId: `rec-${entityType}`,
    op: "upsert",
    updatedAt: "2026-12-01T10:00:00.000Z",
    payload:
      entityType === "food_photo"
        ? {
            id: "rec-food_photo",
            date: "2026-12-01",
            mimeType: "image/jpeg",
            width: 480,
            height: 360,
            imageBase64: "/9j/4AAQSkZJRg==",
            createdAt: "2026-12-01T10:00:00.000Z",
          }
        : { fieldFromAnOldBuild: true },
  };
}

function push(body: Record<string, unknown>): Promise<Response> {
  return pushPost(
    new Request("http://localhost:8000/api/sync/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function pullTypes(query = ""): Promise<string[]> {
  const res = await pullGet(new Request(`http://localhost:8000/api/sync/pull?ownerId=legacy-owner${query}`));
  expect(res.status).toBe(200);
  return LegacyPullResponseSchema.parse(await res.json()).records.map((record) => record.entityType);
}

// No optional fields, plus keys the server does not know.
const legacyPush = {
  schemaVersion: 1,
  ownerId: "legacy-owner",
  deviceId: "legacy-device",
  platform: "android",
  unknownEnvelopeField: "kept by an old build",
  records: [...BASELINE_ENTITY_TYPES, ...GATED_ENTITY_TYPES].map((type) => ({
    ...legacyRecord(type),
    unknownRecordField: 1,
  })),
};

describe("released mobile clients keep working", () => {
  beforeEach(() => {
    vi.stubEnv("DIANA_SYNC_TOKEN", undefined);
    vi.stubEnv("DIANA_SYNC_DB_URL", ":memory:");
  });

  afterEach(() => {
    closeSyncDbForTests();
    vi.unstubAllEnvs();
  });

  it("accepts a push with only the original required fields, for every released entity type", async () => {
    const res = await push(legacyPush);
    const body: unknown = await res.json();
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(LegacyPushResponseSchema.parse(body).ackedMutationIds).toEqual(
      legacyPush.records.map((record) => record.mutationId),
    );
  });

  it("accepts the largest batch released builds send", async () => {
    const records = Array.from({ length: 500 }, (_, i) => ({
      ...legacyRecord("food_entry"),
      mutationId: `mut-${i}`,
      recordId: `rec-${i}`,
    }));
    expect((await push({ ...legacyPush, records })).status).toBe(200);
  });

  it("sends clients without syncCaps only the baseline entity types", async () => {
    expect((await push(legacyPush)).status).toBe(200);
    expect((await pullTypes()).sort()).toEqual([...BASELINE_ENTITY_TYPES].sort());
    expect((await pullTypes("&syncCaps=recipe,bowel_entry,food_photo")).sort()).toEqual(
      [...BASELINE_ENTITY_TYPES, ...GATED_ENTITY_TYPES].sort(),
    );
  });

  it("gates every entity type added since the baseline behind a capability", () => {
    const ungated = SyncEntityTypeSchema.options.filter((type) => SYNC_ENTITY_CAPS[type] === null);
    expect([...ungated].sort()).toEqual([...BASELINE_ENTITY_TYPES].sort());
    // Reusing a released capability would send the new type to builds that advertise it but do not know the type.
    for (const type of SyncEntityTypeSchema.options) expect([null, type]).toContain(SYNC_ENTITY_CAPS[type]);
  });

  it("keeps every released route, and lists new ones under the API version that adds them", () => {
    const appDir = join(import.meta.dirname, "../app");
    const actual = readdirSync(appDir, { recursive: true, encoding: "utf8" })
      .filter((file) => /(^|\/)route\.ts$/.test(file))
      .flatMap((file) => {
        const exported = [
          ...readFileSync(join(appDir, file), "utf8").matchAll(
            /^export (?:(?:async function|function|const) (\w+)|\{([^}]*)\})/gm,
          ),
        ].map((match) => match[1] ?? match[2] ?? "");
        const methods = exported.join(",").match(/\b(?:GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
        expect(methods, `${file} exports no HTTP method this test can read`).not.toEqual([]);
        return methods.map((method) => `${method} /${dirname(file)}`);
      });
    expect(actual.sort()).toEqual(Object.values(ROUTES_BY_API_VERSION).flat().sort());
    expect(Math.max(...Object.keys(ROUTES_BY_API_VERSION).map(Number))).toBeLessThanOrEqual(DIANA_API_VERSION);
  });
});
