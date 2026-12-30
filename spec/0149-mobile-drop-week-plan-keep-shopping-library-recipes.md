---
id: 0149-mobile-drop-week-plan-keep-shopping-library-recipes
title: Drop weekly meal planner and keep Shopping, Library, and Recipes in Plan
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, contracts, plan, shopping-list, library, recipes, cleanup, ux]
---

# Drop weekly meal planner and keep Shopping, Library, and Recipes in Plan

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Supersedes: [0143-mobile-weekly-meal-planner-and-fit-to-goal.md](./0143-mobile-weekly-meal-planner-and-fit-to-goal.md), [0145-mobile-my-plans-unified-meal-sheet-and-beginner-flow.md](./0145-mobile-my-plans-unified-meal-sheet-and-beginner-flow.md)
Related specs: [0120-mobile-recipes-and-bakers-mode.md](./0120-mobile-recipes-and-bakers-mode.md), [0144-mobile-weekly-shopping-list.md](./0144-mobile-weekly-shopping-list.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md)

## Brief

### Why

- **The weekly meal planner adds heavy UI and state complexity that is no longer wanted.** Week templates, drafts, My Plans, Fit to Goal scaling, Unified Meal Sheet, Post-Commit onboarding, and Food Log slot synchronization create a large maintenance surface and extra navigation depth inside the Plan tab.
- **Recipes are buried behind two levels of tabs because Week occupies a top slot.** Today the Plan tab splits into `Week | Shopping | Library`, forcing Saved Meals and Recipes into a nested segmented control inside `Library`.
- **Shopping List copy and empty states still assume an active Week Plan.** Without a weekly planner, the Shopping List should stand on its own around added meals, recipes, individual foods, live sharing, and any future planned Food Log entries.

### What

Remove all weekly meal planner features (`Week` tab, `WeekPlanView`, `MyPlansSheet`, `NewPlanSheet`, `RemovePlanSheet`, `FitToGoalSheet`, `UnifiedMealSheet`, `PostCommitScreen`, `weekPlanStore`, `weekPlanUiHelpers`, and contracts `weekPlan` / `weekPlanScaling` modules) while keeping **Shopping**, **Library**, and **Recipes** as three direct top-level tabs inside the **Plan** tab.

```text
┌──────────────────────────────────────────────────────────┐
│ Plan                                      [Tab Actions]  │
│ Subtitle matching the active tab                         │
├──────────────────────────────────────────────────────────┤
│ [ Shopping (N) ]     [ Library ]         [ Recipes ]     │
├──────────────────────────────────────────────────────────┤
│                                                          │
│  Active tab content:                                     │
│   • Shopping — ShoppingListView (aisle/meal views,       │
│                food & meal add, live sharing, ranges)    │
│   • Library  — Saved & Frequent Meals (search, filters,  │
│                sort, bulk select, New/Edit Meal, Share,  │
│                Meal Insights, + Add to Food Log day)     │
│   • Recipes  — Custom Recipes & Baker's Mode (filters,   │
│                New/Edit/Duplicate/Log/Delete)            │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

- **Plan tab navigation (`PlanScreen`):**
  - Replace the `Week | Shopping | Library` + nested `Saved Meals | Recipes` hierarchy with a single top-level segmented control: **Shopping** (default) | **Library** | **Recipes**.
  - Remove the brand-new-user tab hiding gate (which only existed for the Week starter-week onboarding).
  - Header action buttons follow the active tab (`Select` + `New Meal` on **Library**, `New Recipe` on **Recipes**, none on **Shopping**).
- **Shopping tab (`ShoppingListView` + `shoppingListStore` + `@diana/contracts`):**
  - Keep all shopping list capabilities: date ranges, aisle/meal dual views, `+ Add food` and `+ Add meal` search sheets, meal-aware removal, acquired-quantity tracking, and live sharing.
  - Remove `activePlan` and `onOpenWeekTab` props, the "Go to Week" CTA, and copy referencing an active Week Plan. Empty states prompt the user to add foods or meals directly.
  - Keep reading any manually planned `FoodEntry` items in the selected date range alongside added meals and manual items, without requiring a `WeekPlan`.
- **Library tab (Saved & Frequent Meals):**
  - Keep search, advanced filters, sorting, multi-select bulk remove, New/Edit Meal, Share, and Meal Insights.
  - Simplify the `+ Add` day picker sheet to add the meal directly to the chosen day's Food Log without Week Plan draft/live/slot-collision branching.
- **Recipes tab:**
  - Promoted to a top-level tab in Plan with all existing Custom Recipes and Baker's Mode features intact.
- **Food Log, Timeline, and Auth cleanup:**
  - Remove `weekPlanActions` synchronization hooks (`applyWeekPlan`, `undoWeekPlan`, `removeWeekPlan`, slot skip/hand-edit/restore sync) from `foodLogStore` and `foodLogEngine`.
  - Keep general `FoodEntry.status === "planned"` support intact (for future-date entries added from Library, Recipes, Friends, or Timeline copy-to-date, and 1-tap `✓` confirm eaten).
  - Remove `planWeekKey`/`planSlotId` "from plan" label and plan-slot grouping in `TimelineScreen` so any existing legacy plan-owned entries behave as ordinary planned entries.
  - Clear any legacy `@diana/week_plans` local storage key on account deletion/reset without retaining `weekPlanStore`.
- **Backwards compatibility (Hard Rule):**
  - Keep optional `planWeekKey` and `planSlotId` fields on `FoodEntrySchema` in `@diana/contracts` so older mobile clients and existing local/synced entries remain valid.
  - Keep `"week-plan"` accepted in `ShoppingItemMealContributionSchema` and `ShoppingMealGroupSchema` (and server `sharedShoppingDb`) so older mobile clients and existing shared shopping list snapshots on the API continue to work without errors.
  - Retain `getWeekDateKeys` and `getWeekStartDateKey` exports in `@diana/contracts` (moved out of `weekPlan.ts`) for Shopping List and other callers.

### What it costs

- **Significant net code reduction** across `apps/mobile` and `packages/contracts` (thousands of lines of Week Plan UI, store, scaling, and tests removed).
- **Existing local Week Plans on user devices** are no longer displayed or edited after updating; any planned `FoodEntry` items already committed to the Food Log remain intact as normal planned entries.
- **No API breaking changes or database migrations.**

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
