import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeEntryNutrition, computeMealGlycemicSummary, type FoodItem, type RecentFood } from "@diana/contracts";
import { toGlycemicMealItems } from "./glycemicHelpers";
import {
  evaluateFoodItemHealth,
  evaluateMealHealthForItems,
  evaluateSingleEntryHealth,
  hasActiveHealthPreferences,
  type HealthResolvableMealItem,
} from "./healthHelpers";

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

  describe("evaluateSingleEntryHealth", () => {
    it("returns null when no health profiles or allergens are active", () => {
      const summary = evaluateSingleEntryHealth({
        item: makeItem(),
        preferences: { enabledProfiles: [], enabledAllergens: [] },
      });
      assert.equal(summary, null);
    });

    it("evaluates contains, traces, and unverified allergens plus celiac and hashimoto profiles", () => {
      const cookie = makeItem({
        foodId: "cookie-1",
        name: "Ciastka korzenne",
        source: "openfoodfacts-pl",
        totalGrams: 50,
        kcal: 220,
        protein: 3,
        fat: 8,
        carbs: 34,
        sugars: 18,
        fiber: 1,
        novaGroup: 4,
        allergens: ["gluten"],
        traces: ["peanuts"],
        ingredientMetadataSource: "off-tags",
      });

      const summary = evaluateSingleEntryHealth({
        item: cookie,
        preferences: {
          enabledProfiles: ["celiac", "hashimoto"],
          enabledAllergens: ["gluten", "peanuts"],
        },
      });

      assert.ok(summary);
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "contains");
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "traces");
      assert.equal(summary.profileRatings.find((r) => r.profileId === "celiac")?.status, "avoid");
      assert.ok(summary.profileRatings.find((r) => r.profileId === "hashimoto"));

      const unverifiedItem = makeItem({
        foodId: "mystery-snack",
        name: "Batonik domowy",
        source: "custom",
        totalGrams: 40,
        kcal: 180,
        protein: 4,
        fat: 7,
        carbs: 25,
      });

      const unverifiedSummary = evaluateSingleEntryHealth({
        item: unverifiedItem,
        preferences: { enabledProfiles: ["celiac"], enabledAllergens: ["peanuts"] },
      });

      assert.ok(unverifiedSummary);
      assert.equal(unverifiedSummary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "unverified");
      assert.equal(unverifiedSummary.profileRatings.find((r) => r.profileId === "celiac")?.status, "check-label");
    });

    it("preserves atomic metadata resolution without leaking allergens from mismatched recents or customFoods", () => {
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

      const summary = evaluateSingleEntryHealth({
        item: cleanEntry,
        preferences: { enabledProfiles: ["celiac"], enabledAllergens: ["dairy", "gluten", "peanuts"] },
        recents: [
          {
            food: mismatchedCandidate,
            lastServingId: "g",
            lastAmount: 100,
            lastUsedAt: "2026-12-28T08:00:00.000Z",
            useCount: 1,
          },
        ],
        customFoods: [mismatchedCandidate],
      });

      assert.ok(summary);
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "dairy")?.status, "clear");
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "clear");
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "clear");
    });

    it("re-evaluates live when portion, macros, and GI change (Gingerbread Cookies 23g vs 60g)", () => {
      const smallPortion = makeItem({
        foodId: "gingerbread",
        name: "Gingerbread Cookies",
        source: "openfoodfacts-pl",
        totalGrams: 23,
        kcal: 93,
        protein: 2,
        fat: 3,
        carbs: 17,
        fiber: 1,
        glycemicIndex: 68,
        allergens: ["gluten"],
        ingredientMetadataSource: "off-tags",
      });

      const largePortion = makeItem({
        ...smallPortion,
        totalGrams: 60,
        kcal: 243,
        protein: 5.2,
        fat: 7.8,
        carbs: 44.3,
        fiber: 2.6,
      });

      const prefs = {
        enabledProfiles: ["insulin-resistance" as const],
        enabledAllergens: ["gluten" as const],
      };

      const smallSummary = evaluateSingleEntryHealth({ item: smallPortion, preferences: prefs });
      const largeSummary = evaluateSingleEntryHealth({ item: largePortion, preferences: prefs });

      assert.ok(smallSummary);
      assert.ok(largeSummary);

      const smallIr = smallSummary.profileRatings.find((r) => r.profileId === "insulin-resistance");
      const largeIr = largeSummary.profileRatings.find((r) => r.profileId === "insulin-resistance");
      assert.ok(smallIr);
      assert.ok(largeIr);
      assert.equal(smallIr.status, "moderate");
      assert.equal(largeIr.status, "limit");
      assert.equal(smallSummary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "contains");
    });

    it("falls back to customFoods glycemicIndex when entry glycemicIndex is omitted", () => {
      const entryWithoutGi = makeItem({
        foodId: "custom-rice-cake",
        name: "Custom Carb Bar",
        source: "custom",
        totalGrams: 100,
        kcal: 360,
        protein: 4,
        fat: 2,
        carbs: 80,
        fiber: 1,
        // glycemicIndex intentionally omitted (e.g. legacy entry or cleared GI input)
      });

      const customFoodWithHighGi: FoodItem = {
        id: "custom-rice-cake",
        name: "Custom Carb Bar",
        source: "custom",
        per100g: { kcal: 360, protein: 4, fat: 2, carbs: 80, fiber: 1 },
        glycemicIndex: 85,
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 100,
      };

      const summary = evaluateSingleEntryHealth({
        item: entryWithoutGi,
        preferences: { enabledProfiles: ["insulin-resistance"], enabledAllergens: [] },
        customFoods: [customFoodWithHighGi],
      });

      assert.ok(summary);
      const irRating = summary.profileRatings.find((r) => r.profileId === "insulin-resistance");
      assert.ok(irRating);
      assert.equal(irRating.status, "limit");
      assert.ok(irRating.drivers.some((d) => d.includes("GL")));
    });

    it("evaluates quick-add entries with live name and macros", () => {
      const quickAdd = makeItem({
        foodId: "quick-add-1",
        name: "Croissant z masłem",
        source: "quick-add",
        totalGrams: 100,
        kcal: 410,
        protein: 8,
        fat: 22,
        carbs: 45,
        fiber: 2,
      });

      const summary = evaluateSingleEntryHealth({
        item: quickAdd,
        preferences: { enabledProfiles: ["insulin-resistance"], enabledAllergens: ["gluten"] },
      });

      assert.ok(summary);
      assert.equal(summary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "contains");
      assert.ok(summary.profileRatings.some((r) => r.profileId === "insulin-resistance"));
    });
  });

  describe("evaluateFoodItemHealth", () => {
    const gingerbreadFood: FoodItem = {
      id: "gingerbread-food",
      name: "Gingerbread Cookies",
      source: "openfoodfacts-pl",
      category: "sweets",
      per100g: {
        kcal: 404,
        protein: 8.7,
        fat: 13,
        carbs: 73.9,
        fiber: 4.3,
        sugars: 28,
      },
      glycemicIndex: 68,
      novaGroup: 4,
      allergens: ["gluten"],
      traces: ["tree-nuts"],
      ingredientMetadataSource: "off-tags",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 23,
    };

    it("returns null when preferences are empty or totalGrams is non-positive/non-finite", () => {
      const nutrition = computeEntryNutrition(gingerbreadFood.per100g, 23);

      assert.equal(
        evaluateFoodItemHealth({
          food: gingerbreadFood,
          totalGrams: 23,
          nutrition,
          preferences: { enabledProfiles: [], enabledAllergens: [] },
        }),
        null,
      );

      for (const badGrams of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.equal(
          evaluateFoodItemHealth({
            food: gingerbreadFood,
            totalGrams: badGrams,
            nutrition,
            preferences: { enabledProfiles: ["insulin-resistance"], enabledAllergens: ["gluten"] },
          }),
          null,
        );
      }
    });

    it("evaluates allergens (contains, traces, unverified) and scales insulin-resistance with portion size", () => {
      const prefs = {
        enabledProfiles: ["insulin-resistance" as const, "celiac" as const, "hashimoto" as const],
        enabledAllergens: ["gluten" as const, "tree-nuts" as const],
      };

      const smallSummary = evaluateFoodItemHealth({
        food: gingerbreadFood,
        totalGrams: 23,
        nutrition: computeEntryNutrition(gingerbreadFood.per100g, 23),
        preferences: prefs,
      });

      const largeSummary = evaluateFoodItemHealth({
        food: gingerbreadFood,
        totalGrams: 60,
        nutrition: computeEntryNutrition(gingerbreadFood.per100g, 60),
        preferences: prefs,
      });

      assert.ok(smallSummary);
      assert.ok(largeSummary);

      assert.equal(smallSummary.allergenAlerts.find((a) => a.allergenId === "gluten")?.status, "contains");
      assert.equal(smallSummary.allergenAlerts.find((a) => a.allergenId === "tree-nuts")?.status, "traces");
      assert.equal(smallSummary.profileRatings.find((r) => r.profileId === "celiac")?.status, "avoid");
      assert.ok(smallSummary.profileRatings.find((r) => r.profileId === "hashimoto"));

      const smallIr = smallSummary.profileRatings.find((r) => r.profileId === "insulin-resistance");
      const largeIr = largeSummary.profileRatings.find((r) => r.profileId === "insulin-resistance");
      assert.ok(smallIr);
      assert.ok(largeIr);
      assert.equal(smallIr.status, "moderate");
      assert.equal(largeIr.status, "limit");

      const unverifiedFood: FoodItem = {
        id: "unverified-bar",
        name: "Batonik",
        source: "custom",
        per100g: { kcal: 420, protein: 10, fat: 15, carbs: 60 },
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 50,
      };
      const unverifiedSummary = evaluateFoodItemHealth({
        food: unverifiedFood,
        totalGrams: 50,
        nutrition: computeEntryNutrition(unverifiedFood.per100g, 50),
        preferences: { enabledProfiles: ["celiac"], enabledAllergens: ["peanuts"] },
      });
      assert.ok(unverifiedSummary);
      assert.equal(unverifiedSummary.allergenAlerts.find((a) => a.allergenId === "peanuts")?.status, "unverified");
      assert.equal(unverifiedSummary.profileRatings.find((r) => r.profileId === "celiac")?.status, "check-label");
    });
  });
});
