import type { ShoppingListViewItem } from "@diana/contracts";
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FLING_MIN_OFFSET,
  SWIPE_FLING_VELOCITY,
  SWIPE_FULL_COMMIT_THRESHOLD,
  SWIPE_MAX_DRAG,
  SWIPE_SNAP_THRESHOLD,
  shouldCaptureHorizontalSwipe,
} from "../shared/swipeGestureHelpers";

export {
  SWIPE_ACTION_WIDTH,
  SWIPE_FLING_MIN_OFFSET,
  SWIPE_FLING_VELOCITY,
  SWIPE_FULL_COMMIT_THRESHOLD,
  SWIPE_MAX_DRAG,
  SWIPE_SNAP_THRESHOLD,
  shouldCaptureHorizontalSwipe,
};

export type SwipeSide = "done" | "delete" | null;

export type SwipeReleaseDecision =
  { kind: "commit"; side: "done" | "delete" } | { kind: "snap"; side: "done" | "delete" } | { kind: "close" };

export function clampSwipeOffset(rawOffset: number, openSide: SwipeSide = null): number {
  if (openSide === "done") {
    return Math.max(0, Math.min(SWIPE_MAX_DRAG, rawOffset));
  }
  if (openSide === "delete") {
    return Math.max(-SWIPE_MAX_DRAG, Math.min(0, rawOffset));
  }
  return Math.max(-SWIPE_MAX_DRAG, Math.min(SWIPE_MAX_DRAG, rawOffset));
}

export function resolveSwipeRelease(params: { finalX: number; vx: number }): SwipeReleaseDecision {
  const { finalX, vx } = params;

  if (finalX > 0) {
    if (finalX >= SWIPE_FULL_COMMIT_THRESHOLD || (vx > SWIPE_FLING_VELOCITY && finalX > SWIPE_FLING_MIN_OFFSET)) {
      return { kind: "commit", side: "done" };
    }
    if (finalX >= SWIPE_SNAP_THRESHOLD) {
      return { kind: "snap", side: "done" };
    }
    return { kind: "close" };
  }

  if (finalX < 0) {
    if (finalX <= -SWIPE_FULL_COMMIT_THRESHOLD || (vx < -SWIPE_FLING_VELOCITY && finalX < -SWIPE_FLING_MIN_OFFSET)) {
      return { kind: "commit", side: "delete" };
    }
    if (finalX <= -SWIPE_SNAP_THRESHOLD) {
      return { kind: "snap", side: "delete" };
    }
    return { kind: "close" };
  }

  return { kind: "close" };
}

export function resolveSwipeDoneMeta(isDone: boolean): {
  label: string;
  icon: "checkCircle" | "refresh";
  tone: "success" | "primary";
} {
  if (isDone) {
    return { label: "Undo", icon: "refresh", tone: "primary" };
  }
  return { label: "Done", icon: "checkCircle", tone: "success" };
}

/**
 * True only when a shopping list item is backed by at least one planned meal/recipe
 * or an added meal (as opposed to standalone search-added items folded into the list).
 */
export function isShoppingItemMealLinked(
  item: Pick<ShoppingListViewItem, "plannedGrams" | "mealContributions">,
): boolean {
  if (item.plannedGrams > 0) return true;
  return item.mealContributions.some((contrib) => contrib.sourceKind !== "added-item");
}
