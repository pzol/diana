---
id: 0152-mobile-shopping-list-manual-only
title: Stop auto-importing planned Food Log meals into Shopping List
status: release
build: 69
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, contracts, plan, shopping-list, ux]
---

# Stop auto-importing planned Food Log meals into Shopping List

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0149-mobile-drop-week-plan-keep-shopping-library-recipes.md](./0149-mobile-drop-week-plan-keep-shopping-library-recipes.md), [0151-mobile-shopping-list-item-swipe-actions.md](./0151-mobile-shopping-list-item-swipe-actions.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md)

## Brief

### Why

- **Planned Food Log entries pollute the Shopping List without being asked.** `buildWeeklyShoppingList` currently auto-imports every `status: "planned"` Food Log entry in the active date range, filling **Plan → Shopping** with items the user never added to their grocery list.
- **Removing unwanted auto-imported items creates a cluttered `HIDDEN BY YOU` list.** Because auto-imported Food Log entries cannot be deleted from Shopping, removing them records `dismissedByKey` tombstones and displays them in an always-expanded **`HIDDEN BY YOU (N)`** card at the bottom of the screen.
- **Shopping should be strictly opt-in.** Only foods and meals explicitly added on the Shopping screen (`+ Add item` and `+ Add meal`) belong on the shopping list.
- **Food-search items added via `+ Add item` are invisible in the `By meal` view.** Because food-search items with `foodId` + `grams > 0` are folded out of `manualItems` into `aisleGroups[].items` with `sourceKind: "added-item"`, and `buildShoppingMealGroups` skips `"added-item"` contributions, the **By meal** view renders neither a meal card nor an *Extras & added items* row for them — leaving the screen blank while the header says `0 / 1 in cart · 1 to buy`.

### What

Make the Shopping List strictly manual/explicit — built **only** from items and meals added on the Shopping screen — and make deleting standalone added items truly delete them instead of hiding them.

```text
Before:
  Food Log (planned entries) ──┐
  + Add meal (addedMeals)    ──┼──▶ buildWeeklyShoppingList ──▶ Shopping List
  + Add item (manualItems)   ──┘                                (deleting hides into HIDDEN BY YOU)

After:
  + Add meal (addedMeals)    ──┬──▶ buildWeeklyShoppingList ──▶ Shopping List
  + Add item (manualItems)   ──┘                                (standalone items truly delete + Undo;
                                                                 any dismissed meal items stay collapsed)
```

- **Stop auto-importing Food Log entries:**
  - `buildWeeklyShoppingList` in `@diana/contracts` no longer reads `status: "planned"` or counted-eaten Food Log `entries` into shopping occurrences, meal groups, or `noLongerNeeded` deltas.
  - Shopping lists contain **only** `record.addedMeals` (added via `+ Add meal`) and `record.manualItems` (added via `+ Add item`, both food-search and custom text).
  - Previously dismissed Food Log items automatically disappear from `hiddenItems` (because they are no longer generated as occurrences), without requiring any destructive storage migration.
- **True deletion for all shopping items (no `HIDDEN BY YOU` graveyard):**
  - Deleting a free-text manual item calls `removeManualItem` (as today) with timed **Undo**.
  - Deleting any food-search item or `+ Add meal` ingredient — via swipe-left **Delete** or `••• → Remove from shopping list` — permanently removes it using the existing `removeAddedPortionOfItem` action and `remove-added-portion` shared mutation (which removes matching foldable `manualItems` and strips the ingredient from `addedMeals`, dropping any emptied meal, and clearing its `acquiredByKey` entry) with a timed **Undo** toast. It never writes to `dismissedByKey` or `HIDDEN BY YOU`.
  - Remove the now-redundant **Already have it** (hide) action from `ShoppingItemActionSheet` for manual/added items; only if viewing a legacy collaborator snapshot from an older client that still contains `plannedGrams > 0` or `hiddenItems` do those legacy fallbacks appear (with legacy `HIDDEN` collapsed behind a compact toggle).
- **Show food-search added items in `By meal` view:**
  - In **By meal** view, render any standalone search-added items (items in `allActiveItems` that have `"added-item"` contributions and are not already inside a meal group — i.e., `!isShoppingItemMealLinked(item)`) inside the **Extras & added items** card alongside free-text `allManualItems` (with full swipe-to-done, swipe-to-delete, tap-to-toggle, and `•••` support, and accurate `bought/total` badge counts).
- **Backwards compatibility:**
  - Keep `entries` optional on `BuildWeeklyShoppingListInput` and preserve all existing `@diana/contracts` and `apps/api` sync/shared-shopping schemas (including `"week-plan"`, `plannedGrams`, `dismissedByKey`, and `tripsByRange`) untouched so older mobile clients and live-shared lists continue working with zero breakage.

### What it costs

- **No auto-sync from Food Log:** Users who plan future meals in Food Log and want to shop for them must add those meals explicitly via **`+ Add meal`** on the Shopping screen (which already supports Recipes, Saved Meals, and Frequent Meals).
- **API redeploy for shared-list cleanup parity:** `@diana/contracts` (`sharedShoppingList.ts`) is also executed by `apps/api`, so redeploying `apps/api` picks up the clean `remove-added-portion` check-off cleanup on shared lists. No API routes, database tables, or sync schemas change; backwards compatibility is preserved.
- **Date-range check-off scoping deferred:** Keeping check-offs scoped per date range vs. week-wide is left unchanged in this spec and can be simplified in a follow-up if needed.

## Requirements

- **R1 — Strictly manual shopping list:** `buildWeeklyShoppingList` only includes items explicitly added via `+ Add item` (`record.manualItems`) and `+ Add meal` (`record.addedMeals`). Food Log entries (`status: "planned"` or eaten) are never auto-imported into the shopping list. `BuildWeeklyShoppingListInput.entries` remains optional for backwards compatibility.
- **R2 — Deleting any item truly deletes it:** Swiping left (**Delete**) or tapping `••• → Remove from shopping list` on any item (free-text manual, food-search added, or `+ Add meal` ingredient) permanently deletes it via `removeManualItem` or `removeAddedPortionOfItem` + `remove-added-portion` with a timed **Undo** toast — clearing any `acquiredByKey` / `dismissedByKey` entries for that item so it never ends up in `HIDDEN BY YOU` or `NO LONGER NEEDED`. (Legacy collaborator snapshots from older clients with `plannedGrams > 0` keep their existing fallback.)
- **R3 — Food-search added items visible in `By meal` view:** In **By meal** view, standalone food-search items (folded from `manualItems` with no meal group) render inside the **Extras & added items** card alongside free-text `manualItems`, with accurate `bought/total` counts and full tap/swipe/`•••` interactions.
- **R4 — Clean UI & backwards compatibility:** `Already have it` is hidden for non-legacy items (`plannedGrams === 0`), any legacy `HIDDEN` section starts collapsed behind a compact toggle row, and no API routes, database tables, or sync/shared-shopping schemas break backwards compatibility with older mobile clients.

## Implementation plan

- [x] **Slice 1 — Clean up `@diana/contracts` shopping list builder and `remove-added-portion` cleanup + unit tests.**
  - *Files:* `packages/contracts/src/shoppingList.ts`, `packages/contracts/src/shoppingList.test.ts`, `packages/contracts/src/sharedShoppingList.ts`, `packages/contracts/src/sharedShoppingList.test.ts`.
  - *Interfaces:* make `BuildWeeklyShoppingListInput.entries` optional and stop collecting Food Log `entries` in `buildWeeklyShoppingList`; clear `acquiredByKey[itemKey]` and `dismissedByKey[itemKey]` on `remove-added-portion` in `applySharedShoppingMutationToSnapshot` when no remaining planned/added occurrences exist; update unit tests.
- [x] **Slice 2 — Simplify mobile store delete, fix `By meal` visibility for food-search items, and simplify `ShoppingListView` / `ShoppingItemActionSheet`.**
  - *Files:* `apps/mobile/src/store/shoppingListStoreCore.ts`, `apps/mobile/src/store/shoppingListStoreCore.test.ts`, `apps/mobile/src/features/plan/shoppingSwipeHelpers.ts`, `apps/mobile/src/features/plan/shoppingSwipeHelpers.test.ts`, `apps/mobile/src/features/plan/ShoppingItemActionSheet.tsx`, `apps/mobile/src/features/plan/ShoppingListView.tsx`.
  - *Interfaces:* clear `acquiredByKey`/`dismissedByKey` in `removeAddedPortionOfItem`; add `getStandaloneAddedListItems` helper + unit tests; render standalone food-search items in **By meal** *Extras & added items*; make swipe-left Delete and `••• → Remove from shopping list` immediately delete all non-legacy items with timed Undo; hide `Already have it` for non-legacy items and collapse any legacy `HIDDEN` section by default.

## Shipped

- Removed Food Log `entries` auto-import from `buildWeeklyShoppingList` (`packages/contracts/src/shoppingList.ts`) and stopped passing `entries` from `PlanScreen.tsx`, so shopping lists contain only items added via `+ Add item` and `+ Add meal`; suppressed orphaned `noLongerNeeded` entries and counted only real meal contributions in `mealCount`.
- Updated `removeAddedPortionOfItem` (`shoppingListStoreCore.ts`) and `applySharedShoppingMutationToSnapshot` (`sharedShoppingList.ts`) to clear `acquiredByKey` and `dismissedByKey` on deletion, and wired both swipe-left **Delete** and `••• → Remove from shopping list` (`ShoppingListView.tsx`, `ShoppingItemActionSheet.tsx`) to permanently delete all non-legacy items with a faithful timed **Undo** (`captureDeletedListItemUndoSnapshot` restoring meals, manual items, and check-offs).
- Fixed `By meal` visibility for food-search added items and mixed items' extra search-added portions (`getStandaloneAddedListItems` in `shoppingSwipeHelpers.ts`), sorted Extras unchecked-first, removed redundant **Already have it** for non-legacy items, and collapsed any legacy `HIDDEN` section behind a toggle.
