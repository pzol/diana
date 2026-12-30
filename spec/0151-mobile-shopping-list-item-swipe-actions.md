---
id: 0151-mobile-shopping-list-item-swipe-actions
title: Add swipe-to-done and swipe-to-delete actions to shopping list items
status: release
build: 69
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, plan, shopping-list, gestures, ux]
---

# Add swipe-to-done and swipe-to-delete actions to shopping list items

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md)

## Brief

### Why

- **Removing a shopping item currently takes too many taps while in-store.** Deleting an item requires tapping the small `•••` icon button on the right edge, opening `ShoppingItemActionSheet`, and tapping **Remove from shopping list** — slow and awkward one-handed while pushing a cart.
- **Shopping rows lack the swipe affordance users already expect from the rest of Diana.** Food Log (`TimelineScreen`) and Plan library rows already support swipe-to-delete via `SwipeToDeleteRow`, so shopping list rows feel inconsistent when swiping does nothing.
- **Quick one-handed triage needs both positive and negative gestures.** Shoppers alternate between marking items done as they pick them up and deleting items they no longer want; supporting both swipe-right (Done / Undo) and swipe-left (Delete) turns item triage into a single thumb motion.

### What

Wrap active shopping list item rows in `ShoppingListView` with a bidirectional swipeable row component supporting **swipe right → Mark done / Undo** and **swipe left → Delete**, across both **By aisle** and **By meal** views (for both personal and shared collaborator lists).

```text
Default row (inside aisle or meal card):
┌──────────────────────────────────────────────────────────┐
│  ○  Chicken breast · 2 meals                600 g   •••  │
└──────────────────────────────────────────────────────────┘

Swipe right → Mark done (or Undo when already checked):
┌──────────────┬───────────────────────────────────────────┐
│  ✓  Done     │  ○  Chicken breast · 2 meals       600 g  │
│  (success)   │                                           │
└──────────────┴───────────────────────────────────────────┘

Swipe left → Delete:
┌───────────────────────────────────────────┬──────────────┐
│  Chicken breast · 2 meals         600 g   │  🗑  Delete  │
│                                           │   (danger)   │
└───────────────────────────────────────────┴──────────────┘
```

- **Swipe right → Mark done / Undo:**
  - Swiping right on an unchecked or `need-more` item reveals a green (`success`) **Done** action (`checkCircle` / `check`).
  - Swiping right on an already-checked item reveals a neutral/primary **Undo** action so accidental check-offs can be reversed with the same gesture.
  - Partial swipe snaps the action button open (tappable); full swipe past the commit threshold (or fast fling) fires haptic feedback, toggles the item immediately using the existing toggle handlers (`handleTogglePlanItem`, `handleToggleManualItem`, `handleToggleMealGroupItem`), and springs the row back closed.
- **Swipe left → Delete:**
  - Swiping left reveals a red (`danger`) **Delete** action (`trash`).
  - Partial swipe snaps the `Delete` button open; full swipe past the commit threshold (or fast fling) triggers deletion immediately with haptic feedback:
    - **Manual items:** removed immediately via `handleRemoveManualItem` with the existing timed **Undo** toast.
    - **Non-meal-linked list items:** dismissed/removed immediately via `handleDismissItem(item, "removed")` with the existing timed **Undo** toast.
    - **Meal-linked list items** (in either By aisle or By meal view): opens `ShoppingItemActionSheet` directly on the meal-aware `confirm-remove` breakdown (so the user can choose *Remove only added X g* or *Remove all Y g*) and springs the row back closed.
- **Scope & coexistence:**
  - Applies to all active item rows in **By aisle** (`renderPlanItemRow`, `renderManualItemRow`) and **By meal** (`renderMealGroupCard` ingredient rows and the *Extras & added items* manual rows).
  - Does **not** apply to `NO LONGER NEEDED` or `HIDDEN` sections (which already expose inline `Dismiss` / `Restore` buttons).
  - Existing tap-to-toggle and `•••` (`ShoppingItemActionSheet` for *Already have it*, *Edit quantity*, *Move to aisle*, and *Remove*) remain intact for accessibility and web/desktop users.
  - Works identically on shared lists (owner and collaborator views), dispatching the existing `SharedShoppingMutation`s with no sync protocol changes.
  - Horizontal swipe activation guards against stealing vertical `ScrollView` gestures, and row foregrounds use opaque theme surfaces (`surface` / `warningBg`) so action backdrops never bleed through.

### What it costs

- **Mobile UI-only change:** No API, sync, database, or `@diana/contracts` changes; zero backwards-compatibility risk.
- **Gesture sensitivity care:** Horizontal swipe detection must keep a clear angle threshold (matching `SwipeToDeleteRow`) so vertical scrolling through long shopping lists stays smooth on iOS and Android.

## Requirements

- **R1 — Bidirectional swipe row component:** Active shopping list rows support swiping right to reveal **Done** (green `success` backdrop, `checkCircle` icon) when unchecked/`need-more` or **Undo** (`primary` backdrop, `refresh` icon) when already checked, and swiping left to reveal **Delete** (red `danger` backdrop, `trash` icon). Partial swipes snap open to a tappable action button; full swipes past the commit threshold or fast flings commit immediately with haptic feedback.
- **R2 — Toggle and delete semantics across item kinds:**
  - Swiping right invokes the existing toggle handler (`handleTogglePlanItem`, `handleToggleManualItem`, or `handleToggleMealGroupItem`) and springs the row back closed.
  - Swiping left on a manual item removes it via `handleRemoveManualItem` (with the existing timed Undo toast).
  - Swiping left on a non-meal-linked list item removes/hides it via `handleDismissItem(item, "removed")` (with the existing timed Undo toast).
  - Swiping left on a meal-linked list item opens `ShoppingItemActionSheet` directly on the meal-aware `confirm-remove` breakdown and springs the row back closed.
- **R3 — Coverage, scroll hygiene, and coexistence:**
  - Applies to all active item rows in both **By aisle** and **By meal** views (including *Extras & added items*), for both owner and shared collaborator lists.
  - Does not wrap `NO LONGER NEEDED` or `HIDDEN` rows.
  - Horizontal swipe activation preserves vertical `ScrollView` scrolling, at most one row stays snapped open at a time, row foregrounds use opaque theme surfaces so backdrops never bleed through, and existing tap-to-toggle and `•••` actions remain unchanged.
- **R4 — Pure helper tests & zero regressions:** Swipe gesture capture, offset clamping, release decision thresholds, and done/undo metadata are implemented in a pure Node-testable helper with unit tests, and no API, sync, or `@diana/contracts` files change.

## Implementation plan

- [x] **Slice 1 — Add `shoppingSwipeHelpers` + unit tests, shared swipe gesture/runtime helpers, and `ShoppingSwipeRow` bidirectional swipe component.**
  - *Files:* `apps/mobile/src/features/shared/swipeGestureHelpers.ts`, `apps/mobile/src/features/shared/swipeRowRuntime.ts`, `apps/mobile/src/features/timeline/SwipeToDeleteRow.tsx`, `apps/mobile/src/features/plan/shoppingSwipeHelpers.ts`, `apps/mobile/src/features/plan/shoppingSwipeHelpers.test.ts`, `apps/mobile/src/features/plan/ShoppingSwipeRow.tsx`.
  - *Interfaces:* pure helpers `shouldCaptureHorizontalSwipe`, `clampSwipeOffset`, `resolveSwipeRelease`, `resolveSwipeDoneMeta`, `isShoppingItemMealLinked`, `SwipeSide`, `SwipeReleaseDecision`; shared RN runtime `fireSwipeHaptic`, `springSwipeTo`, `animateSwipeDismiss`; component `ShoppingSwipeRow` accepting `itemLabel`, `isDone`, `dismissOnDelete`, `disabled`, `forceClosed`, `onOpen`, `onToggleDone`, `onDelete`, and `children`.
- [x] **Slice 2 — Wire `ShoppingSwipeRow` into `ShoppingListView` (By aisle + By meal) and support direct `confirm-remove` entry in `ShoppingItemActionSheet`.**
  - *Files:* `apps/mobile/src/features/plan/ShoppingItemActionSheet.tsx`, `apps/mobile/src/features/plan/ShoppingListView.tsx`.
  - *Interfaces:* add optional `initialMode?: "menu" | "confirm-remove"` to `ShoppingItemActionSheetProps`; add `handleSwipeDeletePlanItem` and `openSwipeRowKey` coordination in `ShoppingListView`; wrap active plan, manual, and meal-group item rows in `ShoppingSwipeRow` with opaque foreground backgrounds.

## Shipped

- Extracted shared horizontal swipe gesture constants/capture helpers (`swipeGestureHelpers.ts`) and React Native haptics/animation runtime (`swipeRowRuntime.ts`) used by both `SwipeToDeleteRow` and the new bidirectional `ShoppingSwipeRow`.
- Added pure shopping swipe helpers (`shoppingSwipeHelpers.ts` + 15 unit tests in `shoppingSwipeHelpers.test.ts`) covering gesture capture, zero-clamped drag offsets when closing an open row, bidirectional snap/commit/fling release decisions, Done/Undo metadata, and `isShoppingItemMealLinked`.
- Built `ShoppingSwipeRow` with swipe-right (**Done** / **Undo**) and swipe-left (**Delete**) actions, haptic feedback, opaque foreground surfaces, post-delete recovery for no-op deletes, single-open-row coordination, and disabled/hidden closed action buttons.
- Wired `ShoppingSwipeRow` across all active rows in `ShoppingListView` (**By aisle** and **By meal** views, for personal and shared collaborator lists) and added direct `confirm-remove` entry to `ShoppingItemActionSheet` so standalone/manual items delete immediately with timed Undo while meal-linked items open the meal-aware removal breakdown.
