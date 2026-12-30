---
id: 0144-mobile-weekly-shopping-list
title: Weekly shopping list from planned meals and recipes with acquired-quantity tracking
status: release
build: 65
created: 2026-12-29
updated: 2026-12-30
owner: pzol
tags: [mobile, contracts, plan, shopping-list, recipes, sync, ux]
---

# Weekly shopping list from planned meals and recipes with acquired-quantity tracking

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0120-mobile-recipes-and-bakers-mode.md](./0120-mobile-recipes-and-bakers-mode.md), [0143-mobile-weekly-meal-planner-and-fit-to-goal.md](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md)

## Brief

### Why

- **Planning a week of meals still leaves users manually copying ingredients into a separate notes app.** Even when a user has planned every meal and recipe for the week, Diana provides no way to sum ingredients across days or check off what is already at home or in the cart.
- **Recipes logged in `single` mode do not carry ingredients on `FoodEntry`.** Deriving a shopping list from Food Log entries alone would miss every recipe's raw ingredients, and a simple checked/unchecked boolean breaks the moment a user edits Thursday's dinner mid-week after already shopping.
- **Full pantry-inventory tracking causes high abandonment.** Users want a fast, accurate gap list for the week they are about to shop for — not a virtual fridge database to maintain.

### What

Add the **`Shopping`** segment to the **Plan** tab (`Week` | `Shopping` | `Library`), generating a live, aisle-grouped, deduplicated grocery list directly from `WeekPlan` ([0143](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md)) and manually planned entries — with acquired-quantity tracking, lightweight batch rounding, manual items, and 1-tap share.

```text
  [ Plan Tab: Week | Shopping | Library ]
  ┌──────────────────────────────────────────────────────────────────┐
  │ 📅 Mon 5 – Sun 11 (Future week) ▾     [ Thu changed · 1 to buy ] │
  ├──────────────────────────────────────────────────────────────────┤
  │ Makaron z indykiem · 4.7 of 6 servings      [ Round up (6)? ]    │
  ├──────────────────────────────────────────────────────────────────┤
  │ MEAT & FISH                                            2 to buy  │
  │ [ ] Pierś z kurczaka bez skóry                         +200 g    │
  │     Bought 900 g · Need 200 g more                               │
  │ [ ] Wołowina stir-fry (polędwica)                       160 g    │
  │     Added by Thu exception                                       │
  │                                                                  │
  │ DAIRY & EGGS                                            In cart  │
  │ [✓] Skyr naturalny                                    1,540 g    │
  │     7 breakfasts · 1,540 g bought                                │
  │ [✓] Jaja kurze (L)                                      4 pcs    │
  │     4 pcs (~220 g)                                               │
  │                                                                  │
  │ NO LONGER NEEDED                                         1 item  │
  │ [–] ~~Łosoś atlantycki wędzony~~                          0 g    │
  │     Removed when Thu dinner swapped                              │
  ├──────────────────────────────────────────────────────────────────┤
  │ [ + Add manual item ]                              [ ↗ Share ]   │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Source of Truth & Date Range

- Built from the active `WeekPlan` (using **snapshotted recipe ingredients** so later edits to a recipe in the Library do not silently mutate the current shopping list) plus any manually planned `FoodEntry` items in range.
- **Smart default range:** Follows the week just applied or currently viewed in `Week`:
  - **Future week** (e.g., planning next week on Sunday evening): defaults to **`Mon → Sun`** (full 7 days).
  - **Current week:** defaults to **`Today → Sun`**.
  - The date range pill (`📅 Mon 5 – Sun 11 ▾`) is always visible and editable for users who shop twice a week (e.g., Mon–Wed and Thu–Sun).

#### 2. `quantityAcquired` Tracking & Post-Shopping Eaten Rule

- Instead of a boolean checkbox, each shopping item stores `quantityAcquired` (in grams or piece units) alongside `listStartedAt`.
- **Post-shopping eaten rule:** Only meals eaten **before `listStartedAt`** are excluded from the required total. Meals eaten *after* shopping has started remain counted toward required total — so eating Monday's 180 g of chicken after buying 900 g never falsely reports `180 g spare`. Only skipping, removing, or reducing a planned meal creates spare food.
- **Mid-week edit transitions** (surfaced with a compact banner, e.g., `Thursday changed · 2 items to buy`):

| Plan change after item was checked off | Shopping list behavior |
|---|---|
| Required rises (`900 g → 1,100 g`) | Item reopens with highlight: `Bought 900 g · Need 200 g more` (`+200 g`) |
| Required falls (`900 g → 740 g`) | Stays checked, annotated `160 g spare` |
| Required drops to `0` | Moves to **`No longer needed`** section (never silently vanishes) |
| Manual extra item (e.g., `"paper towels"`) | Never modified or removed by plan edits |

#### 3. Ingredient Aggregation, Units & Lightweight Batch Rounding

- **Deduplication & mixed units:** Merge items by `foodId` (and normalized Polish food name fallback) using each item's `totalGrams`. Display a shop-friendly unit when piece weight is known (`Jaja kurze (L) · 4 pcs (~220 g)`). When piece weight is unknown across mixed units, display `2 pcs + 100 g` and never guess.
- **Raw vs. cooked separation:** Keep cooked-weight foods explicitly labeled (`550 g cooked`) and never silently merge them with dry/raw counterparts (`ryż suchy` vs. `ryż gotowany`).
- **Lightweight per-recipe batch rounding:**
  - By default, sum **exact planned servings** (including fractional scaled servings, e.g., `4.7 of 6 servings`).
  - For multi-serving recipes whose total planned servings are not a whole multiple of `recipe.servings`, display an inline pill: `Round up to 1 batch (6)?` (or `Round up to 2 batches (8)?` for 7 servings of a 4-serving recipe).
  - Toggling the pill scales that recipe's grocery quantities up to the next full batch multiple, persists the choice for that recipe and week, and recalculates automatically if the week's plan changes.

#### 4. Aisle Grouping, Manual Items & Share

- Group items into supermarket aisles (**Produce**, **Dairy & Eggs**, **Meat & Fish**, **Bakery**, **Pantry & Dry**, **Frozen**, **Drinks**, **Other**) seeded from food categories/ontology metadata where available, falling back to **Other**.
- Users can reassign an item's aisle; Diana remembers manual aisle moves per `foodId` for future weeks.
- **`+ Add manual item`** lets users add non-tracked household items (e.g., `"olive oil"`, `"paper towels"`).
- **`↗ Share`** exports a clean, aisle-grouped plain-text checklist (unchecked remaining items by default, with an option to include all) via the native OS share sheet / clipboard for WhatsApp, Apple Reminders, or Notes.

### What it costs

- **Local-first storage (multi-device sync deferred):** Adds a `shoppingLists` record keyed by week (storing `listStartedAt`, per-item `quantityAcquired`, manual items, batch round-up toggles, and remembered aisle overrides) to `@diana/contracts` and local-first `AsyncStorage` (`diana.shoppingLists.v1`, wiped on account deletion). Multi-device cloud sync is deferred to the same follow-up `02xx` sync spec as `weekPlans`. No backend endpoints or external grocery APIs required.
- **Dependency:** Builds on `WeekPlan` and snapshotted recipe ingredients introduced in [0143](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md).

## Requirements

- **R1 (Source of truth & editable date range):** Built from the active `WeekPlan` (using snapshotted meal/recipe ingredients) plus manually planned `FoodEntry` items within `[rangeStart, rangeEnd]`. Defaults to `Mon → Sun` for future weeks and `Today → Sun` for the current week, with an editable range selector for twice-weekly shoppers.
- **R2 (`quantityAcquired` & post-shopping eaten rule):** Each shopping item tracks `quantityAcquired` (in grams/pieces) alongside `listStartedAt`. Only meals eaten **before `listStartedAt`** are excluded from required totals; meals eaten after `listStartedAt` remain counted so eating Monday's chicken never creates false spare food. Rising need reopens as `Need +X g more`; falling need stays checked with `X g spare`; zero need moves to `No longer needed` (never silently vanishes).
- **R3 (Deduplication, mixed units, raw vs. cooked & batch rounding):** Merges items by `foodId` (or normalized Polish name fallback) keeping cooked-weight foods explicitly labeled and separate from raw/dry counterparts. Displays shop-friendly units when piece weight is known (`4 pcs (~220 g)`) and `2 pcs + 100 g` without guessing when unknown. Multi-serving recipes with partial/non-multiple total servings surface an inline `Round up to N batch(es) (M)?` toggle persisted per recipe and week.
- **R4 (Aisles, manual items, Share & account wipe):** Groups items into 8 supermarket aisles (`produce`, `dairy-eggs`, `meat-fish`, `bakery`, `pantry-dry`, `frozen`, `drinks`, `other`) seeded from food metadata/keywords with remembered manual aisle moves per `foodId`. Supports manual household items (untouched by plan edits), 1-tap plain-text OS Share / clipboard export, and full local wipe during account deletion.

## Implementation plan

- [x] **Slice 1 — Contracts: `shoppingList.ts` schemas, aggregation, acquired deltas, batch rounding, aisles, and Share export**
  - *Files:* `packages/contracts/src/shoppingList.ts`, `packages/contracts/src/shoppingList.test.ts`, `packages/contracts/src/index.ts`
  - *Interfaces:* `ShoppingAisle`, `ShoppingListStateSchema`, `ShoppingListManualItemSchema`, `ShoppingListView`, `ShoppingListViewItem`, `ShoppingRecipeBatchCandidate`, `getDefaultShoppingRange`, `inferShoppingAisle`, `buildWeeklyShoppingList`, `formatShoppingListShareText`.
- [x] **Slice 2 — Mobile Store: `shoppingListStoreCore` persistence and account-deletion wipe**
  - *Files:* `apps/mobile/src/store/shoppingListStoreCore.ts`, `apps/mobile/src/store/shoppingListStoreCore.test.ts`, `apps/mobile/src/store/shoppingListStore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.test.ts`, `apps/mobile/src/lib/auth/authStore.ts`
  - *Interfaces:* `createShoppingListStore` (defensive per-row AsyncStorage persistence with `loadFailed` wipe guard, range-scoped `tripsByRange` carry-over, `setItemAcquired`, `unacquireItem`, `toggleRecipeBatchRoundUp`, `addManualItem`, `toggleManualItem`, `removeManualItem`, `setAisleOverride`, `setDateRange`, `resetWeekList`, `clear`), `useShoppingListStore`, `shoppingListActions`, and `resetShoppingLists` in `AccountDeletionWipeDeps`.
- [x] **Slice 3 — Mobile UI: `ShoppingListView` and `PlanScreen` Shopping tab wiring**
  - *Files:* `apps/mobile/src/features/plan/ShoppingListView.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - *Interfaces:* Full Shopping tab UI with date-range presets/editor, progress bar, reopened-delta banner, per-recipe batch round-up pills, aisle-grouped checkable rows (showing `Need +X g more`, `X g spare`, raw vs cooked, mixed units), inline aisle reassignment sheet, `No longer needed` section, manual item composer, and native `Share` button.

## Shipped

- Implemented the weekly shopping list engine in `@diana/contracts` (`packages/contracts/src/shoppingList.ts`, `shoppingList.test.ts`, re-exported via `index.ts`) with range-scoped shopping trips (`tripsByRange`), non-destructive overlapping-range carry-over (`computeRangeCarryOver`), frozen start snapshots (`captureShoppingStartSnapshot`), per-item `coveredDates` and dynamic dropped/uncovered eaten-meal accounting, `quantityAcquired` delta tracking (`to-buy`, `need-more`, `acquired`, `no-longer-needed`), raw vs. cooked separation, mixed-unit / piece-count formatting, per-recipe batch round-up scaling, Polish + English aisle inference, `formatGramsWithUnit`, `Object.hasOwn` lookup hardening, and plain-text Share formatting.
- Implemented local-first shopping list persistence in `@diana/mobile` (`apps/mobile/src/store/shoppingListStoreCore.ts`, `shoppingListStore.ts`, `shoppingListStoreCore.test.ts`) with per-row defensive AsyncStorage hydration, `loadFailed` wipe guard, automatic `listStartedAt` cleanup when all items are unchecked or removed, and full local wipe on account deletion (`deleteAccountCore.ts`, `authStore.ts`, `deleteAccountCore.test.ts`).
- Built the **Plan → Shopping** tab UI (`apps/mobile/src/features/plan/ShoppingListView.tsx`, wired in `PlanScreen.tsx` with single-pass list computation, `foodCategoriesById` from Polish staples/recents/custom foods, and a live `Shopping (N)` tab badge) featuring smart date-range defaults and presets, progress bar, mid-week delta banner, per-recipe batch round-up toggles, aisle-grouped checklist with remembered move-to-aisle overrides, `No longer needed` section, manual household items, reset confirmation, and 1-tap Share.
