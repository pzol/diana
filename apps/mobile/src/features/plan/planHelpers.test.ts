import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodItem, ServingOption } from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import {
  areAllBundlesSelected,
  bundleItemsToSavedMealItems,
  countActiveAdvancedFilters,
  cycleSavedMealItemUnit,
  describeBulkRemoveAction,
  describeBulkRemoveUndoLabel,
  EMPTY_FREQUENT_MEAL_FILTERS,
  filterFrequentMeals,
  foodToSavedMealItem,
  getSelectedBundles,
  hasAnyActiveFilter,
  parseFilterNumber,
  sortFrequentMeals,
  stepSavedMealItem,
  toggleSelectAllBundles,
} from "./planHelpers";

function makeBundle(overrides: Partial<FrequentMealBundle> & { id: string }): FrequentMealBundle {
  return {
    signature: `sig-${overrides.id}`,
    saved: false,
    title: `Meal ${overrides.id}`,
    typicalHour: 12,
    timesLogged: 2,
    lastLoggedDate: "2026-12-20",
    totals: { kcal: 400, protein: 30, fat: 10, carbs: 40 },
    items: [],
    ...overrides,
  };
}

describe("planHelpers", () => {
  describe("filterFrequentMeals", () => {
    const breakfast = makeBundle({
      id: "bfast",
      title: "PZO PSY Breakfast",
      typicalHour: 8,
      totals: { kcal: 483, protein: 68, fat: 2, carbs: 55 },
      items: [
        {
          foodId: "f1",
          name: "Skyr",
          source: "polish-staples",
          servingId: "s1",
          amount: 1,
          servingLabel: "150g",
          servingGrams: 150,
          totalGrams: 150,
          kcal: 100,
          protein: 18,
          fat: 0,
          carbs: 6,
        },
        {
          foodId: "f2",
          name: "Jagody leśne",
          source: "polish-staples",
          servingId: "s1",
          amount: 1,
          servingLabel: "100g",
          servingGrams: 100,
          totalGrams: 100,
          kcal: 50,
          protein: 1,
          fat: 0,
          carbs: 12,
        },
      ],
    });
    const lunch = makeBundle({
      id: "lunch",
      title: "Chicken Bowl",
      typicalHour: 13,
      totals: { kcal: 620, protein: 52, fat: 18, carbs: 60 },
      items: [
        {
          foodId: "f3",
          name: "Kurczak grillowany",
          source: "polish-staples",
          servingId: "s1",
          amount: 1,
          servingLabel: "200g",
          servingGrams: 200,
          totalGrams: 200,
          kcal: 300,
          protein: 45,
          fat: 5,
          carbs: 0,
        },
      ],
    });
    const snack = makeBundle({
      id: "snack",
      title: "Afternoon Shake",
      typicalHour: 16,
      totals: { kcal: 220, protein: 30, fat: 3, carbs: 15 },
    });
    const dinner = makeBundle({
      id: "dinner",
      title: "Łosoś z ryżem",
      typicalHour: 19,
      totals: { kcal: 740, protein: 42, fat: 32, carbs: 70 },
    });
    const all = [breakfast, lunch, snack, dinner];

    it("filters by name and ingredient as you type with Polish diacritic folding", () => {
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, query: "losos" }).map((b) => b.id),
        ["dinner"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, query: "jagody lesne" }).map((b) => b.id),
        ["bfast"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, query: "skyr pzo" }).map((b) => b.id),
        ["bfast"],
      );
    });

    it("filters by time of day", () => {
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, timeOfDay: "morning" }).map((b) => b.id),
        ["bfast"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, timeOfDay: "midday" }).map((b) => b.id),
        ["lunch"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, timeOfDay: "afternoon" }).map((b) => b.id),
        ["snack"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, timeOfDay: "evening" }).map((b) => b.id),
        ["dinner"],
      );
    });

    it("filters by calorie range and macro bounds combined", () => {
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, minKcal: 400, maxKcal: 650 }).map((b) => b.id),
        ["bfast", "lunch"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, minProtein: 50, maxFat: 10 }).map((b) => b.id),
        ["bfast"],
      );
      assert.deepEqual(
        filterFrequentMeals(all, { ...EMPTY_FREQUENT_MEAL_FILTERS, maxCarbs: 20 }).map((b) => b.id),
        ["snack"],
      );
    });

    it("parses filter numbers and counts active filters accurately", () => {
      assert.equal(parseFilterNumber(""), null);
      assert.equal(parseFilterNumber("  "), null);
      assert.equal(parseFilterNumber("-5"), null);
      assert.equal(parseFilterNumber("abc"), null);
      assert.equal(parseFilterNumber("450"), 450);
      assert.equal(parseFilterNumber("32,5"), 32.5);

      assert.equal(countActiveAdvancedFilters(EMPTY_FREQUENT_MEAL_FILTERS), 0);
      assert.equal(hasAnyActiveFilter(EMPTY_FREQUENT_MEAL_FILTERS), false);
      assert.equal(hasAnyActiveFilter({ ...EMPTY_FREQUENT_MEAL_FILTERS, query: "skyr" }), true);
      assert.equal(
        countActiveAdvancedFilters({
          ...EMPTY_FREQUENT_MEAL_FILTERS,
          timeOfDay: "morning",
          minKcal: 300,
          minProtein: 40,
        }),
        3,
      );
    });
  });

  describe("sortFrequentMeals", () => {
    const dinner5 = makeBundle({
      id: "dinner5",
      title: "Dinner",
      typicalHour: 18,
      timesLogged: 5,
      saved: true,
      savedMealId: "dinner5",
    });
    const breakfast4 = makeBundle({
      id: "bfast4",
      title: "Breakfast",
      typicalHour: 8,
      timesLogged: 4,
      saved: true,
      savedMealId: "bfast4",
    });
    const breakfast7 = makeBundle({ id: "bfast7", title: "Oats", typicalHour: 8, timesLogged: 7 });
    const lunch3 = makeBundle({ id: "lunch3", title: "Lunch", typicalHour: 13, timesLogged: 3 });

    it("defaults to hour ascending, then frequency descending", () => {
      const input = [dinner5, breakfast4, lunch3, breakfast7];
      const sorted = sortFrequentMeals(input);
      assert.deepEqual(
        sorted.map((b) => b.id),
        ["bfast7", "bfast4", "lunch3", "dinner5"],
      );
      // Does not mutate input
      assert.deepEqual(
        input.map((b) => b.id),
        ["dinner5", "bfast4", "lunch3", "bfast7"],
      );
    });

    it("sorts by frequency descending, then hour ascending when mode is frequency", () => {
      const lunch4 = makeBundle({ id: "lunch4", title: "Lunch 4x", typicalHour: 13, timesLogged: 4 });
      const sorted = sortFrequentMeals([dinner5, lunch4, breakfast4, breakfast7], "frequency");
      assert.deepEqual(
        sorted.map((b) => b.id),
        ["bfast7", "dinner5", "bfast4", "lunch4"],
      );
    });

    it("breaks equal hour and frequency ties by saved, recency, then title", () => {
      const autoRecent = makeBundle({
        id: "auto",
        title: "A Meal",
        typicalHour: 9,
        timesLogged: 3,
        lastLoggedDate: "2026-12-25",
      });
      const savedOlder = makeBundle({
        id: "saved",
        title: "Z Meal",
        typicalHour: 9,
        timesLogged: 3,
        saved: true,
        savedMealId: "saved",
        lastLoggedDate: "2026-12-10",
      });
      const autoOlder = makeBundle({
        id: "autoOld",
        title: "B Meal",
        typicalHour: 9,
        timesLogged: 3,
        lastLoggedDate: "2026-12-15",
      });
      const sorted = sortFrequentMeals([autoOlder, autoRecent, savedOlder], "hour-frequency");
      assert.deepEqual(
        sorted.map((b) => b.id),
        ["saved", "auto", "autoOld"],
      );
    });
  });

  describe("selection helpers", () => {
    const a = makeBundle({ id: "a", saved: true, savedMealId: "a" });
    const b = makeBundle({ id: "b", saved: false });
    const all = [a, b];

    it("filters selected bundles to visible list", () => {
      const res = getSelectedBundles(all, new Set(["a", "stale-id"]));
      assert.deepEqual(
        res.map((x) => x.id),
        ["a"],
      );
    });

    it("detects when all bundles are selected and toggles all/none", () => {
      assert.equal(areAllBundlesSelected([], new Set()), false);
      assert.equal(areAllBundlesSelected(all, new Set(["a"])), false);
      assert.equal(areAllBundlesSelected(all, new Set(["a", "b"])), true);

      const selectedAll = toggleSelectAllBundles(all, new Set(["a"]));
      assert.deepEqual([...selectedAll], ["a", "b"]);

      const cleared = toggleSelectAllBundles(all, selectedAll);
      assert.equal(cleared.size, 0);
    });

    it("describes bulk remove actions and undo labels accurately", () => {
      assert.deepEqual(describeBulkRemoveAction([a]), {
        label: "Delete",
        icon: "trash",
        savedCount: 1,
        hiddenCount: 0,
      });
      assert.deepEqual(describeBulkRemoveAction([b]), {
        label: "Hide",
        icon: "eyeOff",
        savedCount: 0,
        hiddenCount: 1,
      });
      assert.deepEqual(describeBulkRemoveAction([a, b]), {
        label: "Delete / Hide",
        icon: "trash",
        savedCount: 1,
        hiddenCount: 1,
      });
      assert.deepEqual(describeBulkRemoveAction([]), {
        label: "Delete / Hide",
        icon: "trash",
        savedCount: 0,
        hiddenCount: 0,
      });

      assert.equal(describeBulkRemoveUndoLabel(1, 0, "Breakfast"), 'Deleted "Breakfast"');
      assert.equal(describeBulkRemoveUndoLabel(0, 1, "Lunch"), 'Hidden "Lunch"');
      assert.equal(describeBulkRemoveUndoLabel(2, 0), "Deleted 2 saved meals");
      assert.equal(describeBulkRemoveUndoLabel(0, 3), "Hidden 3 frequent meals");
      assert.equal(describeBulkRemoveUndoLabel(2, 1), "Removed 3 meals (2 deleted, 1 hidden)");
    });
  });

  describe("EditMealSheet item helpers (extended nutrients)", () => {
    const richFood: FoodItem = {
      id: "food-rye-bread",
      name: "Chleb żytni",
      source: "custom",
      per100g: {
        kcal: 220,
        protein: 6.5,
        fat: 1.5,
        carbs: 44,
        fiber: 8.4,
        sugars: 2.6,
        saturatedFat: 0.4,
        salt: 1.24,
      },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "slice", label: "kromka", grams: 40 },
      ],
      defaultServingId: "slice",
      defaultAmount: 2,
    };

    const minimalFood: FoodItem = {
      id: "food-plain",
      name: "Plain Food",
      source: "custom",
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "portion", label: "porcja", grams: 50 },
      ],
      defaultServingId: "portion",
      defaultAmount: 1,
    };

    it("preserves extended nutrients when opening a bundle for editing", () => {
      const [item] = bundleItemsToSavedMealItems([
        {
          foodId: richFood.id,
          name: richFood.name,
          source: "custom",
          servingId: "slice",
          servingLabel: "kromka",
          servingGrams: 40,
          amount: 2,
          totalGrams: 80,
          kcal: 176,
          protein: 5.2,
          fat: 1.2,
          carbs: 35.2,
          fiber: 6.7,
          sugars: 2.1,
          saturatedFat: 0.3,
          salt: 0.99,
        },
      ]);
      assert.ok(item);
      assert.equal(item.fiber, 6.7);
      assert.equal(item.sugars, 2.1);
      assert.equal(item.saturatedFat, 0.3);
      assert.equal(item.salt, 0.99);
    });

    it("carries extended nutrients when adding a FoodItem and omits them when absent", () => {
      const richItem = foodToSavedMealItem(richFood);
      assert.equal(richItem.totalGrams, 80);
      assert.equal(richItem.fiber, 6.7);
      assert.equal(richItem.sugars, 2.1);
      assert.equal(richItem.saturatedFat, 0.3);
      assert.equal(richItem.salt, 0.99);

      const minimalItem = foodToSavedMealItem(minimalFood);
      assert.equal(minimalItem.fiber, undefined);
      assert.equal(minimalItem.sugars, undefined);
      assert.equal(minimalItem.saturatedFat, undefined);
      assert.equal(minimalItem.salt, undefined);
    });

    it("scales extended nutrients on stepSavedMealItem and keeps 2-decimal salt", () => {
      const item = foodToSavedMealItem(richFood, "g", 100);
      assert.equal(item.salt, 1.24);

      const steppedUp = stepSavedMealItem(item, 1);
      assert.equal(steppedUp.amount, 125);
      assert.equal(steppedUp.totalGrams, 125);
      assert.equal(steppedUp.fiber, 10.5);
      assert.equal(steppedUp.sugars, 3.3);
      assert.equal(steppedUp.saturatedFat, 0.5);
      assert.equal(steppedUp.salt, 1.55);

      const minimalItem = foodToSavedMealItem(minimalFood, "g", 100);
      const steppedMinimal = stepSavedMealItem(minimalItem, 1);
      assert.equal(steppedMinimal.fiber, undefined);
      assert.equal(steppedMinimal.salt, undefined);
    });

    it("scales extended nutrients on cycleSavedMealItemUnit and preserves undefined when absent", () => {
      const options: ServingOption[] = [
        { id: "g", label: "g", grams: 1 },
        { id: "slice", label: "kromka", grams: 40 },
      ];
      // Start at 100 g -> cycling to 40 g slices converts 100/40 = 2.5 slices (100 g), then test non-1 ratio with 55 g -> 1.4 slices (56 g)
      const item55g = foodToSavedMealItem(richFood, "g", 55);
      assert.equal(item55g.salt, 0.68);

      const cycled = cycleSavedMealItemUnit(item55g, options);
      assert.equal(cycled.servingId, "slice");
      assert.equal(cycled.amount, 1.4);
      assert.equal(cycled.totalGrams, 56);
      const expectedRatio = 56 / 55;
      assert.equal(cycled.fiber, Math.round(item55g.fiber! * expectedRatio * 10) / 10);
      assert.equal(cycled.sugars, Math.round(item55g.sugars! * expectedRatio * 10) / 10);
      assert.equal(cycled.saturatedFat, Math.round(item55g.saturatedFat! * expectedRatio * 10) / 10);
      assert.equal(cycled.salt, Math.round(item55g.salt! * expectedRatio * 100) / 100);

      const minimalItem = foodToSavedMealItem(minimalFood, "g", 55);
      const cycledMinimal = cycleSavedMealItemUnit(minimalItem, options);
      assert.equal(cycledMinimal.fiber, undefined);
      assert.equal(cycledMinimal.salt, undefined);
    });

    it("preserves food health metadata in bundleItemsToSavedMealItems and foodToSavedMealItem", () => {
      const annotatedFood: FoodItem = {
        ...richFood,
        novaGroup: 4,
        allergens: ["gluten", "dairy"],
        traces: ["sesame"],
        dietaryTags: ["fodmap-wheat"],
        ingredientMetadataSource: "off-ingredients",
      };

      const fromFood = foodToSavedMealItem(annotatedFood);
      assert.equal(fromFood.novaGroup, 4);
      assert.deepEqual(fromFood.allergens, ["gluten", "dairy"]);
      assert.deepEqual(fromFood.traces, ["sesame"]);
      assert.deepEqual(fromFood.dietaryTags, ["fodmap-wheat"]);
      assert.equal(fromFood.ingredientMetadataSource, "off-ingredients");

      const fromBundle = bundleItemsToSavedMealItems([
        {
          foodId: annotatedFood.id,
          name: annotatedFood.name,
          source: annotatedFood.source,
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 80,
          totalGrams: 80,
          kcal: 192,
          protein: 6.4,
          fat: 1.6,
          carbs: 36,
          novaGroup: 4,
          allergens: ["gluten", "dairy"],
          traces: ["sesame"],
          dietaryTags: ["fodmap-wheat"],
          ingredientMetadataSource: "off-ingredients",
        },
      ]);
      const saved = fromBundle[0]!;
      assert.equal(saved.novaGroup, 4);
      assert.deepEqual(saved.allergens, ["gluten", "dairy"]);
      assert.deepEqual(saved.traces, ["sesame"]);
      assert.deepEqual(saved.dietaryTags, ["fodmap-wheat"]);
      assert.equal(saved.ingredientMetadataSource, "off-ingredients");
    });
  });
});
