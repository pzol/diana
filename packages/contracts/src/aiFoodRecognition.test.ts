import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { inferMissingAlcoholFromAbv } from "./alcoholEstimation";
import {
  AI_CREDIT_LOW_THRESHOLD,
  AI_CREDIT_MAX_GRANT_AMOUNT,
  AI_CREDIT_REQUEST_MAX_NOTE_LENGTH,
  AI_CREDIT_REQUEST_PRESET_AMOUNTS,
  AI_DEFAULT_CREDIT_PRICE_USD,
  AI_DEFAULT_INITIAL_FREE_CREDITS,
  AI_DEFAULT_PAYMENT_FEE_RATE,
  AI_PHOTO_MAX_BASE64_LENGTH,
  AI_PHOTO_MAX_BODY_BYTES,
  AI_PHOTO_MAX_NOTE_LENGTH,
  AiCreditRequestAmountSchema,
  AiCreditRequestCreateBodySchema,
  AiCreditRequestCreateResponseSchema,
  AiCreditRequestStatusSchema,
  AiCreditsBalanceResponseSchema,
  AiCreditsDailyUsagePointSchema,
  AiFoodPhotoRequestSchema,
  AiFoodPhotoResponseSchema,
  AiNutritionLabelPer100gSchema,
  AiNutritionLabelRequestSchema,
  AiNutritionLabelResponseSchema,
  AiPendingCreditRequestSchema,
  AiRecognizedFoodItemSchema,
  AiUsageSummarySchema,
  AI_MEAL_MAX_TOTAL_GRAMS,
  DiagnosticsAiCreditRequestActionSchema,
  capAiMealTotalGrams,
  computeAiProfitSummary,
  computeAtwaterWarning,
  normalizeAiConfidence,
  normalizeAiNutritionLabel,
  normalizeAiRecognizedItems,
  type RawAiItemInput,
  type RawAiNutritionLabelInput,
} from "./aiFoodRecognition";
import { FoodEntrySchema, FoodItemSchema, FoodSourceSchema, type Macros, SavedMealItemSchema } from "./schemas";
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
      unrecognisedBarcodes: { uniqueCount: 0, totalMisses: 0, seenInWindowCount: 0, items: [] },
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
    // Alcoholic beverage (4.3% ABV pale ale): 4*0.4 + 0 + 4*3.5 + 7*3.4 = 39.4 kcal vs 42 kcal -> no warning
    assert.equal(computeAtwaterWarning({ kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 }), undefined);
    // Same drink without alcohol triggers Atwater warning (~16 kcal vs 42 kcal)
    assert.equal(typeof computeAtwaterWarning({ kcal: 42, protein: 0.4, fat: 0, carbs: 3.5 }), "string");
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

  it("preserves bounded per100g.fiber and omits missing, negative, or non-finite fiber", () => {
    const items = normalizeAiRecognizedItems([
      {
        name: "Oatmeal",
        estimatedGrams: 100,
        per100g: { kcal: 370, protein: 13, fat: 7, carbs: 60, fiber: 10.46 },
        confidence: "high",
      },
      {
        name: "Psyllium husk",
        estimatedGrams: 10,
        per100g: { kcal: 200, protein: 2, fat: 0, carbs: 5, fiber: 140 },
        confidence: "medium",
      },
      {
        name: "Chicken breast",
        estimatedGrams: 150,
        per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0, fiber: 0 },
        confidence: "high",
      },
      {
        name: "Invalid fiber values",
        estimatedGrams: 100,
        per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15, fiber: -3 },
        confidence: "medium",
      },
      {
        name: "NaN fiber",
        estimatedGrams: 100,
        per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15, fiber: Number.NaN },
        confidence: "medium",
      },
      {
        name: "String fiber",
        estimatedGrams: 100,
        per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15, fiber: "5" },
        confidence: "medium",
      },
    ]);

    assert.equal(items.length, 6);
    assert.equal(items[0]?.per100g.fiber, 10.5);
    assert.equal(items[1]?.per100g.fiber, 100);
    assert.equal(items[2]?.per100g.fiber, 0);
    assert.equal("fiber" in (items[3]?.per100g ?? {}), false);
    assert.equal("fiber" in (items[4]?.per100g ?? {}), false);
    assert.equal("fiber" in (items[5]?.per100g ?? {}), false);
  });

  it("preserves bounded per100g.alcohol, omits invalid alcohol, and uses 7 kcal/g in Atwater check", () => {
    const items = normalizeAiRecognizedItems([
      {
        name: "Hazy Day Pale Ale",
        estimatedGrams: 420,
        per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.39 },
        confidence: "high",
      },
      {
        name: "Over-proof alcohol clamped",
        estimatedGrams: 50,
        per100g: { kcal: 700, protein: 0, fat: 0, carbs: 0, alcohol: 150 },
        confidence: "medium",
      },
      {
        name: "Non-alcoholic beer",
        estimatedGrams: 500,
        per100g: { kcal: 24, protein: 0.3, fat: 0, carbs: 5.5, alcohol: 0 },
        confidence: "high",
      },
      {
        name: "Invalid alcohol",
        estimatedGrams: 100,
        per100g: { kcal: 100, protein: 5, fat: 2, carbs: 15, alcohol: -2 },
        confidence: "medium",
      },
    ]);

    assert.equal(items.length, 4);
    assert.equal(items[0]?.per100g.alcohol, 3.4);
    assert.equal(items[0]?.atwaterWarning, undefined);
    assert.equal(items[1]?.per100g.alcohol, 100);
    assert.equal(items[1]?.atwaterWarning, undefined);
    assert.equal(items[2]?.per100g.alcohol, 0);
    assert.equal("alcohol" in (items[3]?.per100g ?? {}), false);
  });

  it("backfills missing or zero per100g.alcohol from explicit % ABV when kcal surplus confirms ethanol", () => {
    // 1. Exact production red sangria case (~7% ABV in notes, alcohol omitted)
    const sangriaItems = normalizeAiRecognizedItems([
      {
        name: "Red sangria",
        estimatedGrams: 350,
        per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9, fiber: 0.1 },
        confidence: "medium",
        notes:
          "Assumes red wine mixed with citrus juice/sweetener and ice melt (~7% ABV). Ice is excluded from weight.",
      },
    ]);
    assert.equal(sangriaItems.length, 1);
    assert.equal(sangriaItems[0]?.per100g.alcohol, 5.5);
    assert.equal(sangriaItems[0]?.atwaterWarning, undefined);

    // 2. Decimal/comma ABV in notes or name (`4,5% vol`, `5.5% ABV`)
    const decimalItems = normalizeAiRecognizedItems([
      {
        name: "Cider 4,5% vol",
        estimatedGrams: 330,
        per100g: { kcal: 45, protein: 0, fat: 0, carbs: 4.5 },
        confidence: "high",
      },
      {
        name: "Craft IPA",
        estimatedGrams: 500,
        per100g: { kcal: 50, protein: 0.5, fat: 0, carbs: 4.2 },
        confidence: "high",
        notes: "Standard 5.5% ABV pale ale",
      },
    ]);
    assert.equal(decimalItems[0]?.per100g.alcohol, 3.6);
    assert.equal(decimalItems[0]?.atwaterWarning, undefined);
    assert.equal(decimalItems[1]?.per100g.alcohol, 4.3);
    assert.equal(decimalItems[1]?.atwaterWarning, undefined);

    // 3. Explicit per100g.alcohol === 0 with ~7% ABV and surplus kcal -> backfills 5.5
    const zeroAlcoholSangria = normalizeAiRecognizedItems([
      {
        name: "Red sangria",
        estimatedGrams: 350,
        per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9, fiber: 0.1, alcohol: 0 },
        confidence: "medium",
        notes: "Red wine punch (~7% ABV)",
      },
    ]);
    assert.equal(zeroAlcoholSangria[0]?.per100g.alcohol, 5.5);
    assert.equal(zeroAlcoholSangria[0]?.atwaterWarning, undefined);

    // 4. Non-alcoholic markers (0.0% ABV, alcohol-free, bezalkoholowe) -> does NOT backfill
    const nonAlcoholicItems = normalizeAiRecognizedItems([
      {
        name: "Zero beer 0.0% ABV",
        estimatedGrams: 500,
        per100g: { kcal: 45, protein: 0.2, fat: 0, carbs: 5, alcohol: 0 },
        confidence: "high",
      },
      {
        name: "Alcohol-free sangria",
        estimatedGrams: 300,
        per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9 },
        confidence: "medium",
        notes: "Normally 7% ABV, this version is alcohol-free",
      },
      {
        name: "Piwo bezalkoholowe",
        estimatedGrams: 500,
        per100g: { kcal: 45, protein: 0.2, fat: 0, carbs: 5 },
        confidence: "high",
        notes: "0,0% vol",
      },
    ]);
    assert.equal(nonAlcoholicItems[0]?.per100g.alcohol, 0);
    assert.equal(nonAlcoholicItems[1]?.per100g.alcohol, undefined);
    assert.equal(nonAlcoholicItems[2]?.per100g.alcohol, undefined);

    // 5. Already-present non-zero per100g.alcohol -> preserved untouched
    const existingAlcoholItems = normalizeAiRecognizedItems([
      {
        name: "Red wine 13% ABV",
        estimatedGrams: 150,
        per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 9.8 },
        confidence: "high",
        notes: "Estimated 13% ABV dry red wine",
      },
    ]);
    assert.equal(existingAlcoholItems[0]?.per100g.alcohol, 9.8);
    assert.equal(
      inferMissingAlcoholFromAbv({
        name: "Red wine 13% ABV",
        notes: "13% ABV",
        kcal: 85,
        protein: 0.1,
        fat: 0,
        carbs: 2.6,
        alcohol: 9.8,
      }),
      undefined,
    );

    // 6. Mentions ABV but NO calorie surplus (kcal already explained by macros) -> does NOT backfill
    const noSurplusItems = normalizeAiRecognizedItems([
      {
        name: "Rum cake",
        estimatedGrams: 100,
        per100g: { kcal: 320, protein: 5, fat: 12, carbs: 48 },
        confidence: "medium",
        notes: "Baked with 40% alc rum (ethanol baked off)",
      },
    ]);
    assert.equal(noSurplusItems[0]?.per100g.alcohol, undefined);
    assert.equal(noSurplusItems[0]?.atwaterWarning, undefined);

    // 7. Polish and label-first ABV wording all backfill accurately
    const polishAndLabelFirstNotes = [
      "Szacowana moc: 7% alk.",
      "Czerwona sangria, ok. 7% alkoholu",
      "Wino z owocami (7% obj.)",
      "Zawartość alkoholu ok. 7%",
      "Sangria, ABV ~7%",
      "Red wine punch, alc. 7%",
    ];
    for (const notes of polishAndLabelFirstNotes) {
      const [item] = normalizeAiRecognizedItems([
        {
          name: "Czerwona sangria",
          estimatedGrams: 350,
          per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9, fiber: 0.1, alcohol: 0 },
          confidence: "medium",
          notes,
        },
      ]);
      assert.equal(item?.per100g.alcohol, 5.5, `Expected 5.5 g/100g for note: ${notes}`);
      assert.equal(item?.atwaterWarning, undefined, `Expected no Atwater warning for note: ${notes}`);
    }

    // 8. "bez alkoholu" (with space) is treated as non-alcoholic even if note mentions another drink's ABV
    const [piwoBezAlkoholu] = normalizeAiRecognizedItems([
      {
        name: "Piwo bez alkoholu",
        estimatedGrams: 500,
        per100g: { kcal: 45, protein: 0.2, fat: 0, carbs: 5, alcohol: 0 },
        confidence: "high",
        notes: "zwykłe ma 5% vol",
      },
    ]);
    assert.equal(piwoBezAlkoholu?.per100g.alcohol, 0);

    // 9. Surplus cap: diluted sangria citing 12% ABV wine caps at surplus-supported ethanol (5.5 g, not 9.5 g)
    const [dilutedSangria] = normalizeAiRecognizedItems([
      {
        name: "Red sangria",
        estimatedGrams: 350,
        per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9 },
        confidence: "medium",
        notes: "Made with 12% ABV red wine, diluted with juice",
      },
    ]);
    assert.equal(dilutedSangria?.per100g.alcohol, 5.5);
    assert.equal(dilutedSangria?.atwaterWarning, undefined);

    // 10. 50% surplus threshold: 7% ABV implies 5.5g ethanol = 38.5 kcal; 50% threshold = 19.25 kcal
    assert.equal(
      inferMissingAlcoholFromAbv({
        name: "Drink",
        notes: "7% ABV",
        kcal: 55, // macroKcal = 36, surplus = 19 < 19.25 -> rejected
        protein: 0,
        fat: 0,
        carbs: 9,
      }),
      undefined,
    );
    assert.equal(
      inferMissingAlcoholFromAbv({
        name: "Drink",
        notes: "7% ABV",
        kcal: 56, // macroKcal = 36, surplus = 20 >= 19.25 -> capped to 20/7 = 2.9 g
        protein: 0,
        fat: 0,
        carbs: 9,
      }),
      2.9,
    );

    // 11. ABV bounds: 0.4% and 81% rejected; 0.5% and 80% accepted when surplus confirms
    assert.equal(
      inferMissingAlcoholFromAbv({ name: "Kombucha", notes: "0.4% ABV", kcal: 30, protein: 0, fat: 0, carbs: 2 }),
      undefined,
    );
    assert.equal(
      inferMissingAlcoholFromAbv({ name: "Low-ABV beer", notes: "0.5% ABV", kcal: 25, protein: 0, fat: 0, carbs: 5 }),
      0.4,
    );
    assert.equal(
      inferMissingAlcoholFromAbv({ name: "Spirit", notes: "80% ABV", kcal: 450, protein: 0, fat: 0, carbs: 0 }),
      63.1,
    );
    assert.equal(
      inferMissingAlcoholFromAbv({ name: "Overproof", notes: "81% ABV", kcal: 460, protein: 0, fat: 0, carbs: 0 }),
      undefined,
    );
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
          fiber: fc.oneof(fc.double({ min: -10, max: 150, noNaN: false }), fc.constant(undefined), fc.constant("bad")),
          alcohol: fc.oneof(
            fc.double({ min: -10, max: 150, noNaN: false }),
            fc.constant(undefined),
            fc.constant("bad"),
          ),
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
          if (item.per100g.fiber !== undefined) {
            assert.ok(item.per100g.fiber >= 0 && item.per100g.fiber <= 100);
          }
          if (item.per100g.alcohol !== undefined) {
            assert.ok(item.per100g.alcohol >= 0 && item.per100g.alcohol <= 100);
          }

          const expected =
            4 * item.per100g.protein + 9 * item.per100g.fat + 4 * item.per100g.carbs + 7 * (item.per100g.alcohol ?? 0);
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

  it("validates AI nutrition label request/response schemas and extended nutrition_label_ocr telemetry enum", () => {
    assert.equal(
      AiNutritionLabelRequestSchema.safeParse({
        imageBase64: "a".repeat(64),
        mimeType: "image/jpeg",
        locale: "pl",
      }).success,
      true,
    );
    assert.equal(
      AiNutritionLabelRequestSchema.safeParse({
        imageBase64: "QWJjZGVmZ2hpamtsbW5vcA==",
        mimeType: "image/webp",
      }).success,
      true,
    );
    assert.equal(
      AiNutritionLabelRequestSchema.safeParse({
        imageBase64: "data:image/jpeg;base64,AAAA",
        mimeType: "image/jpeg",
      }).success,
      false,
    );
    assert.equal(
      AiNutritionLabelRequestSchema.safeParse({
        imageBase64: "a".repeat(17),
        mimeType: "image/png",
      }).success,
      false,
    );
    assert.equal(
      AiNutritionLabelRequestSchema.safeParse({
        imageBase64: "a".repeat(64),
        mimeType: "image/gif",
      }).success,
      false,
    );

    const parsedResponse = AiNutritionLabelResponseSchema.safeParse({
      ok: true,
      per100g: {
        kcal: 365,
        protein: 12.4,
        fat: 7.1,
        carbs: 62.3,
        fiber: 8.5,
        sugars: 2.1,
        saturatedFat: 1.2,
        salt: 0.45,
      },
      servingGrams: 50,
      servingLabel: "porcja (50 g)",
      confidence: "high",
      warnings: [],
      model: "gemini-4-hydrogen",
    });
    assert.equal(parsedResponse.success, true);
    if (parsedResponse.success) {
      // Ensure AiNutritionLabelPer100g is assignable to Partial<Macros>.
      const partialMacros: Partial<Macros> = parsedResponse.data.per100g;
      assert.equal(partialMacros.kcal, 365);
    }

    assert.equal(AiNutritionLabelPer100gSchema.safeParse({ kcal: 901 }).success, false);
    assert.equal(AiNutritionLabelPer100gSchema.safeParse({ protein: 101 }).success, false);
    assert.equal(
      AiNutritionLabelResponseSchema.safeParse({
        ok: true,
        per100g: {},
        servingGrams: 0,
        confidence: "low",
        warnings: [],
        model: "gemini-4-hydrogen",
      }).success,
      false,
    );

    for (const result of [
      "success",
      "error",
      "ai_fallback_offered",
      "ai_fallback_success",
      "ai_fallback_error",
    ] as const) {
      assert.equal(APP_ANALYTICS_EVENT_SCHEMAS.nutrition_label_ocr.safeParse({ result }).success, true);
    }
    assert.equal(APP_ANALYTICS_EVENT_SCHEMAS.nutrition_label_ocr.safeParse({ result: "unknown" }).success, false);
  });

  it("normalizes AI nutrition labels: full label, rounding, serving default, partial downgrade, macro sum, bounds, Atwater, and confidence", () => {
    // 1. Valid full label with extended nutrients + serving
    const full = normalizeAiNutritionLabel({
      per100g: {
        kcal: 364.6,
        protein: 12.36,
        fat: 7.14,
        carbs: 62.31,
        fiber: 8.54,
        sugars: 2.06,
        saturatedFat: 1.16,
        salt: 0.456,
      },
      servingGrams: 49.6,
      servingLabel: "  1 batonik (50 g)  ",
      confidence: "high",
      warnings: ["  Glare near bottom row  ", "Glare near bottom row", "   "],
    });
    assert.deepEqual(full, {
      per100g: {
        kcal: 365,
        protein: 12.4,
        fat: 7.1,
        carbs: 62.3,
        fiber: 8.5,
        sugars: 2.1,
        saturatedFat: 1.2,
        salt: 0.46,
      },
      servingGrams: 50,
      servingLabel: "1 batonik (50 g)",
      confidence: "high",
      warnings: ["Glare near bottom row"],
    });

    // Default serving label when omitted; missing/invalid confidence normalizes to medium
    const defaultServing = normalizeAiNutritionLabel({
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servingGrams: 30.2,
    });
    assert.equal(defaultServing.servingGrams, 30);
    assert.equal(defaultServing.servingLabel, "porcja (30 g)");
    assert.equal(defaultServing.confidence, "medium");

    const unknownConfidence = normalizeAiNutritionLabel({
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      confidence: "very_high",
    });
    assert.equal(unknownConfidence.confidence, "medium");

    // 2. Partial label confidence downgrade
    const twoCore = normalizeAiNutritionLabel({
      per100g: { kcal: 250, protein: 15 },
      confidence: "high",
    });
    assert.equal(twoCore.confidence, "medium");

    const oneCore = normalizeAiNutritionLabel({
      per100g: { kcal: 250 },
      confidence: "high",
    });
    assert.equal(oneCore.confidence, "low");

    const zeroCore = normalizeAiNutritionLabel({
      per100g: null,
      confidence: "high",
    });
    assert.deepEqual(zeroCore.per100g, {});
    assert.equal(zeroCore.confidence, "low");

    // 3. >105g macro sum clears protein/fat/carbs and pushes warning
    const sumOverflow = normalizeAiNutritionLabel({
      per100g: { kcal: 500, protein: 40, fat: 40, carbs: 30, fiber: 5 },
      confidence: "high",
    });
    assert.equal(sumOverflow.per100g.kcal, 500);
    assert.equal(sumOverflow.per100g.protein, undefined);
    assert.equal(sumOverflow.per100g.fat, undefined);
    assert.equal(sumOverflow.per100g.carbs, undefined);
    assert.equal(sumOverflow.per100g.fiber, 5);
    assert.equal(sumOverflow.confidence, "low");
    assert.ok(sumOverflow.warnings.some((w) => w.includes(">105 g")));

    // 4. Out-of-range kcal and core macro rejection with warnings; negative/NaN ignored
    const outOfRange = normalizeAiNutritionLabel({
      per100g: {
        kcal: 950,
        protein: 120,
        fat: -5,
        carbs: Number.NaN,
        fiber: 150,
        salt: 101,
      },
      servingGrams: 5000,
      confidence: "high",
    });
    assert.deepEqual(outOfRange.per100g, {});
    assert.equal(outOfRange.servingGrams, undefined);
    assert.equal(outOfRange.servingLabel, undefined);
    assert.equal(outOfRange.confidence, "low");
    assert.ok(outOfRange.warnings.some((w) => w.includes("950 kcal/100g")));
    assert.ok(outOfRange.warnings.some((w) => w.includes("protein")));

    // 5. Atwater warning threshold: >15 kcal AND >25%
    // Small absolute diff (<=15 kcal) even if >25% should NOT trigger warning
    const smallAbsDiff = normalizeAiNutritionLabel({
      per100g: { kcal: 20, protein: 1, fat: 0, carbs: 1 }, // expected 8, absDiff=12 <= 15
      confidence: "high",
    });
    assert.equal(smallAbsDiff.atwaterWarning, undefined);
    assert.equal(smallAbsDiff.confidence, "high");

    // Large diff (>15 kcal AND >25%) triggers atwaterWarning and caps confidence at medium
    const atwaterMismatch = normalizeAiNutritionLabel({
      per100g: { kcal: 400, protein: 10, fat: 5, carbs: 10 }, // expected 125, absDiff=275, ratio=0.6875
      confidence: "high",
    });
    assert.ok(atwaterMismatch.atwaterWarning?.includes("400 kcal"));
    assert.ok(atwaterMismatch.atwaterWarning?.includes("125 kcal"));
    assert.equal(atwaterMismatch.confidence, "medium");

    // 6. Low-confidence and medium-confidence preservation from model
    const preservedLow = normalizeAiNutritionLabel({
      per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
      confidence: "low",
    });
    assert.equal(preservedLow.confidence, "low");

    const preservedMedium = normalizeAiNutritionLabel({
      per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
      confidence: "medium",
    });
    assert.equal(preservedMedium.confidence, "medium");

    const preservedLowOnPartial = normalizeAiNutritionLabel({
      per100g: { kcal: 165, protein: 31 },
      confidence: "low",
    });
    assert.equal(preservedLowOnPartial.confidence, "low");
  });

  it("property: normalizeAiNutritionLabel always returns schema-valid, physically bounded output", () => {
    const rawNumArb = fc.oneof(
      fc.double({ min: -50, max: 1200, noNaN: false }),
      fc.constant(null),
      fc.constant(undefined),
      fc.constant("12"),
    );
    const rawLabelArb: fc.Arbitrary<RawAiNutritionLabelInput> = fc.record({
      per100g: fc.oneof(
        fc.record({
          kcal: rawNumArb,
          protein: rawNumArb,
          fat: rawNumArb,
          carbs: rawNumArb,
          fiber: rawNumArb,
          sugars: rawNumArb,
          saturatedFat: rawNumArb,
          salt: rawNumArb,
        }),
        fc.constant(null),
      ),
      servingGrams: fc.oneof(fc.double({ min: -10, max: 3000, noNaN: false }), fc.constant(undefined)),
      servingLabel: fc.oneof(fc.string({ minLength: 0, maxLength: 120 }), fc.constant(undefined)),
      confidence: fc.oneof(fc.constant("high"), fc.constant("medium"), fc.constant("low"), fc.string()),
      warnings: fc.oneof(fc.array(fc.string({ minLength: 0, maxLength: 250 }), { maxLength: 15 }), fc.constant(null)),
    });

    fc.assert(
      fc.property(rawLabelArb, (raw) => {
        const result = normalizeAiNutritionLabel(raw);
        const parsed = AiNutritionLabelResponseSchema.safeParse({
          ok: true,
          ...result,
          model: "gemini-4-hydrogen",
        });
        assert.equal(parsed.success, true);
        const macroSum = (result.per100g.protein ?? 0) + (result.per100g.fat ?? 0) + (result.per100g.carbs ?? 0);
        assert.ok(macroSum <= 105);
        assert.ok(result.warnings.length <= 10);
      }),
      { numRuns: 150 },
    );
  });

  it("validates AI credit request constants, schemas, and pendingRequest balance extension", () => {
    assert.deepEqual(AI_CREDIT_REQUEST_PRESET_AMOUNTS, [50, 100, 200]);
    assert.equal(AI_CREDIT_REQUEST_MAX_NOTE_LENGTH, 240);
    assert.equal(AI_CREDIT_LOW_THRESHOLD, 5);
    assert.equal(AI_CREDIT_MAX_GRANT_AMOUNT, 10_000);

    // Preset amounts
    for (const amount of AI_CREDIT_REQUEST_PRESET_AMOUNTS) {
      assert.equal(AiCreditRequestAmountSchema.safeParse(amount).success, true);
    }
    assert.equal(AiCreditRequestAmountSchema.safeParse(25).success, false);
    assert.equal(AiCreditRequestAmountSchema.safeParse(150).success, false);
    assert.equal(AiCreditRequestAmountSchema.safeParse("100").success, false);

    // Statuses
    for (const status of ["pending", "approved", "declined"] as const) {
      assert.equal(AiCreditRequestStatusSchema.safeParse(status).success, true);
    }
    assert.equal(AiCreditRequestStatusSchema.safeParse("cancelled").success, false);

    // Create body trims note and enforces max length
    const parsedBody = AiCreditRequestCreateBodySchema.safeParse({
      requestedAmount: 100,
      note: "  logging lunches daily  ",
    });
    assert.equal(parsedBody.success, true);
    if (parsedBody.success) {
      assert.equal(parsedBody.data.requestedAmount, 100);
      assert.equal(parsedBody.data.note, "logging lunches daily");
    }
    assert.equal(AiCreditRequestCreateBodySchema.safeParse({ requestedAmount: 50 }).success, true);
    assert.equal(
      AiCreditRequestCreateBodySchema.safeParse({
        requestedAmount: 200,
        note: "x".repeat(AI_CREDIT_REQUEST_MAX_NOTE_LENGTH + 1),
      }).success,
      false,
    );
    assert.equal(AiCreditRequestCreateBodySchema.safeParse({ requestedAmount: 999 }).success, false);

    // Pending request + create response
    const pending = {
      id: "req-1",
      requestedAmount: 100,
      note: null,
      createdAt: "2026-12-29T12:00:00.000Z",
    };
    assert.equal(AiPendingCreditRequestSchema.safeParse(pending).success, true);
    assert.equal(AiPendingCreditRequestSchema.safeParse({ ...pending, note: "daily meals" }).success, true);
    assert.equal(AiPendingCreditRequestSchema.safeParse({ ...pending, id: "" }).success, false);
    assert.equal(AiPendingCreditRequestSchema.safeParse({ ...pending, requestedAmount: 0 }).success, false);
    assert.equal(
      AiCreditRequestCreateResponseSchema.safeParse({
        ok: true,
        alreadyPending: false,
        request: pending,
      }).success,
      true,
    );

    // Diagnostics action discriminated union
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({ action: "approve", requestId: "req-1" }).success,
      true,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({
        action: "approve",
        requestId: "req-1",
        grantAmount: 50,
      }).success,
      true,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({
        action: "approve",
        requestId: "req-1",
        grantAmount: AI_CREDIT_MAX_GRANT_AMOUNT,
      }).success,
      true,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({
        action: "approve",
        requestId: "req-1",
        grantAmount: 0,
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({
        action: "approve",
        requestId: "req-1",
        grantAmount: AI_CREDIT_MAX_GRANT_AMOUNT + 1,
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({
        action: "approve",
        requestId: "req-1",
        grantAmount: 10.5,
      }).success,
      false,
    );
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({ action: "decline", requestId: "req-1" }).success,
      true,
    );
    assert.equal(DiagnosticsAiCreditRequestActionSchema.safeParse({ action: "decline", requestId: "" }).success, false);
    assert.equal(
      DiagnosticsAiCreditRequestActionSchema.safeParse({ action: "unknown", requestId: "req-1" }).success,
      false,
    );

    // Balance response with pendingRequest (omitted, null, and object)
    const baseBalance = {
      ok: true as const,
      balance: 2,
      totalGranted: 100,
      totalSpent: 98,
      initialFreeGrant: 100,
    };
    assert.equal(AiCreditsBalanceResponseSchema.safeParse(baseBalance).success, true);
    assert.equal(AiCreditsBalanceResponseSchema.safeParse({ ...baseBalance, pendingRequest: null }).success, true);
    assert.equal(AiCreditsBalanceResponseSchema.safeParse({ ...baseBalance, pendingRequest: pending }).success, true);
  });
});

describe("capAiMealTotalGrams", () => {
  const food = (name: string, estimatedGrams: number, alcohol = 0) => ({
    name,
    estimatedGrams,
    per100g: { kcal: 100, protein: 5, fat: 2, carbs: 14, alcohol },
    confidence: "medium" as const,
  });

  it("leaves a meal within the cap unchanged", () => {
    const items = [food("Chicken", 150), food("Rice", 200)];
    const result = capAiMealTotalGrams(items);
    assert.deepEqual(result.items, items);
    assert.equal(result.scaledFromGrams, undefined);
  });

  it("scales food down proportionally to the cap and reports the original total", () => {
    const result = capAiMealTotalGrams([food("Pasta", 2000), food("Salad", 1000)]);
    assert.equal(result.scaledFromGrams, 3000);
    assert.deepEqual(
      result.items.map((item) => item.estimatedGrams),
      [1000, 500],
    );
    assert.equal(
      result.items.reduce((sum, item) => sum + item.estimatedGrams, 0),
      AI_MEAL_MAX_TOTAL_GRAMS,
    );
  });

  it("neither counts nor scales alcoholic drinks", () => {
    const beer = food("Beer", 1000, 3.9);
    const withinCap = capAiMealTotalGrams([food("Burger", 1200), beer]);
    assert.equal(withinCap.scaledFromGrams, undefined);

    const overCap = capAiMealTotalGrams([food("Platter", 3000), beer]);
    assert.equal(overCap.scaledFromGrams, 3000);
    assert.equal(overCap.items[0]?.estimatedGrams, AI_MEAL_MAX_TOTAL_GRAMS);
    assert.equal(overCap.items[1], beer);
  });

  it("never scales an item below 1 g", () => {
    const result = capAiMealTotalGrams([food("Roast", 4999), food("Herb", 1)]);
    assert.equal(result.items[1]?.estimatedGrams, 1);
  });
});
