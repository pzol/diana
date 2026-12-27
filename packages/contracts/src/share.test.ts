import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildShareDeepLink, CreateShareRequestSchema, parseShareIdFromUrl, ShareIdSchema } from "./share";

describe("share contracts", () => {
  it("validates strict base64url share IDs and rejects tampered or short IDs", () => {
    const validId = "AbCdEf0123456789_-xyZw";
    assert.equal(ShareIdSchema.safeParse(validId).success, true);
    assert.equal(buildShareDeepLink(validId), `diana://share/${validId}`);
    assert.equal(parseShareIdFromUrl(`diana://share/${validId}`), validId);
    assert.equal(parseShareIdFromUrl(`diana://share/${validId}?foo=bar`), validId);

    assert.equal(ShareIdSchema.safeParse("short").success, false);
    assert.equal(ShareIdSchema.safeParse("../etc/passwd123456").success, false);
    assert.equal(ShareIdSchema.safeParse("abc def 1234567890").success, false);
    assert.equal(parseShareIdFromUrl("https://evil.com/share/AbCdEf0123456789_-xyZw"), null);
    assert.equal(parseShareIdFromUrl("diana://share/../../hack"), null);
  });

  it("validates shared meal payloads and rejects unexpected extra fields", () => {
    const validPayload = {
      title: "Skyr Breakfast",
      typicalHour: 8,
      items: [
        {
          foodId: "pl-skyr",
          name: "Skyr naturalny",
          source: "polish-staples",
          servingId: "g150",
          servingLabel: "150 g",
          servingGrams: 150,
          amount: 1,
          totalGrams: 150,
          kcal: 95,
          protein: 18,
          fat: 0,
          carbs: 6,
        },
      ],
    };

    assert.equal(CreateShareRequestSchema.safeParse(validPayload).success, true);
    assert.equal(
      CreateShareRequestSchema.safeParse({ ...validPayload, shareId: "client-chosen-id-123456" }).success,
      false,
    );
    assert.equal(CreateShareRequestSchema.safeParse({ ...validPayload, items: [] }).success, false);
  });
});
