import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ShoppingAddedMeal, ShoppingListViewItem, ShoppingManualItem } from "@diana/contracts";
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FLING_MIN_OFFSET,
  SWIPE_FLING_VELOCITY,
  SWIPE_FULL_COMMIT_THRESHOLD,
  SWIPE_MAX_DRAG,
  SWIPE_SNAP_THRESHOLD,
  captureDeletedListItemUndoSnapshot,
  clampSwipeOffset,
  getStandaloneAddedListItems,
  isShoppingItemMealLinked,
  resolveSwipeDoneMeta,
  resolveSwipeRelease,
  shouldCaptureHorizontalSwipe,
} from "./shoppingSwipeHelpers";

describe("shouldCaptureHorizontalSwipe", () => {
  it("captures clear horizontal swipes in either direction", () => {
    assert.equal(shouldCaptureHorizontalSwipe(15, 2), true);
    assert.equal(shouldCaptureHorizontalSwipe(-20, -5), true);
  });

  it("ignores small jitter at or below 10px", () => {
    assert.equal(shouldCaptureHorizontalSwipe(0, 0), false);
    assert.equal(shouldCaptureHorizontalSwipe(10, 0), false);
    assert.equal(shouldCaptureHorizontalSwipe(-10, 0), false);
  });

  it("ignores vertical scrolls and steep diagonals", () => {
    assert.equal(shouldCaptureHorizontalSwipe(5, 40), false);
    assert.equal(shouldCaptureHorizontalSwipe(14, 10), false); // 14 === 10 * 1.4
    assert.equal(shouldCaptureHorizontalSwipe(-14, 11), false);
    assert.equal(shouldCaptureHorizontalSwipe(15, 10), true); // 15 > 14
  });
});

describe("clampSwipeOffset", () => {
  it("keeps values within [-SWIPE_MAX_DRAG, SWIPE_MAX_DRAG]", () => {
    assert.equal(clampSwipeOffset(0), 0);
    assert.equal(clampSwipeOffset(SWIPE_ACTION_WIDTH), SWIPE_ACTION_WIDTH);
    assert.equal(clampSwipeOffset(-SWIPE_ACTION_WIDTH), -SWIPE_ACTION_WIDTH);
    assert.equal(clampSwipeOffset(SWIPE_MAX_DRAG), SWIPE_MAX_DRAG);
    assert.equal(clampSwipeOffset(-SWIPE_MAX_DRAG), -SWIPE_MAX_DRAG);
  });

  it("clamps over-dragged offsets in both directions", () => {
    assert.equal(clampSwipeOffset(SWIPE_MAX_DRAG + 100), SWIPE_MAX_DRAG);
    assert.equal(clampSwipeOffset(-SWIPE_MAX_DRAG - 100), -SWIPE_MAX_DRAG);
  });

  it("clamps at zero when closing an already-open row so opposite actions cannot trigger", () => {
    assert.equal(clampSwipeOffset(-120, "done"), 0);
    assert.equal(clampSwipeOffset(50, "done"), 50);
    assert.equal(clampSwipeOffset(SWIPE_MAX_DRAG + 50, "done"), SWIPE_MAX_DRAG);

    assert.equal(clampSwipeOffset(120, "delete"), 0);
    assert.equal(clampSwipeOffset(-50, "delete"), -50);
    assert.equal(clampSwipeOffset(-SWIPE_MAX_DRAG - 50, "delete"), -SWIPE_MAX_DRAG);
  });
});

describe("resolveSwipeRelease", () => {
  it("closes when released at zero or below snap threshold", () => {
    assert.deepEqual(resolveSwipeRelease({ finalX: 0, vx: 0 }), { kind: "close" });
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_SNAP_THRESHOLD - 1, vx: 0 }), { kind: "close" });
    assert.deepEqual(resolveSwipeRelease({ finalX: -(SWIPE_SNAP_THRESHOLD - 1), vx: 0 }), { kind: "close" });
  });

  it("snaps open on partial right swipe and commits on full right swipe or fast fling", () => {
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_SNAP_THRESHOLD, vx: 0 }), { kind: "snap", side: "done" });
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_FULL_COMMIT_THRESHOLD - 1, vx: 0.5 }), {
      kind: "snap",
      side: "done",
    });
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_FULL_COMMIT_THRESHOLD, vx: 0 }), {
      kind: "commit",
      side: "done",
    });
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_FLING_MIN_OFFSET + 1, vx: SWIPE_FLING_VELOCITY + 0.1 }), {
      kind: "commit",
      side: "done",
    });
    // Fast fling without enough displacement only snaps open
    assert.deepEqual(resolveSwipeRelease({ finalX: SWIPE_FLING_MIN_OFFSET, vx: SWIPE_FLING_VELOCITY + 0.5 }), {
      kind: "snap",
      side: "done",
    });
  });

  it("snaps open on partial left swipe and commits on full left swipe or fast fling", () => {
    assert.deepEqual(resolveSwipeRelease({ finalX: -SWIPE_SNAP_THRESHOLD, vx: 0 }), { kind: "snap", side: "delete" });
    assert.deepEqual(resolveSwipeRelease({ finalX: -(SWIPE_FULL_COMMIT_THRESHOLD - 1), vx: -0.5 }), {
      kind: "snap",
      side: "delete",
    });
    assert.deepEqual(resolveSwipeRelease({ finalX: -SWIPE_FULL_COMMIT_THRESHOLD, vx: 0 }), {
      kind: "commit",
      side: "delete",
    });
    assert.deepEqual(
      resolveSwipeRelease({ finalX: -(SWIPE_FLING_MIN_OFFSET + 1), vx: -(SWIPE_FLING_VELOCITY + 0.1) }),
      { kind: "commit", side: "delete" },
    );
    // Fast fling without enough displacement only snaps open
    assert.deepEqual(resolveSwipeRelease({ finalX: -SWIPE_FLING_MIN_OFFSET, vx: -(SWIPE_FLING_VELOCITY + 0.5) }), {
      kind: "snap",
      side: "delete",
    });
  });
});

describe("resolveSwipeDoneMeta", () => {
  it("returns Done / checkCircle / success when item is not done", () => {
    assert.deepEqual(resolveSwipeDoneMeta(false), {
      label: "Done",
      icon: "checkCircle",
      tone: "success",
    });
  });

  it("returns Undo / refresh / primary when item is already done", () => {
    assert.deepEqual(resolveSwipeDoneMeta(true), {
      label: "Undo",
      icon: "refresh",
      tone: "primary",
    });
  });
});

describe("isShoppingItemMealLinked", () => {
  it("returns false for standalone search-added items folded into the list", () => {
    assert.equal(
      isShoppingItemMealLinked({
        plannedGrams: 0,
        mealContributions: [
          { sourceKind: "added-item", sourceId: "manual-1", title: "Added item", mealCount: 0, grams: 400 },
        ],
      }),
      false,
    );
    assert.equal(isShoppingItemMealLinked({ plannedGrams: 0, mealContributions: [] }), false);
  });

  it("returns true for planned meal items", () => {
    assert.equal(
      isShoppingItemMealLinked({
        plannedGrams: 250,
        mealContributions: [],
      }),
      true,
    );
  });

  it("returns true for added-meal items", () => {
    assert.equal(
      isShoppingItemMealLinked({
        plannedGrams: 0,
        mealContributions: [
          { sourceKind: "added-meal", sourceId: "meal-1", title: "Pasta Bolognese", mealCount: 1, grams: 300 },
        ],
      }),
      true,
    );
  });

  it("returns true for mixed added-item and meal-linked contributions", () => {
    assert.equal(
      isShoppingItemMealLinked({
        plannedGrams: 0,
        mealContributions: [
          { sourceKind: "added-item", sourceId: "manual-1", title: "Added item", mealCount: 0, grams: 100 },
          { sourceKind: "added-meal", sourceId: "meal-2", title: "Omelette", mealCount: 1, grams: 200 },
        ],
      }),
      true,
    );
  });
});

function makeViewItem(key: string, overrides: Partial<ShoppingListViewItem> = {}): ShoppingListViewItem {
  return {
    key,
    name: key,
    aisle: "other",
    isCooked: false,
    requiredGrams: 200,
    requiredLabel: "200 g",
    hasMixedUnknownUnits: false,
    acquiredGrams: 0,
    status: "to-buy",
    mealCount: 0,
    plannedGrams: 0,
    addedMealGrams: 0,
    addedMealCount: 0,
    mealContributions: [
      { sourceKind: "added-item", sourceId: `manual:${key}`, title: "Added item", mealCount: 0, grams: 200 },
    ],
    ...overrides,
  };
}

describe("getStandaloneAddedListItems", () => {
  it("returns only items with no week-plan or added-meal contributions", () => {
    const standalone = makeViewItem("food-skyr:raw");
    const emptyContribs = makeViewItem("food-water:raw", { mealContributions: [] });
    const legacyPlanned = makeViewItem("food-chicken:raw", {
      plannedGrams: 300,
      mealContributions: [{ sourceKind: "week-plan", sourceId: "plan-1", title: "Lunch", mealCount: 1, grams: 300 }],
    });
    const addedMealItem = makeViewItem("food-pasta:raw", {
      addedMealGrams: 250,
      addedMealCount: 1,
      mealContributions: [{ sourceKind: "added-meal", sourceId: "meal-1", title: "Pasta", mealCount: 1, grams: 250 }],
    });
    const mixedItem = makeViewItem("food-tomato:raw", {
      addedMealGrams: 300,
      manualAddedGrams: 100,
      addedMealCount: 1,
      mealContributions: [
        { sourceKind: "added-item", sourceId: "manual:tomato", title: "Added item", mealCount: 0, grams: 100 },
        { sourceKind: "added-meal", sourceId: "meal-1", title: "Pasta", mealCount: 1, grams: 200 },
      ],
    });

    const result = getStandaloneAddedListItems([standalone, legacyPlanned, addedMealItem, mixedItem, emptyContribs]);
    assert.deepEqual(
      result.map((i) => ({ key: i.key, requiredGrams: i.requiredGrams, requiredLabel: i.requiredLabel })),
      [
        { key: "food-skyr:raw", requiredGrams: 200, requiredLabel: "200 g" },
        { key: "food-tomato:raw", requiredGrams: 100, requiredLabel: "100 g" },
        { key: "food-water:raw", requiredGrams: 200, requiredLabel: "200 g" },
      ],
    );
  });

  it("returns an empty array for empty input", () => {
    assert.deepEqual(getStandaloneAddedListItems([]), []);
  });
});

describe("captureDeletedListItemUndoSnapshot", () => {
  it("captures affected meals (tracking whether other ingredients remain), foldable manual items, and acquired state", () => {
    const manualSkyr: ShoppingManualItem = {
      id: "m-1",
      foodId: "food-skyr",
      name: "Skyr",
      grams: 150,
      aisle: "dairy-eggs",
      checked: false,
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    };
    const freeText: ShoppingManualItem = {
      id: "m-2",
      name: "Paper towels",
      aisle: "other",
      checked: false,
      createdAt: "2026-12-30T10:00:00.000Z",
      updatedAt: "2026-12-30T10:00:00.000Z",
    };
    const multiIngredientMeal: ShoppingAddedMeal = {
      id: "meal-1",
      sourceKind: "recipe",
      sourceId: "r-1",
      title: "Berry Bowl",
      multiplierLabel: "1x",
      ingredients: [
        { foodId: "food-skyr", name: "Skyr", grams: 200, aisle: "dairy-eggs" },
        { foodId: "food-berries", name: "Blueberries", grams: 100, aisle: "produce" },
      ],
      createdAt: "2026-12-30T10:00:00.000Z",
    };
    const singleIngredientMeal: ShoppingAddedMeal = {
      id: "meal-2",
      sourceKind: "saved-meal",
      sourceId: "s-1",
      title: "Quick Skyr",
      multiplierLabel: "1x",
      ingredients: [{ foodId: "food-skyr", name: "Skyr", grams: 150, aisle: "dairy-eggs" }],
      createdAt: "2026-12-30T10:05:00.000Z",
    };

    const snap = captureDeletedListItemUndoSnapshot({
      item: { key: "food-skyr:raw", acquiredGrams: 500 },
      manualItems: [manualSkyr, freeText],
      addedMeals: [multiIngredientMeal, singleIngredientMeal],
    });

    assert.deepEqual(
      snap.removedManualItems.map((m) => m.id),
      ["m-1"],
    );
    assert.deepEqual(
      snap.affectedMeals.map((entry) => ({ id: entry.meal.id, hadOtherIngredients: entry.hadOtherIngredients })),
      [
        { id: "meal-1", hadOtherIngredients: true },
        { id: "meal-2", hadOtherIngredients: false },
      ],
    );
    assert.deepEqual(snap.acquired, { grams: 500 });
  });

  it("returns null acquired when item was unchecked", () => {
    const snap = captureDeletedListItemUndoSnapshot({
      item: { key: "food-skyr:raw", acquiredGrams: 0 },
      manualItems: [],
      addedMeals: [],
    });
    assert.equal(snap.acquired, null);
    assert.deepEqual(snap.removedManualItems, []);
    assert.deepEqual(snap.affectedMeals, []);
  });
});
