import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodItem, Recipe, SavedMeal, ShoppingListViewItem } from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import {
  buildDuplicateOrReopenWarning,
  buildRemovalBreakdown,
  buildShoppingListViewFromSnapshot,
  buildSnapshotFromShoppingListView,
  computeSnapshotToBuyCount,
  formatPackQuantityLabel,
  resolveFoodDefaultPack,
  scaleRecipeOrMealIngredients,
  serializeSnapshotForPublishDiff,
} from "./shoppingSheetHelpers";

function makeFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: "food-1",
    name: "Pomidory krojone",
    source: "polish-staples",
    per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2 },
    servings: [
      { id: "g", label: "g", grams: 1 },
      { id: "can", label: "1 can (400 g)", grams: 400 },
    ],
    defaultServingId: "can",
    defaultAmount: 1,
    ...overrides,
  };
}

function makeViewItem(overrides: Partial<ShoppingListViewItem> = {}): ShoppingListViewItem {
  return {
    key: "food-1:raw",
    foodId: "food-1",
    name: "Pomidory krojone",
    aisle: "pantry-dry",
    requiredGrams: 500,
    requiredLabel: "500 g",
    hasMixedUnknownUnits: false,
    isCooked: false,
    mealCount: 5,
    plannedGrams: 500,
    addedMealGrams: 0,
    addedMealCount: 0,
    mealContributions: [
      {
        sourceKind: "week-plan",
        sourceId: "slot-1",
        title: "Pasta bolognese",
        mealCount: 5,
        grams: 500,
      },
    ],
    acquiredGrams: 0,
    status: "to-buy",
    ...overrides,
  };
}

describe("resolveFoodDefaultPack", () => {
  it("resolves pack serving with cleaned unit label and pack step", () => {
    const pack = resolveFoodDefaultPack(makeFood());
    assert.equal(pack.isPackBased, true);
    assert.equal(pack.defaultCount, 1);
    assert.equal(pack.stepGrams, 400);
    assert.equal(pack.defaultGrams, 400);
    assert.equal(pack.unitLabel, "can");
    assert.equal(pack.displayLabel, "1 can · 400 g");
  });

  it("prefers a non-gram pack serving when defaultServingId is gram-only", () => {
    const pack = resolveFoodDefaultPack(
      makeFood({
        id: "skyr",
        name: "Skyr naturalny",
        servings: [
          { id: "g", label: "g", grams: 1 },
          { id: "tub", label: "tub", grams: 150 },
        ],
        defaultServingId: "g",
        defaultAmount: 100,
      }),
    );
    assert.equal(pack.isPackBased, true);
    assert.equal(pack.stepGrams, 150);
    assert.equal(pack.defaultGrams, 150);
    assert.equal(pack.displayLabel, "1 tub · 150 g");
  });

  it("falls back to gram stepping when only gram servings exist", () => {
    const pack = resolveFoodDefaultPack(
      makeFood({
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 100,
      }),
    );
    assert.equal(pack.isPackBased, false);
    assert.equal(pack.defaultGrams, 100);
    assert.equal(pack.stepGrams, 100);
    assert.equal(pack.displayLabel, "100 g");
  });

  it("pluralizes common pack labels for multi-pack counts", () => {
    assert.equal(formatPackQuantityLabel({ grams: 800, count: 2, unitLabel: "can" }), "2 cans · 800 g");
    assert.equal(formatPackQuantityLabel({ grams: 450, count: 3, unitLabel: "tub" }), "3 tubs · 450 g");
  });
});

describe("buildDuplicateOrReopenWarning", () => {
  it("returns null when item is not on the list", () => {
    const res = buildDuplicateOrReopenWarning({
      foodId: "other-food",
      name: "Oliwa",
      addedGrams: 100,
      existingItems: [makeViewItem()],
    });
    assert.equal(res, null);
  });

  it("returns already-on-list warning for unbought item with meal count", () => {
    const res = buildDuplicateOrReopenWarning({
      foodId: "food-1",
      name: "Pomidory krojone",
      addedGrams: 400,
      existingItems: [makeViewItem({ requiredGrams: 500, mealCount: 5 })],
    });
    assert.ok(res);
    assert.equal(res.kind, "already-on-list");
    assert.equal(res.message, "Already on list · 500 g for 5 meals");
  });

  it("returns reopens-bought warning with actor attribution when already bought", () => {
    const res = buildDuplicateOrReopenWarning({
      foodId: "food-1",
      name: "Pomidory krojone",
      addedGrams: 400,
      existingItems: [
        makeViewItem({
          requiredGrams: 500,
          acquiredGrams: 500,
          status: "acquired",
          checkedByName: "Anna",
        }),
      ],
    });
    assert.ok(res);
    assert.equal(res.kind, "reopens-bought");
    assert.equal(res.message, "Anna already bought 500 g — adding 400 g reopens it for +400 g");
  });
});

describe("scaleRecipeOrMealIngredients", () => {
  const standardRecipe: Recipe = {
    kind: "standard",
    id: "rec-1",
    name: "Makaron z indykiem",
    servingsCount: 4,
    servingLabel: "portion",
    updatedAt: "2026-12-30T08:00:00Z",
    ingredients: [
      {
        id: "ing-1",
        foodId: "food-1",
        name: "Pomidory krojone",
        source: "polish-staples",
        per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2 },
        grams: 400,
      },
      {
        id: "ing-2",
        foodId: "food-turkey",
        name: "Pierś z indyka",
        source: "polish-staples",
        per100g: { kcal: 110, protein: 24, fat: 1, carbs: 0 },
        grams: 500,
      },
    ],
  };

  it("formats recipe batch mode unambiguously and scales ingredients with reopen/merge warnings", () => {
    const scaled = scaleRecipeOrMealIngredients({
      sourceKind: "recipe",
      recipe: standardRecipe,
      mode: "batches",
      amount: 2,
      existingItems: [
        makeViewItem({
          key: "food-1:raw",
          foodId: "food-1",
          name: "Pomidory krojone",
          requiredGrams: 500,
          acquiredGrams: 500,
          status: "acquired",
          checkedByName: "Anna",
        }),
      ],
    });

    assert.equal(scaled.multiplierLabel, "2 batches = 8 servings");
    assert.equal(scaled.batches, 2);
    assert.equal(scaled.servings, 8);
    assert.equal(scaled.ingredients.length, 2);

    const tomatoes = scaled.ingredients.find((i) => i.foodId === "food-1");
    assert.ok(tomatoes);
    assert.equal(tomatoes.grams, 800);
    assert.equal(tomatoes.existingWarning, "Reopens +800 g");

    const turkey = scaled.ingredients.find((i) => i.foodId === "food-turkey");
    assert.ok(turkey);
    assert.equal(turkey.grams, 1000);
    assert.equal(turkey.aisle, "meat-fish");
    assert.equal(turkey.existingWarning, null);
  });

  it("formats recipe servings mode and respects aisle overrides", () => {
    const scaled = scaleRecipeOrMealIngredients({
      sourceKind: "recipe",
      recipe: standardRecipe,
      mode: "servings",
      amount: 3,
      aisleOverridesByKey: { "food-1": "produce" },
    });

    assert.equal(scaled.multiplierLabel, "3 servings");
    assert.equal(scaled.servings, 3);
    assert.equal(scaled.batches, undefined);
    const tomatoes = scaled.ingredients.find((i) => i.foodId === "food-1");
    assert.ok(tomatoes);
    assert.equal(tomatoes.grams, 300);
    assert.equal(tomatoes.aisle, "produce");
  });

  it("scales saved meals and frequent meals cleanly", () => {
    const savedMeal: SavedMeal = {
      id: "sm-1",
      title: "Owsianka ze skyrem",
      typicalHour: 8,
      updatedAt: "2026-12-30T08:00:00Z",
      items: [
        {
          id: "smi-1",
          foodId: "skyr",
          name: "Skyr naturalny",
          source: "polish-staples",
          servingId: "tub",
          servingLabel: "tub",
          servingGrams: 150,
          amount: 1,
          totalGrams: 150,
          kcal: 96,
          protein: 18,
          fat: 0.3,
          carbs: 6,
        },
      ],
    };

    const scaledSaved = scaleRecipeOrMealIngredients({
      sourceKind: "saved-meal",
      savedMeal,
      mode: "servings",
      amount: 2,
    });
    assert.equal(scaledSaved.multiplierLabel, "2 meals");
    assert.equal(scaledSaved.ingredients[0]?.grams, 300);
    assert.equal(scaledSaved.ingredients[0]?.count, 2);

    const freq: FrequentMealBundle = {
      id: "fm-1",
      signature: "skyr",
      saved: false,
      title: "Morning skyr",
      typicalHour: 8,
      timesLogged: 5,
      lastLoggedDate: "2026-12-29",
      totals: { kcal: 96, protein: 18, fat: 0.3, carbs: 6 },
      items: [
        {
          foodId: "skyr",
          name: "Skyr naturalny",
          source: "polish-staples",
          servingId: "g",
          servingLabel: "g",
          servingGrams: 1,
          amount: 200,
          totalGrams: 200,
          kcal: 128,
          protein: 24,
          fat: 0.4,
          carbs: 8,
        },
      ],
    };

    const scaledFreq = scaleRecipeOrMealIngredients({
      sourceKind: "frequent-meal",
      frequentMeal: freq,
      mode: "servings",
      amount: 1,
    });
    assert.equal(scaledFreq.multiplierLabel, "1 meal");
    assert.equal(scaledFreq.ingredients[0]?.grams, 200);
  });
});

describe("buildRemovalBreakdown", () => {
  it("builds merged planned + added breakdown with collaborator owner-aware wording", () => {
    const mergedItem = makeViewItem({
      requiredGrams: 900,
      plannedGrams: 500,
      addedMealGrams: 400,
      addedMealCount: 1,
      mealContributions: [
        {
          sourceKind: "week-plan",
          sourceId: "slot-1",
          title: "Pasta",
          mealCount: 5,
          grams: 500,
        },
        {
          sourceKind: "added-meal",
          sourceId: "am-1",
          title: "Makaron z indykiem",
          mealCount: 1,
          grams: 400,
        },
      ],
    });

    const breakdown = buildRemovalBreakdown({
      item: mergedItem,
      ownerDisplayName: "Piotr",
      rangeLabel: "Wed 30 – Sun 3",
    });

    assert.equal(breakdown.title, "Remove Pomidory krojone (900 g)?");
    assert.equal(breakdown.canRemoveOnlyAdded, true);
    assert.equal(breakdown.addedGrams, 400);
    assert.equal(breakdown.totalGrams, 900);
    assert.equal(breakdown.isMealLinked, true);
    assert.ok(breakdown.lines.some((l) => l.includes("Piotr's Week plan")));
    assert.ok(breakdown.lines.some((l) => l.includes("Makaron z indykiem")));
  });

  it("uses 'your Week plan' when ownerDisplayName is omitted", () => {
    const breakdown = buildRemovalBreakdown({
      item: makeViewItem(),
      rangeLabel: "Wed 30 – Sun 3",
    });
    assert.equal(breakdown.canRemoveOnlyAdded, false);
    assert.ok(breakdown.lines.some((l) => l.includes("your Week plan")));
  });
});

describe("shared snapshot view conversion & anti-jump sorting", () => {
  it("converts a ShoppingListView to SharedShoppingSnapshotPayload and back with anti-jump dimming", () => {
    const itemA = makeViewItem({
      key: "food:a",
      name: "Apples",
      aisle: "produce",
      status: "acquired",
      acquiredGrams: 500,
    });
    const itemB = makeViewItem({
      key: "food:b",
      name: "Bananas",
      aisle: "produce",
      status: "to-buy",
      acquiredGrams: 0,
    });

    const snapshot = buildSnapshotFromShoppingListView({
      view: {
        weekKey: "2026-12-28",
        rangeStart: "2026-12-30",
        rangeEnd: "2027-01-03",
        isFutureWeek: false,
        aisleGroups: [
          {
            aisle: "produce",
            label: "Produce",
            items: [itemB, itemA],
            manualItems: [
              {
                id: "m-1",
                name: "Paper towels",
                aisle: "other",
                checked: false,
                createdAt: "2026-12-30T08:00:00Z",
              },
            ],
            toBuyCount: 2,
          },
        ],
        mealGroups: [],
        addedMeals: [],
        hiddenItems: [],
        noLongerNeeded: [],
        recipeBatches: [],
        summary: {
          totalItems: 3,
          acquiredCount: 1,
          needMoreCount: 0,
          toBuyCount: 2,
          noLongerNeededCount: 0,
          progressPct: 33,
        },
      },
      record: null,
      aisleOverrides: { "food:a": "produce" },
      ownerName: "Piotr",
    });

    assert.equal(snapshot.ownerName, "Piotr");
    assert.equal(computeSnapshotToBuyCount(snapshot), 2);

    // Without anti-jump, acquired Apples sinks below Bananas.
    const normalView = buildShoppingListViewFromSnapshot({
      snapshot,
      todayDateKey: "2026-12-30",
      remotelyCheckedKeysInPlace: [],
    });
    assert.deepEqual(
      normalView.aisleGroups[0]?.items.map((i) => i.name),
      ["Bananas", "Apples"],
    );

    // With anti-jump holding food:a in place, Apples stays sorted alphabetically above Bananas.
    const antiJumpView = buildShoppingListViewFromSnapshot({
      snapshot,
      todayDateKey: "2026-12-30",
      remotelyCheckedKeysInPlace: ["food:a"],
    });
    assert.deepEqual(
      antiJumpView.aisleGroups[0]?.items.map((i) => i.name),
      ["Apples", "Bananas"],
    );
    assert.equal(antiJumpView.summary.toBuyCount, 2);
  });

  it("keeps need-more items first before to-buy and acquired items during anti-jump sorting", () => {
    const needMoreZ = makeViewItem({
      key: "food:z",
      name: "Zucchini",
      aisle: "produce",
      status: "need-more",
      acquiredGrams: 100,
      requiredGrams: 300,
      deltaGrams: 200,
    });
    const toBuyB = makeViewItem({
      key: "food:b",
      name: "Bananas",
      aisle: "produce",
      status: "to-buy",
      acquiredGrams: 0,
    });
    const remoteAcquiredA = makeViewItem({
      key: "food:a",
      name: "Apples",
      aisle: "produce",
      status: "acquired",
      acquiredGrams: 500,
    });
    const localAcquiredC = makeViewItem({
      key: "food:c",
      name: "Carrots",
      aisle: "produce",
      status: "acquired",
      acquiredGrams: 500,
    });

    const view = buildShoppingListViewFromSnapshot({
      snapshot: {
        weekKey: "2026-12-28",
        rangeStart: "2026-12-30",
        rangeEnd: "2027-01-03",
        items: [localAcquiredC, toBuyB, remoteAcquiredA, needMoreZ],
        noLongerNeeded: [],
        mealGroups: [],
        hiddenItems: [],
        recipeBatches: [],
        addedMeals: [],
        manualItems: [],
        acquiredByKey: {},
        dismissedByKey: {},
        aisleOverrides: {},
      },
      todayDateKey: "2026-12-30",
      remotelyCheckedKeysInPlace: ["food:a"],
    });

    assert.deepEqual(
      view.aisleGroups[0]?.items.map((i) => i.name),
      ["Zucchini", "Apples", "Bananas", "Carrots"],
    );
  });

  it("filters foldable manual items from collaborator view and to-buy counts", () => {
    const foldedFoodItem = makeViewItem({
      key: "food:skyr",
      foodId: "food:skyr",
      name: "Skyr naturalny",
      aisle: "dairy-eggs",
      requiredGrams: 150,
      requiredLabel: "150 g",
      status: "to-buy",
    });

    const snapshot = {
      weekKey: "2026-12-28" as const,
      rangeStart: "2026-12-28" as const,
      rangeEnd: "2027-01-03" as const,
      items: [foldedFoodItem],
      noLongerNeeded: [],
      mealGroups: [],
      hiddenItems: [],
      recipeBatches: [],
      addedMeals: [],
      manualItems: [
        {
          id: "m-foldable",
          foodId: "food:skyr",
          name: "Skyr naturalny",
          aisle: "dairy-eggs" as const,
          grams: 150,
          quantityLabel: "150 g",
          checked: false,
          createdAt: "2026-12-28T10:00:00.000Z",
        },
        {
          id: "m-free-text",
          name: "Ręczniki papierowe",
          aisle: "other" as const,
          quantityLabel: "2 rolls",
          checked: false,
          createdAt: "2026-12-28T10:01:00.000Z",
        },
      ],
      acquiredByKey: {},
      dismissedByKey: {},
      aisleOverrides: {},
    };

    assert.equal(computeSnapshotToBuyCount(snapshot), 2);
    const view = buildShoppingListViewFromSnapshot({
      snapshot,
      todayDateKey: "2026-12-28",
    });
    const dairyGroup = view.aisleGroups.find((g) => g.aisle === "dairy-eggs");
    const otherGroup = view.aisleGroups.find((g) => g.aisle === "other");
    assert.equal(dairyGroup?.items.length, 1);
    assert.equal(dairyGroup?.manualItems.length, 0);
    assert.equal(dairyGroup?.toBuyCount, 1);
    assert.equal(otherGroup?.manualItems.length, 1);
    assert.equal(view.summary.totalItems, 2);
    assert.equal(view.summary.toBuyCount, 2);
  });

  it("serializeSnapshotForPublishDiff ignores tombstones and object key ordering", () => {
    const base = {
      weekKey: "2026-12-28" as const,
      rangeStart: "2026-12-28" as const,
      rangeEnd: "2027-01-03" as const,
      items: [],
      noLongerNeeded: [],
      mealGroups: [],
      hiddenItems: [],
      recipeBatches: [],
      addedMeals: [],
      manualItems: [],
      acquiredByKey: {},
      dismissedByKey: {},
      aisleOverrides: { b: "produce" as const, a: "bakery" as const },
    };

    const withTombstones = {
      ...base,
      aisleOverrides: { a: "bakery" as const, b: "produce" as const },
      tombstones: {
        unacquiredAtByKey: { "food:skyr": "2026-12-28T10:05:00.000Z" },
      },
    };

    assert.equal(serializeSnapshotForPublishDiff(base), serializeSnapshotForPublishDiff(withTombstones));
  });
});
