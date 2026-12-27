import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { normalizeAiRecognizedItems } from "./aiFoodRecognition";
import { normalizeCuratedFoodItem } from "./curatedFoods";
import {
  classifyDailyGlBand,
  classifyFoodGlBand,
  classifyGiBand,
  computeAvailableCarbs,
  computeDailyGlycemicSummary,
  computeFoodGlycemicLoad,
  computeMealGlycemicSummary,
  estimateFoodGlycemicIndex,
  normalizeGlycemicIndex,
  resolveMealItemGi,
} from "./glycemicIndex";
import { SharedMealItemSchema } from "./share";

describe("glycemicIndex core math & bands", () => {
  test("computeAvailableCarbs distinguishes EU/Polish vs US-style sources (openfoodfacts-us, fatsecret)", () => {
    assert.equal(computeAvailableCarbs(31.2, 5.3, "polish-staples"), 31.2);
    assert.equal(computeAvailableCarbs(31.2, 5.3, "openfoodfacts-pl"), 31.2);
    assert.equal(computeAvailableCarbs(31.2, 5.3, "custom"), 31.2);
    assert.equal(computeAvailableCarbs(31.2, 5.3, "openfoodfacts-us"), 25.9);
    assert.equal(computeAvailableCarbs(31.2, 5.3, "fatsecret"), 25.9);
    // Clamps to 0 when fiber exceeds carbs
    assert.equal(computeAvailableCarbs(4, 6, "openfoodfacts-us"), 0);
    assert.equal(computeAvailableCarbs(4, 6, "fatsecret"), 0);
    // Handles missing fiber on US-style foods
    assert.equal(computeAvailableCarbs(20, undefined, "openfoodfacts-us"), 20);
    assert.equal(computeAvailableCarbs(20, undefined, "fatsecret"), 20);
  });

  test("classifyGiBand boundaries: <= 55 low, 56..69 medium, >= 70 high", () => {
    assert.equal(classifyGiBand(0), "low");
    assert.equal(classifyGiBand(55), "low");
    assert.equal(classifyGiBand(56), "medium");
    assert.equal(classifyGiBand(69), "medium");
    assert.equal(classifyGiBand(70), "high");
    assert.equal(classifyGiBand(100), "high");
  });

  test("classifyFoodGlBand boundaries: <= 10 low, >10..<20 medium, >= 20 high", () => {
    assert.equal(classifyFoodGlBand(0), "low");
    assert.equal(classifyFoodGlBand(10), "low");
    assert.equal(classifyFoodGlBand(10.1), "medium");
    assert.equal(classifyFoodGlBand(19.9), "medium");
    assert.equal(classifyFoodGlBand(20), "high");
  });

  test("classifyDailyGlBand boundaries: < 80 low, 80..<120 medium, >= 120 high", () => {
    assert.equal(classifyDailyGlBand(0), "low");
    assert.equal(classifyDailyGlBand(79.9), "low");
    assert.equal(classifyDailyGlBand(80), "medium");
    assert.equal(classifyDailyGlBand(119.9), "medium");
    assert.equal(classifyDailyGlBand(120), "high");
  });

  test("worked example 1: Rolled oats 50 g (GI 55, carbs 31.2 g) -> GL 17.2 (Medium)", () => {
    const avail = computeAvailableCarbs(31.2, 5.3, "polish-staples");
    const gl = computeFoodGlycemicLoad(55, avail);
    assert.equal(gl, 17.2);
    assert.equal(classifyGiBand(55), "low");
    assert.equal(classifyFoodGlBand(gl), "medium");
  });

  test("worked example 2: Breakfast meal (Skyr + Oats + Blueberries) -> GI 51 (Low), GL 26.1 (High)", () => {
    const summary = computeMealGlycemicSummary([
      {
        name: "Skyr naturalny",
        totalGrams: 200,
        carbs: 8.2,
        fiber: 0,
        source: "polish-staples",
        glycemicIndex: 30,
      },
      {
        name: "Płatki owsiane górskie",
        totalGrams: 50,
        carbs: 31.2,
        fiber: 5.3,
        source: "polish-staples",
        glycemicIndex: 55,
      },
      {
        name: "Borówki amerykańskie",
        totalGrams: 100,
        carbs: 12.1,
        fiber: 2.4,
        source: "polish-staples",
        glycemicIndex: 53,
      },
    ]);

    assert.ok(summary !== null);
    assert.equal(summary.mealGI, 51);
    assert.equal(summary.mealGL, 26.1);
    assert.equal(summary.giBand, "low");
    assert.equal(summary.glBand, "high");
    assert.equal(summary.totalAvailableCarbs, 51.5);
    assert.equal(summary.coveredAvailableCarbs, 51.5);
    assert.equal(summary.carbCoveragePct, 100);
    assert.equal(summary.isEstimated, false);
    assert.equal(summary.items.length, 3);
    assert.equal(summary.items[0]?.gl, 2.5);
    assert.equal(summary.items[1]?.gl, 17.2);
    assert.equal(summary.items[2]?.gl, 6.4);
  });

  test("worked example 3: Chicken breast 150 g + olive oil -> GI 0 (Low), GL 0 (Low), exact", () => {
    const summary = computeMealGlycemicSummary([
      {
        name: "Pierś z kurczaka",
        totalGrams: 150,
        carbs: 0,
        fiber: 0,
        source: "polish-staples",
      },
      {
        name: "Oliwa z oliwek",
        totalGrams: 10,
        carbs: 0,
        fiber: 0,
        source: "polish-staples",
      },
    ]);

    assert.ok(summary !== null);
    assert.equal(summary.mealGI, 0);
    assert.equal(summary.mealGL, 0);
    assert.equal(summary.giBand, "low");
    assert.equal(summary.glBand, "low");
    assert.equal(summary.carbCoveragePct, 100);
    assert.equal(summary.isEstimated, false);
  });
});

describe("estimateFoodGlycemicIndex", () => {
  test("returns explicit GI as exact (isEstimated: false)", () => {
    const res = estimateFoodGlycemicIndex({
      name: "Anything",
      glycemicIndex: 42,
      per100g: { carbs: 50 },
    });
    assert.deepEqual(res, { gi: 42, isEstimated: false });
  });

  test("returns GI 0 exact when available carbs per 100g < 1", () => {
    const res = estimateFoodGlycemicIndex({
      name: "Unknown oil",
      per100g: { carbs: 0.5, fiber: 0 },
    });
    assert.deepEqual(res, { gi: 0, isEstimated: false });

    const usRes = estimateFoodGlycemicIndex({
      name: "US Psyllium Husk",
      source: "openfoodfacts-us",
      per100g: { carbs: 80, fiber: 79.5 },
    });
    assert.deepEqual(usRes, { gi: 0, isEstimated: false });

    const fsRes = estimateFoodGlycemicIndex({
      name: "FatSecret Psyllium Husk",
      source: "fatsecret",
      per100g: { carbs: 80, fiber: 79.5 },
    });
    assert.deepEqual(fsRes, { gi: 0, isEstimated: false });
  });

  test("matches specific Polish & English food patterns before general ones", () => {
    const rye = estimateFoodGlycemicIndex({
      name: "Chleb żytni razowy na zakwasie",
      per100g: { carbs: 45, fiber: 7, sugars: 2 },
    });
    const white = estimateFoodGlycemicIndex({
      name: "Chleb pszenny tostowy",
      per100g: { carbs: 50, fiber: 2, sugars: 3 },
    });
    assert.ok(rye !== null && rye.isEstimated);
    assert.ok(white !== null && white.isEstimated);
    assert.ok(rye.gi < white.gi, `Expected rye GI (${rye.gi}) < white bread GI (${white.gi})`);

    const darkChoc = estimateFoodGlycemicIndex({
      name: "Czekolada gorzka 85%",
      per100g: { carbs: 20, fiber: 11, sugars: 14 },
    });
    const milkChoc = estimateFoodGlycemicIndex({
      name: "Czekolada mleczna z orzechami",
      per100g: { carbs: 55, fiber: 2, sugars: 50 },
    });
    assert.ok(darkChoc !== null && milkChoc !== null);
    assert.ok(darkChoc.gi < milkChoc.gi);

    const brownRice = estimateFoodGlycemicIndex({
      name: "Ryż brązowy naturalny",
      per100g: { carbs: 72, fiber: 3.5, sugars: 0.5 },
    });
    const whiteRice = estimateFoodGlycemicIndex({
      name: "Ryż biały długoziarnisty",
      per100g: { carbs: 78, fiber: 1, sugars: 0.2 },
    });
    assert.ok(brownRice !== null && whiteRice !== null);
    assert.ok(brownRice.gi < whiteRice.gi);

    const wholePasta = estimateFoodGlycemicIndex({
      name: "Makaron pełnoziarnisty penne",
      per100g: { carbs: 65, fiber: 8, sugars: 2.5 },
    });
    const regPasta = estimateFoodGlycemicIndex({
      name: "Makaron spaghetti",
      per100g: { carbs: 72, fiber: 3, sugars: 2.5 },
    });
    assert.ok(wholePasta !== null && regPasta !== null);
    assert.ok(wholePasta.gi < regPasta.gi);
  });

  test("returns null for unrecognized high-carb products", () => {
    const res = estimateFoodGlycemicIndex({
      name: "Tajemniczy produkt XYZ 3000",
      per100g: { carbs: 42, fiber: 2, sugars: 10 },
    });
    assert.equal(res, null);
  });

  test("normalizeGlycemicIndex validates 0..100 and rounds finite numbers", () => {
    assert.equal(normalizeGlycemicIndex(0), 0);
    assert.equal(normalizeGlycemicIndex(54.6), 55);
    assert.equal(normalizeGlycemicIndex(100), 100);
    assert.equal(normalizeGlycemicIndex(-1), undefined);
    assert.equal(normalizeGlycemicIndex(101), undefined);
    assert.equal(normalizeGlycemicIndex(Number.NaN), undefined);
    assert.equal(normalizeGlycemicIndex(Number.POSITIVE_INFINITY), undefined);
    assert.equal(normalizeGlycemicIndex("55"), undefined);
    assert.equal(normalizeGlycemicIndex(undefined), undefined);
  });

  test("matches food name before category and ignores broad mixed categories like Pieczywo i zboża", () => {
    const cases = [
      { name: "Ryż basmati", expectedGi: 56 },
      { name: "Makaron", expectedGi: 50 },
      { name: "Płatki owsiane", expectedGi: 55 },
      { name: "Kasza gryczana", expectedGi: 54 },
    ] as const;

    for (const { name, expectedGi } of cases) {
      const res = estimateFoodGlycemicIndex({
        name,
        category: "Pieczywo i zboża",
        per100g: { carbs: 65, fiber: 3, sugars: 1 },
      });
      assert.ok(res !== null, `Expected match for ${name}`);
      assert.equal(res.gi, expectedGi, `Expected ${name} to match own rule (${expectedGi}), got ${res.gi}`);
      assert.equal(res.isEstimated, true);
    }

    const unknownInMixedCat = estimateFoodGlycemicIndex({
      name: "Tajemniczy wyrób XYZ",
      category: "Pieczywo i zboża",
      per100g: { carbs: 50, fiber: 2, sugars: 2 },
    });
    assert.equal(unknownInMixedCat, null);
  });

  test("rule ordering, exclusions, and Polish inflections match expected foods", () => {
    const table: ReadonlyArray<{
      name: string;
      carbs: number;
      fiber?: number;
      sugars?: number;
      expectedGi: number | null;
    }> = [
      { name: "Dr Pepper", carbs: 10, sugars: 10, expectedGi: 69 }, // 63 + 6 (high sugar, low fiber)
      { name: "Cherry Cola", carbs: 10.6, sugars: 10.6, expectedGi: 69 },
      { name: "Lemoniada malinowa", carbs: 9, sugars: 9, expectedGi: 69 },
      { name: "Fanta Pomarańczowa", carbs: 11, sugars: 11, expectedGi: 69 },
      { name: "Sok jabłkowy", carbs: 11, sugars: 10, expectedGi: 58 }, // 52 + 6
      { name: "Cheesecake", carbs: 32, fiber: 0.5, sugars: 20, expectedGi: 59 }, // 55 + 4
      { name: "Pasta jajeczna", carbs: 4, fiber: 0, sugars: 1, expectedGi: 25 },
      { name: "Pasta z makreli", carbs: 3, fiber: 0, sugars: 1, expectedGi: 25 },
      { name: "Sugar free gum", carbs: 60, fiber: 0, sugars: 0, expectedGi: null },
      { name: "Rice milk", carbs: 9.5, fiber: 0, sugars: 4, expectedGi: 82 },
      { name: "Napój sojowy", carbs: 3, fiber: 0.5, sugars: 2.5, expectedGi: 29 }, // 32 - 3 (fiber/carb >= 0.15)
      { name: "Fasolka szparagowa", carbs: 7, fiber: 3, sugars: 3, expectedGi: 15 },
      { name: "Sos pomidorowy", carbs: 8, fiber: 1.5, sugars: 5, expectedGi: 56 }, // 55 - 3 (fiber) + 4 (sugars)
      { name: "Makaronu pełnoziarnistego", carbs: 65, fiber: 8, sugars: 2.5, expectedGi: 42 },
      { name: "Tortille", carbs: 52, fiber: 3, sugars: 3, expectedGi: 62 },
      { name: "Winogrona", carbs: 17, fiber: 0.9, sugars: 16, expectedGi: 59 }, // 53 + 6 (high sugar)
      { name: "Nektarynka", carbs: 10.5, fiber: 1.7, sugars: 7.9, expectedGi: 32 }, // 35 - 3 (fiber)
      { name: "Grapefruit", carbs: 8.1, fiber: 1.6, sugars: 7, expectedGi: 22 }, // 25 - 3 (fiber)
      { name: "Pestki dyni", carbs: 10.7, fiber: 6, sugars: 1.4, expectedGi: 15 }, // 20 - 5 (high fiber)
      { name: "Pumpkin seeds", carbs: 10.7, fiber: 6, sugars: 1.4, expectedGi: 15 },
      { name: "Pączek z marmoladą", carbs: 50, fiber: 1.5, sugars: 18, expectedGi: 68 },
    ];

    for (const row of table) {
      const res = estimateFoodGlycemicIndex({
        name: row.name,
        per100g: {
          carbs: row.carbs,
          ...(row.fiber !== undefined ? { fiber: row.fiber } : {}),
          ...(row.sugars !== undefined ? { sugars: row.sugars } : {}),
        },
      });
      if (row.expectedGi === null) {
        assert.equal(res, null, `Expected ${row.name} to return null, got ${JSON.stringify(res)}`);
      } else {
        assert.ok(res !== null, `Expected ${row.name} to match GI ${row.expectedGi}, got null`);
        assert.equal(res.gi, row.expectedGi, `Expected ${row.name} GI=${row.expectedGi}, got ${res.gi}`);
        assert.equal(res.isEstimated, true);
      }
    }
  });

  test("resolveMealItemGi scales portion macros and rejects calorie-only quick-add", () => {
    const resolved = resolveMealItemGi({
      name: "Ryż basmati",
      category: "Pieczywo i zboża",
      totalGrams: 50,
      carbs: 38,
      fiber: 0.7,
    });
    assert.deepEqual(resolved, { gi: 56, isEstimated: true });

    const quickAdd = resolveMealItemGi({
      name: "Obiad w restauracji",
      totalGrams: 100,
      carbs: 0,
      protein: 0,
      fat: 0,
      kcal: 800,
      source: "quick-add",
    });
    assert.equal(quickAdd, null);
  });
});

describe("meal & daily summaries edge cases", () => {
  test("returns null for empty items or 0% coverage on carb-containing meal", () => {
    assert.equal(computeMealGlycemicSummary([]), null);
    assert.equal(computeDailyGlycemicSummary([]), null);

    const uncovered = computeMealGlycemicSummary([
      {
        name: "Tajemniczy produkt XYZ",
        totalGrams: 100,
        carbs: 40,
        source: "openfoodfacts-pl",
      },
    ]);
    assert.equal(uncovered, null);
  });

  test("returns null when totalAvailableCarbs >= 1 but coveredAvailableCarbs < 1 (0.7g egg + 60g unknown dish)", () => {
    const items = [
      {
        name: "Jajko kurze",
        totalGrams: 100,
        carbs: 0.7,
        source: "polish-staples" as const,
        glycemicIndex: 0,
      },
      {
        name: "Tajemnicze danie XYZ",
        totalGrams: 300,
        carbs: 60,
        source: "custom" as const,
      },
    ];
    assert.equal(computeMealGlycemicSummary(items), null);
    assert.equal(computeDailyGlycemicSummary(items), null);
  });

  test("handles calorie-only quick-add alone (returns null) and mixed with normal food (isEstimated = true)", () => {
    const quickAddOnly = [
      {
        name: "Quick add 800 kcal",
        totalGrams: 100,
        carbs: 0,
        protein: 0,
        fat: 0,
        kcal: 800,
        source: "quick-add" as const,
      },
    ];
    assert.equal(computeMealGlycemicSummary(quickAddOnly), null);
    assert.equal(computeDailyGlycemicSummary(quickAddOnly), null);

    const mixedWithCarbs = [
      {
        name: "Płatki owsiane",
        totalGrams: 50,
        carbs: 31.2,
        fiber: 5.3,
        source: "polish-staples" as const,
        glycemicIndex: 55,
      },
      ...quickAddOnly,
    ];
    const mealSummary = computeMealGlycemicSummary(mixedWithCarbs);
    assert.ok(mealSummary !== null);
    assert.equal(mealSummary.mealGI, 55);
    assert.equal(mealSummary.mealGL, 17.2);
    assert.equal(mealSummary.isEstimated, true);
    assert.equal(mealSummary.items[1]?.gi, null);

    const dailySummary = computeDailyGlycemicSummary(mixedWithCarbs);
    assert.ok(dailySummary !== null);
    assert.equal(dailySummary.dailyGL, 17.2);
    assert.equal(dailySummary.isEstimated, true);

    const mixedWithZeroCarbFood = [
      {
        name: "Pierś z kurczaka",
        totalGrams: 150,
        carbs: 0,
        source: "polish-staples" as const,
        glycemicIndex: 0,
      },
      ...quickAddOnly,
    ];
    const zeroCarbMeal = computeMealGlycemicSummary(mixedWithZeroCarbFood);
    assert.ok(zeroCarbMeal !== null);
    assert.equal(zeroCarbMeal.mealGI, 0);
    assert.equal(zeroCarbMeal.mealGL, 0);
    assert.equal(zeroCarbMeal.isEstimated, true);
  });

  test("tracks partial carb coverage and marks isEstimated = true", () => {
    const summary = computeMealGlycemicSummary([
      {
        name: "Ryż biały",
        totalGrams: 100,
        carbs: 30,
        source: "polish-staples",
        glycemicIndex: 73,
      },
      {
        name: "Tajemniczy sos XYZ",
        totalGrams: 50,
        carbs: 10,
        source: "openfoodfacts-pl",
      },
    ]);

    assert.ok(summary !== null);
    assert.equal(summary.mealGI, 73);
    assert.equal(summary.totalAvailableCarbs, 40);
    assert.equal(summary.coveredAvailableCarbs, 30);
    assert.equal(summary.carbCoveragePct, 75);
    assert.equal(summary.isEstimated, true);
    assert.equal(summary.items[1]?.gi, null);
    assert.equal(summary.items[1]?.gl, null);
  });

  test("computeDailyGlycemicSummary classifies daily GL band", () => {
    const daily = computeDailyGlycemicSummary([
      { name: "Oats", totalGrams: 100, carbs: 60, glycemicIndex: 55 }, // GL 33.0
      { name: "Rice", totalGrams: 100, carbs: 80, glycemicIndex: 73 }, // GL 58.4
    ]);
    assert.ok(daily !== null);
    assert.equal(daily.dailyGL, 91.4);
    assert.equal(daily.glBand, "medium");
    assert.equal(daily.carbCoveragePct, 100);
    assert.equal(daily.isEstimated, false);
  });
});

describe("contract schema extensions for glycemicIndex", () => {
  test("SharedMealItemSchema accepts optional glycemicIndex and rejects out-of-range", () => {
    const valid = SharedMealItemSchema.parse({
      foodId: "pl-platki-owsiane",
      name: "Płatki owsiane",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 50,
      totalGrams: 50,
      kcal: 183,
      protein: 6,
      fat: 3.6,
      carbs: 31.2,
      glycemicIndex: 55,
    });
    assert.equal(valid.glycemicIndex, 55);

    assert.throws(() =>
      SharedMealItemSchema.parse({
        foodId: "pl-platki-owsiane",
        name: "Płatki owsiane",
        source: "polish-staples",
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 50,
        totalGrams: 50,
        kcal: 183,
        protein: 6,
        fat: 3.6,
        carbs: 31.2,
        glycemicIndex: 105,
      }),
    );
  });

  test("normalizeCuratedFoodItem forwards glycemicIndex when present", () => {
    const item = normalizeCuratedFoodItem({
      id: "curated-oats",
      name: "Oats",
      per100g: { kcal: 366, protein: 12, fat: 7, carbs: 62 },
      glycemicIndex: 55,
    });
    assert.equal(item.glycemicIndex, 55);
  });

  test("normalizeAiRecognizedItems clamps and rounds glycemicIndex", () => {
    const items = normalizeAiRecognizedItems([
      {
        name: "Oats",
        estimatedGrams: 50,
        per100g: { kcal: 366, protein: 12, fat: 7, carbs: 62 },
        glycemicIndex: 54.6,
        confidence: "high",
      },
      {
        name: "Glucose",
        estimatedGrams: 20,
        per100g: { kcal: 400, protein: 0, fat: 0, carbs: 100 },
        glycemicIndex: 120,
        confidence: "medium",
      },
      {
        name: "Steak",
        estimatedGrams: 150,
        per100g: { kcal: 200, protein: 26, fat: 10, carbs: 0 },
        glycemicIndex: -5,
        confidence: "high",
      },
    ]);
    assert.equal(items[0]?.glycemicIndex, 55);
    assert.equal(items[1]?.glycemicIndex, 100);
    assert.equal(items[2]?.glycemicIndex, 0);
  });
});
