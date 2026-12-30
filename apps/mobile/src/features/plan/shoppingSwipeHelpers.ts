import {
  buildShoppingItemKey,
  formatGramsWithUnit,
  isFoldableManualItem,
  type ShoppingAddedMeal,
  type ShoppingListViewItem,
  type ShoppingManualItem,
} from "@diana/contracts";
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

/**
 * Returns active shopping list items that should appear in the `By meal` view's
 * "Extras & added items" card:
 * - standalone food-search items (not linked to any meal), and
 * - the extra search-added portion of mixed items (`manualAddedGrams > 0`).
 */
export function getStandaloneAddedListItems(items: readonly ShoppingListViewItem[]): ShoppingListViewItem[] {
  const extras: ShoppingListViewItem[] = [];
  for (const item of items) {
    if (!isShoppingItemMealLinked(item)) {
      extras.push(item);
      continue;
    }
    if (item.manualAddedGrams !== undefined && item.manualAddedGrams > 0) {
      extras.push({
        ...item,
        requiredGrams: item.manualAddedGrams,
        requiredLabel: formatGramsWithUnit(item.manualAddedGrams),
      });
    }
  }
  return extras;
}

export type DeletedListItemUndoMeal = {
  meal: ShoppingAddedMeal;
  hadOtherIngredients: boolean;
};

export type DeletedListItemUndoSnapshot = {
  removedManualItems: ShoppingManualItem[];
  affectedMeals: DeletedListItemUndoMeal[];
  acquired: { grams: number; count?: number } | null;
};

/**
 * Captures the exact manual items, added meals, and acquired state affected when
 * deleting a shopping list item so Undo can restore meals, items, and check-offs faithfully.
 */
export function captureDeletedListItemUndoSnapshot(params: {
  item: Pick<ShoppingListViewItem, "key" | "acquiredGrams" | "acquiredCount">;
  manualItems: readonly ShoppingManualItem[];
  addedMeals: readonly ShoppingAddedMeal[];
}): DeletedListItemUndoSnapshot {
  const removedManualItems = params.manualItems.filter(
    (m) =>
      isFoldableManualItem(m) &&
      buildShoppingItemKey({ ...(m.foodId !== undefined ? { foodId: m.foodId } : {}), name: m.name }) ===
        params.item.key,
  );

  const affectedMeals: DeletedListItemUndoMeal[] = [];
  for (const meal of params.addedMeals) {
    let matchedCount = 0;
    for (const ing of meal.ingredients) {
      const ingKey = buildShoppingItemKey({
        ...(ing.foodId !== undefined ? { foodId: ing.foodId } : {}),
        name: ing.name,
      });
      if (ingKey === params.item.key) {
        matchedCount += 1;
      }
    }
    if (matchedCount > 0) {
      affectedMeals.push({
        meal,
        hadOtherIngredients: meal.ingredients.length > matchedCount,
      });
    }
  }

  const acquired =
    params.item.acquiredGrams > 0
      ? {
          grams: params.item.acquiredGrams,
          ...(params.item.acquiredCount !== undefined && params.item.acquiredCount > 0
            ? { count: params.item.acquiredCount }
            : {}),
        }
      : null;

  return { removedManualItems, affectedMeals, acquired };
}
