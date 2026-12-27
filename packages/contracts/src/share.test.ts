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

  it("round-trips optional alcohol for both 0 and positive values and rejects invalid values", () => {
    const baseItem = {
      foodId: "pl-piwo-jasne",
      name: "Piwo jasne pełne (5%)",
      source: "polish-staples" as const,
      servingId: "butelka",
      servingLabel: "butelka / puszka (500 ml)",
      servingGrams: 500,
      amount: 1,
      totalGrams: 500,
      kcal: 215,
      protein: 2.5,
      fat: 0,
      carbs: 18,
    };

    const zeroAlcohol = CreateShareRequestSchema.parse({
      title: "Zero Beer",
      typicalHour: 19,
      items: [{ ...baseItem, alcohol: 0 }],
    });
    assert.equal(zeroAlcohol.items[0]?.alcohol, 0);

    const positiveAlcohol = CreateShareRequestSchema.parse({
      title: "Evening Beer",
      typicalHour: 20,
      items: [{ ...baseItem, alcohol: 19.5 }],
    });
    assert.equal(positiveAlcohol.items[0]?.alcohol, 19.5);

    assert.equal(
      CreateShareRequestSchema.safeParse({
        title: "Negative Alcohol",
        typicalHour: 20,
        items: [{ ...baseItem, alcohol: -1 }],
      }).success,
      false,
    );
    assert.equal(
      CreateShareRequestSchema.safeParse({
        title: "Excessive Alcohol",
        typicalHour: 20,
        items: [{ ...baseItem, alcohol: 5_001 }],
      }).success,
      false,
    );
  });
});
