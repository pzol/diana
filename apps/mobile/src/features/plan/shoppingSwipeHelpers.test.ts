import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FLING_MIN_OFFSET,
  SWIPE_FLING_VELOCITY,
  SWIPE_FULL_COMMIT_THRESHOLD,
  SWIPE_MAX_DRAG,
  SWIPE_SNAP_THRESHOLD,
  clampSwipeOffset,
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
