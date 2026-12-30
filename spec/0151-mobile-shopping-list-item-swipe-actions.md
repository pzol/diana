---
id: 0151-mobile-shopping-list-item-swipe-actions
title: Add swipe-to-done and swipe-to-delete actions to shopping list items
status: spec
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
