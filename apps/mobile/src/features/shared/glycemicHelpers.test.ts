import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMealGlycemicSummary,
  POLISH_FOOD_STAPLES,
  type FoodEntry,
  type FoodItem,
  type RecentFood,
} from "@diana/contracts";
import {
  parseOptionalGlycemicIndex,
  resolveEntryGlycemicIndex,
  resolveFoodItemGlycemic,
  toGlycemicMealItems,
} from "./glycemicHelpers";

function makeEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "entry-1",
    date: "2026-12-27",
    hour: 8,
    foodId: "custom-unknown",
    name: "Test Food",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: 200,
    protein: 10,
    fat: 5,
    carbs: 30,
    loggedAt: "2026-12-27T08:00:00.000Z",
    ...overrides,
  };
}

function makeFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "food-1",
    name: "Rolled Oats",
    source: "polish-staples",
    per100g: {
      kcal: 366,
      protein: 11.9,
      fat: 7.2,
      carbs: 62.4,
      fiber: 10.1,
    },
    glycemicIndex: 55,
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 50,
    ...overrides,
  };
}

describe("glycemicHelpers", () => {
  it("resolves explicit glycemicIndex on FoodEntry before catalog or estimator", () => {
    const entry = makeEntry({ glycemicIndex: 42 });
    assert.deepEqual(resolveEntryGlycemicIndex(entry), { gi: 42, isEstimated: false });
  });

  it("falls back to customFoods -> recents -> POLISH_FOOD_STAPLES", () => {
    const customFood = makeFood({ id: "f-shared", glycemicIndex: 38 });
    const recentFood: RecentFood = {
      food: makeFood({ id: "f-shared", glycemicIndex: 62 }),
      lastUsedAt: "2026-12-27T08:00:00.000Z",
      useCount: 2,
      lastServingId: "g",
      lastAmount: 50,
    };
    const entry = makeEntry({ foodId: "f-shared", name: "Mystery item" });

    assert.deepEqual(resolveEntryGlycemicIndex(entry, [recentFood], [customFood]), { gi: 38, isEstimated: false });
    assert.deepEqual(resolveEntryGlycemicIndex(entry, [recentFood], []), { gi: 62, isEstimated: false });

    const staple = POLISH_FOOD_STAPLES.find((f) => f.glycemicIndex !== undefined);
    assert.ok(staple);
    const stapleEntry = makeEntry({ foodId: staple.id, name: staple.name });
    assert.deepEqual(resolveEntryGlycemicIndex(stapleEntry), {
      gi: Math.round(staple.glycemicIndex!),
      isEstimated: false,
    });
  });

  it("falls back to estimator using derived per-100g macros when unannotated", () => {
    const entry = makeEntry({
      foodId: "off-123",
      name: "Banan świeży",
      source: "openfoodfacts-pl",
      totalGrams: 120,
      carbs: 27.6,
      fiber: 3.1,
    });
    const resolved = resolveEntryGlycemicIndex(entry);
    assert.ok(resolved);
    assert.equal(resolved.isEstimated, true);
    assert.ok(resolved.gi >= 45 && resolved.gi <= 60);
  });

  it("computes live portion-scaled GL in resolveFoodItemGlycemic (worked oats example)", () => {
    const oats = makeFood();
    const result = resolveFoodItemGlycemic(oats, 50);
    assert.deepEqual(result, {
      gi: 55,
      gl: 17.2,
      giBand: "low",
      glBand: "medium",
      isEstimated: false,
    });
  });

  it("subtracts fiber for US Open Food Facts items in resolveFoodItemGlycemic", () => {
    const usOats = makeFood({
      source: "openfoodfacts-us",
      per100g: { kcal: 366, protein: 11.9, fat: 7.2, carbs: 66, fiber: 10 },
      glycemicIndex: 55,
    });
    const result = resolveFoodItemGlycemic(usOats, 50);
    // Available carbs = (66 - 10) * 0.5 = 28g; GL = round1(55 * 28 / 100) = 15.4
    assert.equal(result?.gl, 15.4);
  });

  it("maps entries and saved meal items cleanly for computeMealGlycemicSummary", () => {
    const customFood = makeFood({ id: "oats-custom", glycemicIndex: 55 });
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e1",
        foodId: "oats-custom",
        name: "Płatki owsiane",
        totalGrams: 50,
        carbs: 31.2,
      }),
      makeEntry({
        id: "e2",
        foodId: "off-banana",
        name: "Banan",
        source: "openfoodfacts-pl",
        totalGrams: 100,
        carbs: 22.8,
      }),
    ];

    const mealInputs = toGlycemicMealItems(entries, [], [customFood]);
    assert.equal(mealInputs[0]?.glycemicIndex, 55);
    assert.equal(mealInputs[1]?.glycemicIndex, undefined);
    assert.equal(mealInputs[0]?.kcal, 200);
    assert.equal(mealInputs[0]?.protein, 10);
    assert.equal(mealInputs[0]?.fat, 5);

    const summary = computeMealGlycemicSummary(mealInputs);
    assert.ok(summary);
    assert.equal(summary.isEstimated, true);
    assert.equal(summary.carbCoveragePct, 100);
  });

  it("returns null for calorie-only quick-add entries with 0 macros", () => {
    const quickAdd = makeEntry({
      foodId: "quick-lunch",
      name: "Obiad",
      source: "quick-add",
      kcal: 650,
      protein: 0,
      fat: 0,
      carbs: 0,
    });
    assert.equal(resolveEntryGlycemicIndex(quickAdd), null);
  });

  it("parses optional GI input bounds cleanly", () => {
    assert.deepEqual(parseOptionalGlycemicIndex(""), { value: undefined, valid: true });
    assert.deepEqual(parseOptionalGlycemicIndex("55"), { value: 55, valid: true });
    assert.deepEqual(parseOptionalGlycemicIndex("0"), { value: 0, valid: true });
    assert.deepEqual(parseOptionalGlycemicIndex("100"), { value: 100, valid: true });
    assert.deepEqual(parseOptionalGlycemicIndex("-1"), { value: undefined, valid: false });
    assert.deepEqual(parseOptionalGlycemicIndex("101"), { value: undefined, valid: false });
    assert.deepEqual(parseOptionalGlycemicIndex("abc"), { value: undefined, valid: false });
  });
});
