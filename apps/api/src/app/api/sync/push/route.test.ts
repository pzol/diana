import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FOOD_PHOTO_MAX_BASE64_LENGTH, SYNC_SCHEMA_VERSION, type SyncPushRequest } from "@diana/contracts";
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

function makePushRequest(records: SyncPushRequest["records"], ownerId = "owner-photo"): Request {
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
