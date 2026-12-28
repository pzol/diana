import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeMealGlycemicSummary, type FoodItem, type RecentFood } from "@diana/contracts";
import { toGlycemicMealItems } from "./glycemicHelpers";
import { evaluateMealHealthForItems, hasActiveHealthPreferences, type HealthResolvableMealItem } from "./healthHelpers";

function makeItem(overrides: Partial<HealthResolvableMealItem> = {}): HealthResolvableMealItem {
  return {
    foodId: "food-1",
    name: "Napój owsiany bez laktozy",
    source: "openfoodfacts-pl",
    totalGrams: 200,
    kcal: 90,
    protein: 2,
    fat: 3,
    carbs: 14,
    ...overrides,
  };
}

describe("healthHelpers", () => {
  it("hasActiveHealthPreferences detects active profiles or allergens", () => {
    assert.equal(hasActiveHealthPreferences({ enabledProfiles: [], enabledAllergens: [] }), false);
    assert.equal(hasActiveHealthPreferences({ enabledProfiles: ["hashimoto"], enabledAllergens: [] }), true);
    assert.equal(hasActiveHealthPreferences({ enabledProfiles: [], enabledAllergens: ["dairy"] }), true);
  });

  it("treats food health metadata atomically and does not inherit allergens when entry has ingredientMetadataSource", () => {
    const cleanEntry = makeItem({
      foodId: "shared-id",
      name: "Ryż biały gotowany",
      novaGroup: 1,
      ingredientMetadataSource: "curated",
    });

    const mismatchedCandidate: FoodItem = {
      id: "shared-id",
      name: "Ryż biały gotowany",
      source: "openfoodfacts-pl",
      per100g: { kcal: 130, protein: 2.7, fat: 0.3, carbs: 28 },
      novaGroup: 4,
      allergens: ["dairy", "gluten"],
      traces: ["peanuts"],
      ingredientMetadataSource: "off-tags",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    const recents: RecentFood[] = [
      {
        food: mismatchedCandidate,
        lastServingId: "g",
        lastAmount: 100,
        lastUsedAt: "2026-12-28T08:00:00.000Z",
        useCount: 1,
      },
    ];

    const summary = evaluateMealHealthForItems({
      items: [cleanEntry],
      preferences: { enabledProfiles: ["celiac"], enabledAllergens: ["dairy", "gluten"] },
      recents,
      customFoods: [mismatchedCandidate],
    });

    assert.ok(summary);
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "dairy")?.status, "clear");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "clear");
  });

  it("falls back atomically to candidate food metadata when entry has no ingredientMetadataSource", () => {
    const legacyEntry = makeItem({
      foodId: "legacy-cookie",
      name: "Herbatnik",
      source: "openfoodfacts-pl",
    });

    const customCandidate: FoodItem = {
      id: "legacy-cookie",
      name: "Herbatnik",
      source: "openfoodfacts-pl",
      per100g: { kcal: 440, protein: 7, fat: 14, carbs: 70 },
      novaGroup: 4,
      allergens: ["gluten"],
      ingredientMetadataSource: "off-tags",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 30,
    };

    const recentCandidate: FoodItem = {
      ...customCandidate,
      allergens: ["dairy"],
      traces: ["peanuts"],
      ingredientMetadataSource: "off-ingredients",
    };

    const summary = evaluateMealHealthForItems({
      items: [legacyEntry],
      preferences: { enabledProfiles: [], enabledAllergens: ["gluten", "dairy", "peanuts"] },
      customFoods: [customCandidate],
      recents: [
        {
          food: recentCandidate,
          lastServingId: "g",
          lastAmount: 30,
          lastUsedAt: "2026-12-28T08:00:00.000Z",
          useCount: 1,
        },
      ],
    });

    assert.ok(summary);
    // Uses customCandidate as one atomic unit: gluten is "contains", dairy & peanuts from recentCandidate are NOT mixed in
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "contains");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "dairy")?.status, "clear");
    assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "clear");
  });

  it("evaluates glycemic load for insulin-resistance when mealGlycemic is passed", () => {
    const highGlItem = makeItem({
      foodId: "white-rice",
      name: "Ryż jaśminowy",
      source: "polish-staples",
      totalGrams: 250,
      kcal: 325,
      protein: 6,
      fat: 0.5,
      carbs: 72,
      fiber: 1,
      sugars: 0.5,
      glycemicIndex: 80,
      novaGroup: 1,
      ingredientMetadataSource: "curated",
    });

    const mealGlycemic = computeMealGlycemicSummary(toGlycemicMealItems([highGlItem]));
    assert.ok(mealGlycemic);
    assert.ok(mealGlycemic.mealGL >= 20);

    const summary = evaluateMealHealthForItems({
      items: [highGlItem],
      preferences: { enabledProfiles: ["insulin-resistance"], enabledAllergens: [] },
      mealGlycemic,
    });

    assert.ok(summary);
    const irRating = summary.profileRatings.find((r) => r.profileId === "insulin-resistance");
    assert.ok(irRating);
    assert.equal(irRating.status, "limit");
    assert.ok(irRating.drivers.some((d) => d.includes("GL")));
  });
});
