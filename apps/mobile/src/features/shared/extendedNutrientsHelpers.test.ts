import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FoodEntry, FoodItem, RecentFood } from "@diana/contracts";
import {
  formatCompactAlcohol,
  formatExtendedNutrientsSummary,
  resolveEntryExtendedNutrients,
} from "./extendedNutrientsHelpers";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "entry-1",
    date: "2026-12-27",
    hour: 8,
    foodId: "custom-psyllium",
    name: "Psyllium Husk Powder",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 12,
    totalGrams: 12,
    kcal: 40,
    protein: 0,
    fat: 0,
    carbs: 11,
    loggedAt: "2026-12-27T08:00:00.000Z",
    ...overrides,
  };
}

function makeFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "food-1",
    name: "Test Food",
    source: "custom",
    per100g: {
      kcal: 200,
      protein: 10,
      fat: 5,
      carbs: 25,
    },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 100,
    ...overrides,
  };
}

function makeRecent(food: FoodItem): RecentFood {
  return {
    food,
    lastServingId: "g",
    lastAmount: 100,
    lastUsedAt: "2026-12-27T08:00:00.000Z",
    useCount: 1,
  };
}

describe("formatExtendedNutrientsSummary", () => {
  it("formats all 4 extended nutrients in canonical order", () => {
    const result = formatExtendedNutrientsSummary({
      salt: 0.01,
      saturatedFat: 1.5,
      sugars: 4.2,
      fiber: 10.2,
    });
    assert.equal(result, "Fiber 11g · Sugars 5g · Sat. fat 2g · Salt 0.01g");
  });

  it("formats a partial subset and omits undefined fields", () => {
    assert.equal(formatExtendedNutrientsSummary({ fiber: 6.4, salt: 0.25 }), "Fiber 7g · Salt 0.25g");
    assert.equal(formatExtendedNutrientsSummary({ sugars: 12 }), "Sugars 12g");
  });

  it("preserves genuine zero values", () => {
    const result = formatExtendedNutrientsSummary({
      fiber: 10.2,
      sugars: 0,
      saturatedFat: 0,
      salt: 0,
    });
    assert.equal(result, "Fiber 11g · Sugars 0g · Sat. fat 0g · Salt 0g");
  });

  it("rounds salt to two decimal places", () => {
    assert.equal(formatExtendedNutrientsSummary({ salt: 0.006 }), "Salt 0.01g");
    assert.equal(formatExtendedNutrientsSummary({ salt: 0.154 }), "Salt 0.15g");
    assert.equal(formatExtendedNutrientsSummary({ salt: 0.15 }), "Salt 0.15g");
  });

  it("returns null when all extended nutrients are undefined", () => {
    assert.equal(formatExtendedNutrientsSummary({}), null);
  });

  it("formats positive alcohol by default and when showAlcohol is true", () => {
    assert.equal(formatExtendedNutrientsSummary({ alcohol: 14.3 }), "Alcohol 14.3g");
    assert.equal(formatExtendedNutrientsSummary({ alcohol: 14 }, { showAlcohol: true }), "Alcohol 14g");
    assert.equal(
      formatExtendedNutrientsSummary({ fiber: 1.2, sugars: 3.5, alcohol: 14.28 }),
      "Fiber 2g · Sugars 4g · Alcohol 14.3g",
    );
  });

  it("omits alcohol when zero, undefined, or showAlcohol is false", () => {
    assert.equal(formatExtendedNutrientsSummary({ alcohol: 0 }), null);
    assert.equal(formatExtendedNutrientsSummary({ fiber: 3, alcohol: 0 }), "Fiber 3g");
    assert.equal(formatExtendedNutrientsSummary({ alcohol: 14.3 }, { showAlcohol: false }), null);
    assert.equal(
      formatExtendedNutrientsSummary({ fiber: 3, sugars: 2, alcohol: 14.3 }, { showAlcohol: false }),
      "Fiber 3g · Sugars 2g",
    );
  });

  it("omits fiber when omitFiber is true while preserving other extended nutrients", () => {
    assert.equal(
      formatExtendedNutrientsSummary({ fiber: 0, sugars: 0.4, saturatedFat: 3.1, salt: 0.36 }, { omitFiber: true }),
      "Sugars 1g · Sat. fat 4g · Salt 0.36g",
    );
    assert.equal(formatExtendedNutrientsSummary({ fiber: 5 }, { omitFiber: true }), null);
    assert.equal(
      formatExtendedNutrientsSummary({ fiber: 5, alcohol: 10 }, { showAlcohol: true, omitFiber: true }),
      "Alcohol 10g",
    );
    assert.equal(formatExtendedNutrientsSummary({ fiber: 5, sugars: 2 }, { omitFiber: false }), "Fiber 5g · Sugars 2g");
  });
});

describe("resolveEntryExtendedNutrients", () => {
  it("scales stored extended nutrients up and down (Psyllium Husk Powder 12g -> 24g and 6g)", () => {
    const psylliumEntry = makeEntry({
      totalGrams: 12,
      amount: 12,
      fiber: 10.2,
      sugars: 0,
      saturatedFat: 0,
      salt: 0.01,
    });

    const doubled = resolveEntryExtendedNutrients(psylliumEntry, 24);
    assert.deepEqual(doubled, {
      fiber: 20.4,
      sugars: 0,
      saturatedFat: 0,
      salt: 0.02,
    });
    assert.equal(formatExtendedNutrientsSummary(doubled), "Fiber 21g · Sugars 0g · Sat. fat 0g · Salt 0.02g");

    const halved = resolveEntryExtendedNutrients(psylliumEntry, 6);
    assert.deepEqual(halved, {
      fiber: 5.1,
      sugars: 0,
      saturatedFat: 0,
      salt: 0.01,
    });
  });

  it("returns quick-add extended nutrients unscaled, or empty when none stored", () => {
    const quickWithExtended = makeEntry({
      source: "quick-add",
      totalGrams: 100,
      fiber: 8.5,
      sugars: 3.2,
      salt: 0.45,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(quickWithExtended, 250), {
      fiber: 8.5,
      sugars: 3.2,
      salt: 0.45,
    });

    const quickWithoutExtended = makeEntry({
      source: "quick-add",
      totalGrams: 100,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(quickWithoutExtended, 250), {});
  });

  it("falls back to customFoods, recents, and POLISH_FOOD_STAPLES when entry lacks extended nutrients", () => {
    const customFood = makeFood({
      id: "custom-granola",
      per100g: {
        kcal: 420,
        protein: 9,
        fat: 14,
        carbs: 62,
        fiber: 8,
        sugars: 15,
        saturatedFat: 2.4,
        salt: 0.3,
      },
    });
    const customEntry = makeEntry({
      foodId: "custom-granola",
      source: "custom",
      totalGrams: 50,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(customEntry, 50, [], [customFood]), {
      fiber: 4,
      sugars: 7.5,
      saturatedFat: 1.2,
      salt: 0.15,
    });

    const recentFood = makeFood({
      id: "off-12345",
      source: "openfoodfacts-pl",
      per100g: {
        kcal: 300,
        protein: 12,
        fat: 8,
        carbs: 40,
        fiber: 6,
        sugars: 4,
        saturatedFat: 1.5,
        salt: 0.8,
      },
    });
    const recentEntry = makeEntry({
      foodId: "off-12345",
      source: "openfoodfacts-pl",
      totalGrams: 100,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(recentEntry, 50, [makeRecent(recentFood)], []), {
      fiber: 3,
      sugars: 2,
      saturatedFat: 0.8,
      salt: 0.4,
    });

    // Fallback to POLISH_FOOD_STAPLES: pl-jajko-kurze has per100g fiber: 0, sugars: 0.4, saturatedFat: 3.1, salt: 0.36
    const stapleEntry = makeEntry({
      foodId: "pl-jajko-kurze",
      source: "polish-staples",
      totalGrams: 56,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(stapleEntry, 100, [], []), {
      fiber: 0,
      sugars: 0.4,
      saturatedFat: 3.1,
      salt: 0.36,
    });
  });

  it("applies fallback precedence customFoods > recents > POLISH_FOOD_STAPLES", () => {
    const entry = makeEntry({
      foodId: "pl-jajko-kurze",
      source: "polish-staples",
      totalGrams: 100,
    });

    const customOverride = makeFood({
      id: "pl-jajko-kurze",
      per100g: {
        kcal: 143,
        protein: 12.6,
        fat: 9.5,
        carbs: 0.7,
        fiber: 9,
      },
    });
    const recentOverride = makeFood({
      id: "pl-jajko-kurze",
      per100g: {
        kcal: 143,
        protein: 12.6,
        fat: 9.5,
        carbs: 0.7,
        fiber: 5,
      },
    });

    // customFoods wins over recents and POLISH_FOOD_STAPLES
    assert.deepEqual(resolveEntryExtendedNutrients(entry, 100, [makeRecent(recentOverride)], [customOverride]), {
      fiber: 9,
    });

    // recents wins over POLISH_FOOD_STAPLES
    assert.deepEqual(resolveEntryExtendedNutrients(entry, 100, [makeRecent(recentOverride)], []), {
      fiber: 5,
    });
  });

  it("skips a stale recent without extended nutrients and falls through to POLISH_FOOD_STAPLES", () => {
    const entry = makeEntry({
      foodId: "pl-jajko-kurze",
      source: "polish-staples",
      totalGrams: 100,
    });
    const staleRecent = makeFood({
      id: "pl-jajko-kurze",
      source: "polish-staples",
      per100g: { kcal: 143, protein: 12.6, fat: 9.5, carbs: 0.7 },
    });

    assert.deepEqual(resolveEntryExtendedNutrients(entry, 100, [makeRecent(staleRecent)], []), {
      fiber: 0,
      sugars: 0.4,
      saturatedFat: 3.1,
      salt: 0.36,
    });
  });

  it("uses ratio 1 when entry.totalGrams is 0 or negative", () => {
    const zeroGramEntry = makeEntry({
      totalGrams: 0,
      fiber: 6.5,
      salt: 0.12,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(zeroGramEntry, 50), {
      fiber: 6.5,
      salt: 0.12,
    });
  });

  it("returns empty object when neither entry nor catalog has extended nutrients", () => {
    const noExtendedFood = makeFood({
      id: "plain-food",
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
    });
    const entryWithCatalogMatch = makeEntry({ foodId: "plain-food", totalGrams: 100 });
    assert.deepEqual(resolveEntryExtendedNutrients(entryWithCatalogMatch, 100, [], [noExtendedFood]), {});

    const unknownEntry = makeEntry({ foodId: "does-not-exist", totalGrams: 100 });
    assert.deepEqual(resolveEntryExtendedNutrients(unknownEntry, 100, [], []), {});
  });

  it("scales alcohol for normal entries and preserves alcohol unscaled for quick-add entries", () => {
    const beerEntry = makeEntry({
      foodId: "custom-beer",
      name: "Pale Ale",
      totalGrams: 420,
      amount: 420,
      alcohol: 14.3,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(beerEntry, 210), {
      alcohol: 7.2,
    });

    const quickAlcohol = makeEntry({
      source: "quick-add",
      totalGrams: 100,
      fiber: 0,
      alcohol: 15.5,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(quickAlcohol, 300), {
      fiber: 0,
      alcohol: 15.5,
    });
  });

  it("falls back to customFoods alcohol when entry lacks stored alcohol", () => {
    const wineFood = makeFood({
      id: "custom-wine",
      per100g: {
        kcal: 85,
        protein: 0.1,
        fat: 0,
        carbs: 2.6,
        alcohol: 10.3,
      },
    });
    const wineEntry = makeEntry({
      foodId: "custom-wine",
      totalGrams: 150,
    });
    assert.deepEqual(resolveEntryExtendedNutrients(wineEntry, 150, [], [wineFood]), {
      alcohol: 15.5,
    });
  });
});

describe("formatCompactAlcohol", () => {
  it("formats positive alcohol when showAlcohol is true", () => {
    assert.equal(formatCompactAlcohol(21.5, true), "Alc 21.5g");
    assert.equal(formatCompactAlcohol(14.28, true), "Alc 14.3g");
    assert.equal(formatCompactAlcohol(14, true), "Alc 14g");
  });

  it("returns null when showAlcohol is false or alcohol is zero/missing", () => {
    assert.equal(formatCompactAlcohol(21.5, false), null);
    assert.equal(formatCompactAlcohol(0, true), null);
    assert.equal(formatCompactAlcohol(undefined, true), null);
    assert.equal(formatCompactAlcohol(-2, true), null);
    assert.equal(formatCompactAlcohol(Number.NaN, true), null);
  });
});
