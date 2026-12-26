import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SYNC_SCHEMA_VERSION, SyncPushRequestSchema, SyncRecordEnvelopeSchema } from "./sync";

describe("sync contracts", () => {
  test("accepts valid upsert and delete record envelopes", () => {
    const upsert = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-1",
      ownerId: "user-abc",
      entityType: "food_entry",
      recordId: "entry-1",
      op: "upsert",
      updatedAt: "2026-12-25T08:00:00.000Z",
      dateKey: "2026-12-25",
      payload: { id: "entry-1", kcal: 320 },
    });
    assert.equal(upsert.success, true);

    const del = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-2",
      ownerId: "user-abc",
      entityType: "food_entry",
      recordId: "entry-1",
      op: "delete",
      updatedAt: "2026-12-25T08:05:00.000Z",
    });
    assert.equal(del.success, true);
  });

  test("rejects upsert without payload and invalid timestamps", () => {
    const missingPayload = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-1",
      ownerId: "user-abc",
      entityType: "weight_entry",
      recordId: "w-1",
      op: "upsert",
      updatedAt: "2026-12-25T08:00:00.000Z",
    });
    assert.equal(missingPayload.success, false);

    const badDate = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-2",
      ownerId: "user-abc",
      entityType: "weight_entry",
      recordId: "w-1",
      op: "delete",
      updatedAt: "not-a-timestamp",
    });
    assert.equal(badDate.success, false);
  });

  test("rejects push batch with mismatched record ownerId", () => {
    const res = SyncPushRequestSchema.safeParse({
      schemaVersion: SYNC_SCHEMA_VERSION,
      ownerId: "user-a",
      deviceId: "dev-1",
      platform: "android",
      records: [
        {
          mutationId: "mut-1",
          ownerId: "user-b",
          entityType: "food_entry",
          recordId: "entry-1",
          op: "delete",
          updatedAt: "2026-12-25T08:00:00.000Z",
        },
      ],
    });
    assert.equal(res.success, false);
  });
});
