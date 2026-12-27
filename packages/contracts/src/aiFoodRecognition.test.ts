import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import {
  AI_DEFAULT_CREDIT_PRICE_USD,
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  AI_DEFAULT_PAYMENT_FEE_RATE,
  AI_PHOTO_MAX_BASE64_LENGTH,
  AI_PHOTO_MAX_BODY_BYTES,
  AI_PHOTO_MAX_NOTE_LENGTH,
  AiCreditsBalanceResponseSchema,
  AiCreditsDailyUsagePointSchema,
  AiFoodPhotoRequestSchema,
  AiFoodPhotoResponseSchema,
  AiRecognizedFoodItemSchema,
  AiUsageSummarySchema,
  computeAiProfitSummary,
  computeAtwaterWarning,
  normalizeAiConfidence,
  normalizeAiRecognizedItems,
  type RawAiItemInput,
} from "./aiFoodRecognition";
import { FoodEntrySchema, FoodItemSchema, FoodSourceSchema, SavedMealItemSchema } from "./schemas";
import {
  APP_ANALYTICS_ALLOWED_PARAMS,
  APP_ANALYTICS_EVENT_SCHEMAS,
  APP_ANALYTICS_FEATURE_CATALOGUE,
  AppAnalyticsErrorCodeSchema,
  DiagnosticsSummaryResponseSchema,
  FoodEntrySourceSchema,
} from "./telemetry";

describe("AI food photo recognition contracts", () => {
  it("keeps FoodSourceSchema backward-compatible with optional aiRecognized flag and extends telemetry schemas", () => {
    assert.equal(FoodSourceSchema.safeParse("ai-photo").success, false);
    assert.equal(FoodSourceSchema.safeParse("custom").success, true);

    assert.equal(
      FoodItemSchema.safeParse({
        id: "ai-1",
        name: "Grilled chicken",
        source: "custom",
        aiRecognized: true,
        per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
        servings: [{ id: "g", label: "100 g", grams: 100 }],
        defaultServingId: "g",
        defaultAmount: 1,
      }).success,
      true,
    );
    assert.equal(
      FoodEntrySchema.safeParse({
        id: "entry-1",
        date: "2026-12-27",
        hour: 12,
        foodId: "ai-1",
        name: "Grilled chicken",
        source: "custom",
        aiRecognized: true,
        servingId: "g",
        servingLabel: "100 g",
        servingGrams: 100,
        amount: 1.8,
        totalGrams: 180,
        kcal: 297,
        protein: 55.8,
        fat: 6.5,
        carbs: 0,
        loggedAt: "2026-12-27T12:00:00.000Z",
      }).success,
      true,
    );
    assert.equal(
      SavedMealItemSchema.safeParse({
        id: "meal-item-1",
        foodId: "ai-1",
        name: "Grilled chicken",
        source: "custom",
        aiRecognized: true,
        servingId: "g",
        servingLabel: "100 g",
        servingGrams: 100,
        amount: 1.8,
        totalGrams: 180,
        kcal: 297,
        protein: 55.8,
        fat: 6.5,
        carbs: 0,
      }).success,
      true,
    );

    assert.equal(FoodEntrySourceSchema.safeParse("ai_photo").success, true);
    assert.equal(AppAnalyticsErrorCodeSchema.safeParse("ai_recognition_failed").success, false);
    assert.equal(AppAnalyticsErrorCodeSchema.safeParse("ai_insufficient_credits").success, false);

    assert.equal(
      APP_ANALYTICS_EVENT_SCHEMAS.ai_photo_scan.safeParse({
        result: "success",
        item_count_bucket: "2-5",
      }).success,
      true,
    );
    assert.equal(
      APP_ANALYTICS_EVENT_SCHEMAS.ai_photo_scan.safeParse({
        result: "insufficient_credits",
      }).success,
      true,
    );
    assert.equal(APP_ANALYTICS_ALLOWED_PARAMS.ai_photo_scan.has("result"), true);
    assert.equal(APP_ANALYTICS_ALLOWED_PARAMS.ai_photo_scan.has("item_count_bucket"), true);
    assert.equal(APP_ANALYTICS_ALLOWED_PARAMS.ai_photo_scan.has("foodName"), false);

    const featureKeys = new Set(APP_ANALYTICS_FEATURE_CATALOGUE.map((f) => f.key));
    assert.equal(featureKeys.has("food_entry_add:ai_photo"), true);
    assert.equal(featureKeys.has("ai_photo_scan"), true);
  });

  it("validates AI food photo request, response, credits balance, and diagnostics aiUsage schemas", () => {
    assert.equal(AI_PHOTO_MAX_BODY_BYTES, 4 * 1024 * 1024);
    assert.equal(AI_PHOTO_MAX_BASE64_LENGTH, 4_000_000);
    assert.equal(AI_DEFAULT_INITIAL_FREE_CREDITS, 100);

    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "a".repeat(64),
        mimeType: "image/jpeg",
        note: "cooked in olive oil",
        locale: "pl",
      }).success,
      true,
    );

    // Valid standard base64 with padding
    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "QWJjZGVmZ2hpamtsbW5vcA==",
        mimeType: "image/jpeg",
      }).success,
      true,
    );

    // Rejects non-base64 characters (e.g. data URI prefix or whitespace)
    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "data:image/jpeg;base64,AAAA",
        mimeType: "image/jpeg",
      }).success,
      false,
    );
    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "AAAA AAAA AAAA AAAA",
        mimeType: "image/jpeg",
      }).success,
      false,
    );

    // Rejects length not a multiple of 4
    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "a".repeat(17),
        mimeType: "image/jpeg",
      }).success,
      false,
    );

    // Rejects invalid padding placement
    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "AAAAAAAAAAAA=AAA",
        mimeType: "image/jpeg",
      }).success,
      false,
    );

    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "a".repeat(64),
        mimeType: "image/gif",
      }).success,
      false,
    );

    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "short",
        mimeType: "image/png",
      }).success,
      false,
    );

    assert.equal(
      AiFoodPhotoRequestSchema.safeParse({
        imageBase64: "a".repeat(64),
        mimeType: "image/webp",
        note: "x".repeat(AI_PHOTO_MAX_NOTE_LENGTH + 1),
      }).success,
      false,
    );

    assert.equal(
      AiFoodPhotoResponseSchema.safeParse({
        ok: true,
        mealTitle: "Chicken and rice",
        items: [
          {
            name: "Grilled chicken breast",
            estimatedGrams: 180,
            per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
            confidence: "high",
          },
        ],
        confidence: "high",
        warnings: [],
        model: "gemini-4-hydrogen",
        creditsRemaining: 99,
      }).success,
      true,
    );

    assert.equal(
      AiCreditsBalanceResponseSchema.safeParse({
        ok: true,
        balance: 99,
        totalGranted: 100,
        totalSpent: 1,
        initialFreeGrant: 100,
      }).success,
      true,
    );

    const validDailyUsage = [
      { date: "2026-12-21", creditsUsed: 2 },
      { date: "2026-12-22", creditsUsed: 0 },
      { date: "2026-12-23", creditsUsed: 3 },
      { date: "2026-12-24", creditsUsed: 1 },
      { date: "2026-12-25", creditsUsed: 0 },
      { date: "2026-12-26", creditsUsed: 2 },
      { date: "2026-12-27", creditsUsed: 1 },
    ];
    assert.equal(
      AiCreditsBalanceResponseSchema.safeParse({
        ok: true,
        balance: 91,
        totalGranted: 100,
        totalSpent: 9,
        initialFreeGrant: 100,
        dailyUsageLast7d: validDailyUsage,
      }).success,
      true,
    );

    // Rejects wrong array length (6 or 8 instead of 7)
    assert.equal(
      AiCreditsBalanceResponseSchema.safeParse({
        ok: true,
        balance: 91,
        totalGranted: 100,
        totalSpent: 9,
        initialFreeGrant: 100,
        dailyUsageLast7d: validDailyUsage.slice(0, 6),
      }).success,
      false,
    );
    assert.equal(
      AiCreditsBalanceResponseSchema.safeParse({
        ok: true,
        balance: 91,
        totalGranted: 100,
        totalSpent: 9,
        initialFreeGrant: 100,
        dailyUsageLast7d: [...validDailyUsage, { date: "2026-12-28", creditsUsed: 0 }],
      }).success,
      false,
    );

    // Rejects negative or non-integer creditsUsed and bad date formats
    assert.equal(AiCreditsDailyUsagePointSchema.safeParse({ date: "2026-12-27", creditsUsed: -1 }).success, false);
    assert.equal(AiCreditsDailyUsagePointSchema.safeParse({ date: "2026-12-27", creditsUsed: 1.5 }).success, false);
    assert.equal(AiCreditsDailyUsagePointSchema.safeParse({ date: "2026/12/27", creditsUsed: 1 }).success, false);
    assert.equal(AiCreditsDailyUsagePointSchema.safeParse({ date: "26-12-27", creditsUsed: 1 }).success, false);
    assert.equal(
      AiCreditsDailyUsagePointSchema.safeParse({ date: "2026-12-27T00:00:00Z", creditsUsed: 1 }).success,
      false,
    );

    const aiUsage = {
      requests: 12,
      successCount: 10,
      errorCount: 2,
      insufficientCreditsCount: 1,
      creditsSpent: 10,
      inputTokens: 12000,
      outputTokens: 3500,
      cachedTokens: 0,
      estimatedCostUsd: 0.012,
      avgCostPerRequestUsd: 0.001,
      grossRevenueUsd: 5,
      netRevenueUsd: 4.25,
      netProfitUsd: 4.238,
      creditPriceUsd: AI_DEFAULT_CREDIT_PRICE_USD,
      paymentFeeRate: AI_DEFAULT_PAYMENT_FEE_RATE,
      unitNetRevenueUsd: 0.0425,
      unitProfitUsd: 0.0415,
      unitMarginPct: 97.65,
      byModel: [
        {
          model: "gemini-4-hydrogen",
          requests: 12,
          successCount: 10,
          errorCount: 2,
          inputTokens: 12000,
          outputTokens: 3500,
          cachedTokens: 0,
          estimatedCostUsd: 0.012,
        },
      ],
    };
    assert.equal(AiUsageSummarySchema.safeParse(aiUsage).success, true);

    const baseDiagnostics = {
      ok: true as const,
      window: "30d" as const,
      generatedAt: "2026-12-27T12:00:00.000Z",
      activeUsers: { last24h: 1, last30d: 5, last90d: 10 },
      activeInstalls: { last24h: 1, last30d: 5, last90d: 10 },
      recentActiveUsers: [],
      totals: { eventsInWindow: 100, sessionsInWindow: 20, errorsLast24h: 0, spansLast24h: 5 },
      dailyActive30d: [],
      mostUsedFeatures: [],
      unusedFeatures: [],
      recentErrors: [],
      slowSpans: [],
    };
    assert.equal(DiagnosticsSummaryResponseSchema.safeParse(baseDiagnostics).success, true);
    assert.equal(DiagnosticsSummaryResponseSchema.safeParse({ ...baseDiagnostics, aiUsage }).success, true);
  });

  it("exports normalizeAiConfidence and computeAtwaterWarning helpers", () => {
    assert.equal(normalizeAiConfidence("high"), "high");
    assert.equal(normalizeAiConfidence("medium"), "medium");
    assert.equal(normalizeAiConfidence("low"), "low");
    assert.equal(normalizeAiConfidence("unknown"), "medium");
    assert.equal(normalizeAiConfidence(null), "medium");
    assert.equal(normalizeAiConfidence(undefined), "medium");
    assert.equal(normalizeAiConfidence(42), "medium");

    assert.equal(computeAtwaterWarning({ kcal: 165, protein: 31, fat: 3.6, carbs: 0 }), undefined);
    assert.equal(computeAtwaterWarning({ kcal: 0, protein: 0, fat: 0, carbs: 0 }), undefined);
    const warning = computeAtwaterWarning({ kcal: 400, protein: 10, fat: 5, carbs: 10 });
    assert.equal(typeof warning, "string");
    assert.ok(warning?.includes("400"));
    assert.ok(warning?.includes("125"));
  });

  it("normalizes valid items, filters impossible values, and attaches Atwater warnings", () => {
    const items = normalizeAiRecognizedItems([
      {
        name: "  Grilled chicken breast  ",
        estimatedGrams: 179.6,
        per100g: { kcal: 165.2, protein: 31.04, fat: 3.56, carbs: 0 },
        confidence: "high",
        notes: "  lightly oiled  ",
      },
      {
        name: "Suspicious sauce",
        estimatedGrams: 50,
        per100g: { kcal: 400, protein: 10, fat: 5, carbs: 10 },
        confidence: "invalid-level",
      },
      {
        name: "Black coffee",
        estimatedGrams: 250,
        per100g: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
        confidence: "high",
      },
      {
        name: "Impossible kcal",
        estimatedGrams: 100,
        per100g: { kcal: 950, protein: 0, fat: 100, carbs: 0 },
        confidence: "low",
      },
      {
        name: "Impossible macro sum",
        estimatedGrams: 100,
        per100g: { kcal: 500, protein: 40, fat: 40, carbs: 30 },
        confidence: "low",
      },
      {
        name: "Zero grams",
        estimatedGrams: 0,
        per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
        confidence: "medium",
      },
      {
        name: "   ",
        estimatedGrams: 100,
        per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
        confidence: "medium",
      },
      {
        name: "Huge portion",
        estimatedGrams: 9000,
        per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
        confidence: "low",
      },
    ]);

    assert.equal(items.length, 4);

    assert.deepEqual(items[0], {
      name: "Grilled chicken breast",
      estimatedGrams: 180,
      per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
      confidence: "high",
      notes: "lightly oiled",
    });

    assert.equal(items[1]?.name, "Suspicious sauce");
    assert.equal(items[1]?.confidence, "medium");
    assert.equal(typeof items[1]?.atwaterWarning, "string");

    assert.equal(items[2]?.name, "Black coffee");
    assert.equal(items[2]?.atwaterWarning, undefined);

    assert.equal(items[3]?.name, "Huge portion");
    assert.equal(items[3]?.estimatedGrams, 5000);
  });

  it("computes AI profit and unit economics safely including zero/edge cases", () => {
    const worked = computeAiProfitSummary({
      requests: 10,
      estimatedCostUsd: 0.01,
      grossRevenueUsd: 1.0,
      creditPriceUsd: 0.05,
      paymentFeeRate: 0.15,
    });
    assert.equal(worked.avgCostPerRequestUsd, 0.001);
    assert.equal(worked.netRevenueUsd, 0.85);
    assert.equal(worked.netProfitUsd, 0.84);
    assert.equal(worked.unitNetRevenueUsd, 0.0425);
    assert.equal(worked.unitProfitUsd, 0.0415);
    assert.equal(worked.unitMarginPct, 97.65);

    const withFailedRequests = computeAiProfitSummary({
      requests: 12,
      successCount: 10,
      estimatedCostUsd: 0.01,
      grossRevenueUsd: 1.0,
      creditPriceUsd: 0.05,
      paymentFeeRate: 0.15,
    });
    assert.equal(withFailedRequests.avgCostPerRequestUsd, 0.001);
    assert.equal(withFailedRequests.unitProfitUsd, 0.0415);
    assert.equal(withFailedRequests.unitMarginPct, 97.65);

    const allFailed = computeAiProfitSummary({
      requests: 5,
      successCount: 0,
      estimatedCostUsd: 0,
      grossRevenueUsd: 0,
      creditPriceUsd: 0.05,
      paymentFeeRate: 0.15,
    });
    assert.equal(allFailed.avgCostPerRequestUsd, 0);
    assert.equal(allFailed.unitProfitUsd, 0.0425);

    const zeroRequests = computeAiProfitSummary({
      requests: 0,
      estimatedCostUsd: 0,
      grossRevenueUsd: 0,
      creditPriceUsd: 0.05,
      paymentFeeRate: 0.15,
    });
    assert.equal(zeroRequests.avgCostPerRequestUsd, 0);
    assert.equal(zeroRequests.netRevenueUsd, 0);
    assert.equal(zeroRequests.netProfitUsd, 0);
    assert.equal(zeroRequests.unitNetRevenueUsd, 0.0425);
    assert.equal(zeroRequests.unitProfitUsd, 0.0425);
    assert.equal(zeroRequests.unitMarginPct, 100);

    const zeroPrice = computeAiProfitSummary({
      requests: 5,
      estimatedCostUsd: 0.02,
      grossRevenueUsd: 0,
      creditPriceUsd: 0,
      paymentFeeRate: 0.15,
    });
    assert.equal(zeroPrice.avgCostPerRequestUsd, 0.004);
    assert.equal(zeroPrice.unitNetRevenueUsd, 0);
    assert.equal(zeroPrice.unitProfitUsd, -0.004);
    assert.equal(zeroPrice.unitMarginPct, 0);

    const nonFinite = computeAiProfitSummary({
      requests: Number.NaN,
      estimatedCostUsd: Number.POSITIVE_INFINITY,
      grossRevenueUsd: -5,
      creditPriceUsd: Number.NaN,
      paymentFeeRate: 2.5,
    });
    for (const value of Object.values(nonFinite)) {
      assert.equal(Number.isFinite(value), true);
    }
  });

  it("property: normalizeAiRecognizedItems always returns schema-valid, physically bounded items", () => {
    const rawItemArb: fc.Arbitrary<RawAiItemInput> = fc.record({
      name: fc.oneof(fc.string({ minLength: 0, maxLength: 150 }), fc.constant(null), fc.integer()),
      estimatedGrams: fc.oneof(fc.double({ min: -100, max: 10000, noNaN: false }), fc.constant(undefined)),
      per100g: fc.oneof(
        fc.record({
          kcal: fc.double({ min: -50, max: 1200, noNaN: false }),
          protein: fc.double({ min: -10, max: 120, noNaN: false }),
          fat: fc.double({ min: -10, max: 120, noNaN: false }),
          carbs: fc.double({ min: -10, max: 120, noNaN: false }),
        }),
        fc.constant(null),
      ),
      confidence: fc.oneof(fc.constant("high"), fc.constant("medium"), fc.constant("low"), fc.string()),
      notes: fc.oneof(fc.string({ minLength: 0, maxLength: 200 }), fc.constant(undefined)),
    });

    fc.assert(
      fc.property(fc.array(rawItemArb, { maxLength: 30 }), (rawItems) => {
        const result = normalizeAiRecognizedItems(rawItems);
        assert.ok(result.length <= 20);
        for (const item of result) {
          assert.equal(AiRecognizedFoodItemSchema.safeParse(item).success, true);
          assert.equal(Number.isInteger(item.estimatedGrams), true);
          assert.ok(item.estimatedGrams >= 1 && item.estimatedGrams <= 5000);
          assert.ok(item.per100g.kcal >= 0 && item.per100g.kcal <= 900);
          assert.ok(item.per100g.protein + item.per100g.fat + item.per100g.carbs <= 105);

          const expected = 4 * item.per100g.protein + 9 * item.per100g.fat + 4 * item.per100g.carbs;
          const violated = Math.abs(item.per100g.kcal - expected) / Math.max(item.per100g.kcal, 1) > 0.25;
          assert.equal(item.atwaterWarning !== undefined, violated);
        }
      }),
      { numRuns: 150 },
    );
  });

  it("property: computeAiProfitSummary always yields finite, non-negative revenue/cost metrics", () => {
    fc.assert(
      fc.property(
        fc.record({
          requests: fc.integer({ min: 0, max: 100_000 }),
          successCount: fc.option(fc.integer({ min: 0, max: 100_000 }), { nil: undefined }),
          estimatedCostUsd: fc.double({ min: 0, max: 10_000, noNaN: true, noDefaultInfinity: true }),
          grossRevenueUsd: fc.double({ min: 0, max: 100_000, noNaN: true, noDefaultInfinity: true }),
          creditPriceUsd: fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
          paymentFeeRate: fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
        }),
        (input) => {
          const out = computeAiProfitSummary(input);
          for (const value of Object.values(out)) {
            assert.equal(Number.isFinite(value), true);
          }
          assert.ok(out.avgCostPerRequestUsd >= 0);
          assert.ok(out.netRevenueUsd >= 0);
          assert.ok(out.unitNetRevenueUsd >= 0);
          assert.ok(out.netRevenueUsd <= input.grossRevenueUsd + 1e-6);
          if ((input.successCount ?? input.requests) === 0) {
            assert.equal(out.avgCostPerRequestUsd, 0);
          }
          if (input.creditPriceUsd === 0 || input.paymentFeeRate === 1) {
            assert.equal(out.unitNetRevenueUsd, 0);
            assert.equal(out.unitMarginPct, 0);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
