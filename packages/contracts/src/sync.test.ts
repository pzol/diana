import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_STORE_AI_FOOD_PHOTOS,
  FOOD_PHOTO_MAX_BASE64_LENGTH,
  FOOD_PHOTO_MAX_EDGE,
  FOOD_PHOTO_STORAGE_QUALITY,
  FoodEntrySchema,
  FoodPhotoSchema,
} from "./schemas";
import {
  SYNC_ENTITY_CAPS,
  SYNC_SCHEMA_VERSION,
  SyncEntityTypeSchema,
  SyncPushRequestSchema,
  SyncRecordEnvelopeSchema,
} from "./sync";

describe("sync contracts", () => {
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

  test("accepts food_photo entity type in sync envelopes", () => {
    assert.equal(SyncEntityTypeSchema.safeParse("food_photo").success, true);

    const upsert = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-photo-1",
      ownerId: "user-abc",
      entityType: "food_photo",
      recordId: "photo-1",
      op: "upsert",
      dateKey: "2026-12-29",
      updatedAt: "2026-12-29T12:00:00.000Z",
      payload: {
        id: "photo-1",
        date: "2026-12-29",
        mimeType: "image/jpeg",
        width: 480,
        height: 360,
        imageBase64: "/9j/4AAQSkZJRg==",
        createdAt: "2026-12-29T12:00:00.000Z",
      },
    });
    assert.equal(upsert.success, true);

    const del = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-photo-2",
      ownerId: "user-abc",
      entityType: "food_photo",
      recordId: "photo-1",
      op: "delete",
      updatedAt: "2026-12-29T12:05:00.000Z",
    });
    assert.equal(del.success, true);
  });

  test("validates FoodPhotoSchema for valid, oversized, invalid mime, and extra keys", () => {
    assert.equal(DEFAULT_STORE_AI_FOOD_PHOTOS, true);
    assert.equal(FOOD_PHOTO_MAX_EDGE, 480);
    assert.equal(FOOD_PHOTO_STORAGE_QUALITY, 0.65);
    assert.equal(FOOD_PHOTO_MAX_BASE64_LENGTH, 110_000);

    const validPhoto = {
      id: "photo-123",
      date: "2026-12-29",
      mimeType: "image/jpeg" as const,
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRg==",
      createdAt: "2026-12-29T12:00:00.000Z",
    };
    assert.equal(FoodPhotoSchema.safeParse(validPhoto).success, true);

    const oversized = FoodPhotoSchema.safeParse({
      ...validPhoto,
      imageBase64: "/9j/" + "A".repeat(FOOD_PHOTO_MAX_BASE64_LENGTH),
    });
    assert.equal(oversized.success, false);

    const nonJpegBase64 = FoodPhotoSchema.safeParse({
      ...validPhoto,
      imageBase64: "AAAA",
    });
    assert.equal(nonJpegBase64.success, false);

    const invalidBase64Chars = FoodPhotoSchema.safeParse({
      ...validPhoto,
      imageBase64: "/9j/not valid!",
    });
    assert.equal(invalidBase64Chars.success, false);

    const invalidMime = FoodPhotoSchema.safeParse({
      ...validPhoto,
      mimeType: "image/png",
    });
    assert.equal(invalidMime.success, false);

    const unknownKey = FoodPhotoSchema.safeParse({
      ...validPhoto,
      extra: "nope",
    });
    assert.equal(unknownKey.success, false);
  });

  test("supports optional photoId on FoodEntrySchema", () => {
    const baseEntry = {
      id: "entry-1",
      date: "2026-12-29",
      hour: 13,
      foodId: "food-1",
      name: "Grilled chicken",
      source: "custom" as const,
      servingId: "g-100",
      servingLabel: "100 g",
      servingGrams: 100,
      amount: 1.5,
      totalGrams: 150,
      kcal: 248,
      protein: 46.5,
      fat: 5.4,
      carbs: 0,
      loggedAt: "2026-12-29T13:00:00.000Z",
    };

    assert.equal(FoodEntrySchema.safeParse(baseEntry).success, true);
    assert.equal(FoodEntrySchema.safeParse({ ...baseEntry, photoId: "photo-123" }).success, true);
    assert.equal(FoodEntrySchema.safeParse({ ...baseEntry, photoId: "" }).success, false);
    assert.equal(FoodEntrySchema.safeParse({ ...baseEntry, photoId: "p".repeat(161) }).success, false);
  });

  test("accepts meal_medal entity type with meal_medal sync capability", () => {
    assert.equal(SyncEntityTypeSchema.safeParse("meal_medal").success, true);
    assert.equal(SYNC_ENTITY_CAPS.meal_medal, "meal_medal");

    const upsert = SyncRecordEnvelopeSchema.safeParse({
      mutationId: "mut-medal-1",
      ownerId: "user-abc",
      entityType: "meal_medal",
      recordId: "state",
      op: "upsert",
      updatedAt: "2027-01-02T12:00:00.000Z",
      payload: { version: 1, totalXp: 30 },
    });
    assert.equal(upsert.success, true);
  });
});
