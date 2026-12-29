---
id: 0144-mobile-weekly-shopping-list
title: Weekly shopping list from planned meals and recipes with acquired-quantity tracking
status: spec
created: 2026-12-29
updated: 2026-12-29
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

- **Local-first storage & sync:** Adds a `shoppingLists` record keyed by week/range (storing `listStartedAt`, per-item `quantityAcquired`, manual items, batch round-up toggles, and remembered aisle overrides) to `@diana/contracts`, `AsyncStorage`, and the existing record sync queue. No backend endpoints or external grocery APIs required.
- **Dependency:** Builds on `WeekPlan` and snapshotted recipe ingredients introduced in [0143](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md).

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
