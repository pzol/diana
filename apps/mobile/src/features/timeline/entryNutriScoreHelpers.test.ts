import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry, FoodItem, RecentFood } from "@diana/contracts";
import { computeEntryNutriScore, computePreviewNutriScore } from "./entryNutriScoreHelpers";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "e1",
    date: "2026-12-30",
    hour: 8,
    foodId: "food-eggs",
    name: "Hard-boiled eggs",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 130,
    totalGrams: 130,
    kcal: 202,
    protein: 16.4,
    fat: 13.8,
    carbs: 1.4,
    loggedAt: "2026-12-30T08:00:00.000Z",
    ...overrides,
  };
}

function makeFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "food-eggs",
    name: "Hard-boiled eggs",
    source: "custom",
    per100g: {
      kcal: 155,
      protein: 12.6,
      fat: 10.6,
      carbs: 1.1,
      fiber: 0,
      sugars: 1.1,
      saturatedFat: 3.3,
      salt: 0.31,
    },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
    ...overrides,
  };
}

describe("computePreviewNutriScore", () => {
  it("returns null when system is off", () => {
    const result = computePreviewNutriScore(
      {
        totalGrams: 130,
        kcal: 202,
        protein: 16.4,
        fat: 13.8,
        carbs: 1.4,
      },
      "off",
    );
    assert.equal(result, null);
  });

  it("returns null for zero-calorie items such as water", () => {
    assert.equal(computePreviewNutriScore({ totalGrams: 250, kcal: 0, protein: 0, fat: 0, carbs: 0 }, "satiety"), null);
    assert.equal(
      computePreviewNutriScore({ totalGrams: 250, kcal: 0, protein: 0, fat: 0, carbs: 0 }, "nutriscore-2023"),
      null,
    );
  });

  it("returns null when totalGrams is zero", () => {
    assert.equal(
      computePreviewNutriScore({ totalGrams: 0, kcal: 100, protein: 10, fat: 2, carbs: 10 }, "satiety"),
      null,
    );
  });

  it("computes valid grades for satiety and nutriscore-2023", () => {
    const preview = {
      totalGrams: 130,
      kcal: 202,
      protein: 16.4,
      fat: 13.8,
      carbs: 1.4,
      fiber: 0,
      sugars: 1.4,
      saturatedFat: 4.3,
      salt: 0.4,
    };

    const satiety = computePreviewNutriScore(preview, "satiety");
    assert.ok(satiety);
    assert.equal(satiety.system, "satiety");
    assert.match(satiety.grade, /^[ABCDE]$/);
    assert.equal(satiety.isEstimated, false);

    const nutri2023 = computePreviewNutriScore(preview, "nutriscore-2023");
    assert.ok(nutri2023);
    assert.equal(nutri2023.system, "nutriscore-2023");
    assert.match(nutri2023.grade, /^[ABCDE]$/);
    assert.equal(nutri2023.isEstimated, false);
  });

  it("updates the returned score when live macro or portion preview values change", () => {
    const highProteinLowDensity = computePreviewNutriScore(
      {
        totalGrams: 200,
        kcal: 140,
        protein: 24,
        fat: 2,
        carbs: 6,
        fiber: 4,
        sugars: 2,
        saturatedFat: 0.5,
        salt: 0.2,
      },
      "satiety",
    );
    const sugaryDenseSnack = computePreviewNutriScore(
      {
        totalGrams: 100,
        kcal: 520,
        protein: 4,
        fat: 28,
        carbs: 62,
        fiber: 1,
        sugars: 45,
        saturatedFat: 12,
        salt: 0.8,
      },
      "satiety",
    );

    assert.ok(highProteinLowDensity);
    assert.ok(sugaryDenseSnack);
    assert.ok(highProteinLowDensity.score > sugaryDenseSnack.score);
    assert.notEqual(highProteinLowDensity.grade, sugaryDenseSnack.grade);

    const base2023 = computePreviewNutriScore(
      {
        totalGrams: 100,
        kcal: 200,
        protein: 15,
        fat: 4,
        carbs: 26,
        fiber: 6,
        sugars: 2,
        saturatedFat: 0.8,
        salt: 0.2,
      },
      "nutriscore-2023",
    );
    const editedHighSaltSugar2023 = computePreviewNutriScore(
      {
        totalGrams: 100,
        kcal: 480,
        protein: 4,
        fat: 22,
        carbs: 66,
        fiber: 0.5,
        sugars: 42,
        saturatedFat: 11,
        salt: 2.5,
      },
      "nutriscore-2023",
    );

    assert.ok(base2023);
    assert.ok(editedHighSaltSugar2023);
    assert.ok(editedHighSaltSugar2023.score > base2023.score);
    assert.notEqual(editedHighSaltSugar2023.grade, base2023.grade);
  });
});

describe("computeEntryNutriScore", () => {
  it("returns null when system is off", () => {
    const entry = makeEntry();
    assert.equal(computeEntryNutriScore(entry, "off", [], []), null);
  });

  it("returns null for zero-calorie entries such as water", () => {
    const water = makeEntry({
      foodId: "water",
      name: "Water",
      totalGrams: 250,
      amount: 250,
      kcal: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
    });
    assert.equal(computeEntryNutriScore(water, "satiety", [], []), null);
    assert.equal(computeEntryNutriScore(water, "nutriscore-2023", [], []), null);
  });

  it("returns valid grades for satiety and nutriscore-2023 for a real food entry", () => {
    const entry = makeEntry({
      fiber: 0,
      sugars: 1.4,
      saturatedFat: 4.3,
      salt: 0.4,
    });

    const satiety = computeEntryNutriScore(entry, "satiety", [], []);
    assert.ok(satiety);
    assert.equal(satiety.system, "satiety");
    assert.match(satiety.grade, /^[ABCDE]$/);
    assert.equal(satiety.isEstimated, false);

    const nutri2023 = computeEntryNutriScore(entry, "nutriscore-2023", [], []);
    assert.ok(nutri2023);
    assert.equal(nutri2023.system, "nutriscore-2023");
    assert.match(nutri2023.grade, /^[ABCDE]$/);
    assert.equal(nutri2023.isEstimated, false);
  });

  it("backfills missing extended nutrients from customFoods and removes isEstimated", () => {
    const entryWithoutExtended = makeEntry();
    const customFood = makeFood();

    const withoutBackfillSatiety = computeEntryNutriScore(entryWithoutExtended, "satiety", [], []);
    const withBackfillSatiety = computeEntryNutriScore(entryWithoutExtended, "satiety", [], [customFood]);

    assert.ok(withoutBackfillSatiety);
    assert.ok(withBackfillSatiety);
    assert.equal(withoutBackfillSatiety.isEstimated, true);
    assert.equal(withBackfillSatiety.isEstimated, false);
    assert.deepEqual(withBackfillSatiety.missingNutrients, []);

    const withoutBackfill2023 = computeEntryNutriScore(entryWithoutExtended, "nutriscore-2023", [], []);
    const withBackfill2023 = computeEntryNutriScore(entryWithoutExtended, "nutriscore-2023", [], [customFood]);

    assert.ok(withoutBackfill2023);
    assert.ok(withBackfill2023);
    assert.equal(withoutBackfill2023.isEstimated, true);
    assert.equal(withBackfill2023.isEstimated, false);
    assert.deepEqual(withBackfill2023.missingNutrients, []);
  });

  it("backfills missing extended nutrients from recents and removes isEstimated", () => {
    const entryWithoutExtended = makeEntry();
    const recent: RecentFood = {
      food: makeFood(),
      lastUsedAt: "2026-12-30T08:00:00.000Z",
      useCount: 3,
      lastServingId: "g",
      lastAmount: 130,
    };

    const withoutBackfill = computeEntryNutriScore(entryWithoutExtended, "nutriscore-2023", [], []);
    const withRecentsBackfill = computeEntryNutriScore(entryWithoutExtended, "nutriscore-2023", [recent], []);

    assert.ok(withoutBackfill);
    assert.ok(withRecentsBackfill);
    assert.equal(withoutBackfill.isEstimated, true);
    assert.equal(withRecentsBackfill.isEstimated, false);
    assert.deepEqual(withRecentsBackfill.missingNutrients, []);
  });

  it("grades quick-add entries with kcal > 0 as estimated and does not backfill from customFoods", () => {
    const quickAdd = makeEntry({
      source: "quick-add",
      foodId: "food-eggs",
      name: "Quick Add",
      kcal: 300,
      protein: 20,
      fat: 10,
      carbs: 32,
    });
    const customFood = makeFood();

    const satiety = computeEntryNutriScore(quickAdd, "satiety", [], [customFood]);
    assert.ok(satiety);
    assert.match(satiety.grade, /^[ABCDE]$/);
    assert.equal(satiety.isEstimated, true);

    const nutri2023 = computeEntryNutriScore(quickAdd, "nutriscore-2023", [], [customFood]);
    assert.ok(nutri2023);
    assert.match(nutri2023.grade, /^[ABCDE]$/);
    assert.equal(nutri2023.isEstimated, true);
  });
});
