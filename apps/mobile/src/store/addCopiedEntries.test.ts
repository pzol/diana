import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodEntry, FoodItem, Hour } from "@diana/contracts";
import { addCopiedEntries, createInitialFoodLogState, deleteEntries } from "./foodLogEngine";

function makeFoodEntry(overrides: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: "copy-1",
    date: "2026-12-30",
    hour: 8 as Hour,
    status: "eaten",
    foodId: "food-unknown-bowl",
    name: "Protein Berry Bowl",
    brand: "Cafe Local",
    source: "custom",
    servingId: "bowl",
    servingLabel: "bowl",
    servingGrams: 250,
    amount: 1,
    totalGrams: 250,
    kcal: 375,
    protein: 25,
    fat: 7.5,
    carbs: 50,
    fiber: 10,
    sugars: 15,
    glycemicIndex: 42,
    loggedAt: "2026-12-30T08:30:00.000Z",
    ...overrides,
  };
}

function makeKnownFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "food-skyr",
    name: "Skyr naturalny (catalog)",
    brand: "Piątnica",
    source: "polish-staples",
    per100g: {
      kcal: 64,
      protein: 12,
      fat: 0.2,
      carbs: 4.1,
    },
    servings: [
      { id: "cup", label: "cup (150g)", grams: 150 },
      { id: "g", label: "g", grams: 1 },
    ],
    defaultServingId: "cup",
    defaultAmount: 1,
    ...overrides,
  };
}

describe("addCopiedEntries & entryToSyntheticFoodItem", () => {
  it("inserts multiple copied entries and returns state unchanged for empty input", () => {
    const initial = createInitialFoodLogState();
    assert.equal(addCopiedEntries(initial, []), initial);

    const entries = [
      makeFoodEntry({ id: "copy-1", name: "Oats", foodId: "food-oats", hour: 8 as Hour }),
      makeFoodEntry({ id: "copy-2", name: "Chicken Rice", foodId: "food-chicken", hour: 13 as Hour }),
    ];

    const next = addCopiedEntries(initial, entries);
    assert.deepEqual(
      next.entries.map((e) => e.id),
      ["copy-1", "copy-2"],
    );
  });

  it("skips entries whose IDs already exist in state", () => {
    const existing = makeFoodEntry({ id: "copy-1", name: "Existing Oats" });
    const initial = {
      ...createInitialFoodLogState(),
      entries: [existing],
    };

    // All duplicate -> returns exact same state reference.
    assert.equal(addCopiedEntries(initial, [makeFoodEntry({ id: "copy-1", name: "Duplicate" })]), initial);

    // Mix of duplicate and new -> inserts only new entry, preserves existing untouched.
    const next = addCopiedEntries(initial, [
      makeFoodEntry({ id: "copy-1", name: "Duplicate" }),
      makeFoodEntry({ id: "copy-2", name: "New Skyr", foodId: "food-skyr" }),
    ]);

    assert.equal(next.entries.length, 2);
    assert.equal(next.entries[0]?.name, "Existing Oats");
    assert.equal(next.entries[1]?.id, "copy-2");
    assert.equal(next.entries[1]?.name, "New Skyr");
  });

  it("updates recents using known foods from recents/customFoods and synthesizes per-100g FoodItem for unknown foods", () => {
    const knownCustomFood = makeKnownFood({ id: "food-custom-known", name: "My Custom Shake" });
    const knownRecentFood = makeKnownFood({ id: "food-recent-known", name: "Skyr from Recents" });

    const initial = {
      ...createInitialFoodLogState(),
      customFoods: [knownCustomFood],
      recents: [
        {
          food: knownRecentFood,
          lastUsedAt: "2026-12-29T08:00:00.000Z",
          useCount: 2,
          lastServingId: "cup",
          lastAmount: 1,
        },
      ],
    };

    const knownCustomEntry = makeFoodEntry({
      id: "c-1",
      foodId: "food-custom-known",
      name: "Friend's label",
      servingId: "cup",
      servingLabel: "cup (150g)",
      servingGrams: 150,
      amount: 2,
      totalGrams: 300,
      loggedAt: "2026-12-30T09:00:00.000Z",
    });

    const knownRecentEntry = makeFoodEntry({
      id: "c-2",
      foodId: "food-recent-known",
      name: "Friend's skyr label",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 200,
      totalGrams: 200,
      loggedAt: "2026-12-30T09:05:00.000Z",
    });

    const syntheticNonGramEntry = makeFoodEntry({
      id: "c-3",
      foodId: "food-synthetic-bowl",
      name: "Protein Berry Bowl",
      brand: "Cafe Local",
      servingId: "bowl",
      servingLabel: "bowl",
      servingGrams: 250,
      amount: 1,
      totalGrams: 250,
      kcal: 375,
      protein: 25,
      fat: 7.5,
      carbs: 50,
      fiber: 10,
      sugars: 15,
      glycemicIndex: 42,
      loggedAt: "2026-12-30T09:10:00.000Z",
    });

    const syntheticGramOnlyEntry = makeFoodEntry({
      id: "c-4",
      foodId: "food-synthetic-grams",
      name: "Grilled Salmon",
      brand: undefined,
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 200,
      totalGrams: 200,
      kcal: 416,
      protein: 40,
      fat: 26,
      carbs: 0,
      fiber: undefined,
      sugars: undefined,
      glycemicIndex: undefined,
      loggedAt: "2026-12-30T09:15:00.000Z",
    });

    const next = addCopiedEntries(initial, [
      knownCustomEntry,
      knownRecentEntry,
      syntheticNonGramEntry,
      syntheticGramOnlyEntry,
    ]);

    const customRecent = next.recents.find((r) => r.food.id === "food-custom-known");
    assert.ok(customRecent);
    // Preserves the known custom FoodItem definition instead of synthesizing.
    assert.equal(customRecent.food.name, "My Custom Shake");
    assert.equal(customRecent.lastServingId, "cup");
    assert.equal(customRecent.lastAmount, 2);

    const existingRecent = next.recents.find((r) => r.food.id === "food-recent-known");
    assert.ok(existingRecent);
    assert.equal(existingRecent.food.name, "Skyr from Recents");
    assert.equal(existingRecent.useCount, 3);
    assert.equal(existingRecent.lastAmount, 200);

    const synthBowl = next.recents.find((r) => r.food.id === "food-synthetic-bowl");
    assert.ok(synthBowl);
    assert.equal(synthBowl.food.name, "Protein Berry Bowl");
    assert.equal(synthBowl.food.brand, "Cafe Local");
    // 250g -> 100g normalization (factor = 0.4)
    assert.deepEqual(synthBowl.food.per100g, {
      kcal: 150,
      protein: 10,
      fat: 3,
      carbs: 20,
      fiber: 4,
      sugars: 6,
    });
    assert.equal(synthBowl.food.glycemicIndex, 42);
    assert.deepEqual(synthBowl.food.servings, [
      { id: "bowl", label: "bowl", grams: 250 },
      { id: "g", label: "g", grams: 1 },
    ]);

    const synthGrams = next.recents.find((r) => r.food.id === "food-synthetic-grams");
    assert.ok(synthGrams);
    // 200g -> 100g normalization (factor = 0.5)
    assert.deepEqual(synthGrams.food.per100g, {
      kcal: 208,
      protein: 20,
      fat: 13,
      carbs: 0,
    });
    assert.deepEqual(synthGrams.food.servings, [{ id: "g", label: "g", grams: 1 }]);
  });

  it("undo via deleteEntries cleanly removes only the inserted copied IDs", () => {
    const preExisting = makeFoodEntry({ id: "orig-1", name: "Morning Coffee", foodId: "food-coffee" });
    const initial = {
      ...createInitialFoodLogState(),
      entries: [preExisting],
    };

    const copied = [
      makeFoodEntry({ id: "copy-10", name: "Oats", foodId: "food-oats" }),
      makeFoodEntry({ id: "copy-11", name: "Banana", foodId: "food-banana" }),
    ];

    const afterAdd = addCopiedEntries(initial, copied);
    assert.equal(afterAdd.entries.length, 3);

    const afterUndo = deleteEntries(
      afterAdd,
      copied.map((e) => e.id),
    );
    assert.deepEqual(
      afterUndo.entries.map((e) => e.id),
      ["orig-1"],
    );
  });
});
