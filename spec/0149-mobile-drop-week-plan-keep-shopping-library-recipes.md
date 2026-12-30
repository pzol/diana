---
id: 0149-mobile-drop-week-plan-keep-shopping-library-recipes
title: Drop weekly meal planner and keep Shopping, Library, and Recipes in Plan
status: release
build: 68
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
  - Clear any legacy `diana.weekPlans.v1` local storage key on account deletion/reset without retaining `weekPlanStore`.
- **Backwards compatibility (Hard Rule):**
  - Keep optional `planWeekKey` and `planSlotId` fields on `FoodEntrySchema` in `@diana/contracts` so older mobile clients and existing local/synced entries remain valid.
  - Keep `"week-plan"` accepted in `ShoppingItemMealContributionSchema` and `ShoppingMealGroupSchema` (and server `sharedShoppingDb`) so older mobile clients and existing shared shopping list snapshots on the API continue to work without errors.
  - Retain `getWeekDateKeys` and `getWeekStartDateKey` exports in `@diana/contracts` (moved out of `weekPlan.ts`) for Shopping List and other callers.

### What it costs

- **Significant net code reduction** across `apps/mobile` and `packages/contracts` (thousands of lines of Week Plan UI, store, scaling, and tests removed).
- **Existing local Week Plans on user devices** are no longer displayed or edited after updating; any planned `FoodEntry` items already committed to the Food Log remain intact as normal planned entries.
- **No API breaking changes or database migrations.**

## Requirements

- **R1 — Three direct top-level tabs in Plan:** `PlanScreen` renders a single top-level segmented control with **Shopping** (default), **Library**, and **Recipes** — no `Week` tab, no nested `Saved Meals | Recipes` sub-tabs, and no brand-new-user tab-hiding gate. Header actions follow the active tab (`Select` + `New Meal` on Library, `New Recipe` on Recipes, none on Shopping).
- **R2 — Shopping tab standalone:** `ShoppingListView` works without any `WeekPlan` or `onOpenWeekTab` dependency. Empty states prompt the user to add foods or meals directly (no "Go to Week" CTA or active-plan copy). Date range selection, aisle/meal views, food & meal search add, meal-aware removal, acquired-quantity tracking, live sharing, and manually planned `FoodEntry` aggregation all continue to work.
- **R3 — Library tab simplified:** Saved & Frequent Meals retains search, advanced filters, sort, multi-select bulk remove, New/Edit Meal, Share, and Meal Insights. The `+ Add` day picker adds meals directly to the chosen day's Food Log without Week Plan draft/live/slot-collision branching.
- **R4 — Recipes tab promoted:** Custom Recipes and Baker's Mode templates live directly under the top-level **Recipes** tab with all existing create/edit/duplicate/log/delete flows intact.
- **R5 — Complete removal of Week Plan code & state:** `WeekPlanView`, `FitToGoalSheet`, `MyPlansSheet`, `NewPlanSheet`, `PostCommitScreen`, `RemovePlanSheet`, `UnifiedMealSheet`, `weekPlanUiHelpers`, `weekPlanStore`, `weekPlanStoreCore`, `packages/contracts/src/weekPlan.ts`, `packages/contracts/src/weekPlanScaling.ts`, their tests, and `foodLogStore`/`foodLogEngine`/`TimelineScreen` week-plan slot sync hooks are removed. Legacy `diana.weekPlans.v1` local storage is still cleared on account deletion/reset.
- **R6 — Backwards compatibility preserved:** `FoodEntrySchema` retains optional `planWeekKey` and `planSlotId` fields (and mobile SQLite retains those columns), `FoodEntry.status === "planned"` continues to work across Timeline/Library/Recipes/Friends, `ShoppingItemMealContributionSchema` and `ShoppingMealGroupSchema` (and `apps/api`) continue to accept `"week-plan"`, and `@diana/contracts` continues exporting `getWeekDateKeys` and `getWeekStartDateKey`.

## Implementation plan

- [x] **Slice 1 — Remove mobile Week Plan UI and switch Plan tab to Shopping | Library | Recipes.**
  - *Files:* `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/plan/ShoppingListView.tsx`; delete `apps/mobile/src/features/plan/WeekPlanView.tsx`, `FitToGoalSheet.tsx`, `MyPlansSheet.tsx`, `NewPlanSheet.tsx`, `PostCommitScreen.tsx`, `RemovePlanSheet.tsx`, `UnifiedMealSheet.tsx`, `weekPlanUiHelpers.ts`, `weekPlanUiHelpers.test.ts`.
  - *Interfaces:* `PlanScreen` top-level `PlanTab = "shopping" | "library" | "recipes"` (default `"shopping"`); `ShoppingListViewProps` removes `activePlan` and `onOpenWeekTab`; Library `+ Add` day picker writes directly to `foodLogActions.planMealBundle`.
- [x] **Slice 2 — Remove `weekPlanStore` and Food Log / Timeline / Auth week-plan sync hooks.**
  - *Files:* delete `apps/mobile/src/store/weekPlanStore.ts`, `weekPlanStoreCore.ts`, `weekPlanStoreCore.test.ts`; update `apps/mobile/src/store/shoppingListStoreCore.ts`, `shoppingListStoreCore.test.ts`, `foodLogStore.ts`, `foodLogEngine.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/lib/auth/authStore.ts`, `deleteAccountCore.ts`, `deleteAccountCore.test.ts`.
  - *Interfaces:* remove `applyWeekPlan`, `undoWeekPlan`, `removeWeekPlan`, `recordPlanSlot*` sync hooks, and `weekPlanStore` imports; drop `plan` parameter from `shoppingListStoreCore` methods; clear legacy `diana.weekPlans.v1` AsyncStorage key directly in `authStore` account reset/delete; remove `planWeekKey`/`planSlotId` "from plan" label & slot grouping in `TimelineScreen`.
- [x] **Slice 3 — Remove `weekPlan` & `weekPlanScaling` from `@diana/contracts` and decouple `shoppingList.ts`.**
  - *Files:* `packages/contracts/src/nutrition.ts`, `packages/contracts/src/shoppingList.ts`, `packages/contracts/src/shoppingList.test.ts`, `packages/contracts/src/index.ts`, `apps/mobile/src/store/shoppingListStoreCore.ts`, `apps/mobile/src/features/plan/PlanScreen.tsx`; delete `packages/contracts/src/weekPlan.ts`, `weekPlan.test.ts`, `weekPlanScaling.ts`, `weekPlanScaling.test.ts`.
  - *Interfaces:* export `getWeekDateKeys` and `getWeekStartDateKey` from `packages/contracts/src/nutrition.ts`; move `isCountableMealItem` into `packages/contracts/src/shoppingList.ts`; remove `plan` from `BuildWeeklyShoppingListInput` and `CaptureShoppingStartSnapshotInput`; keep `FoodEntrySchema` optional `planWeekKey`/`planSlotId` and `"week-plan"` in shopping schemas for API/sync backwards compatibility.

## Shipped

- Replaced the Plan tab's `Week | Shopping | Library` + nested `Saved Meals | Recipes` layout with a single top-level segmented control (**Shopping** | **Library** | **Recipes**, defaulting to **Shopping**), tab-specific header actions, and no brand-new-user tab-hiding gate.
- Removed all weekly meal planner UI, helpers, stores, and contract modules (`WeekPlanView`, `FitToGoalSheet`, `MyPlansSheet`, `NewPlanSheet`, `PostCommitScreen`, `RemovePlanSheet`, `UnifiedMealSheet`, `weekPlanUiHelpers`, `weekPlanStore*`, `packages/contracts/src/weekPlan*`), unreachable recipe batch rounding UI/store methods, and Food Log / Timeline week-plan slot sync hooks.
- Simplified **Shopping** (`ShoppingListView`, `shoppingSheetHelpers`, `shoppingListStoreCore`, and `packages/contracts/src/shoppingList.ts`) to run standalone without `WeekPlan` or `"Go to Week"` CTAs, updated removal wording to `"Food Log"`, and preserved backwards-compatible handling of legacy in-progress shopping trips with plan-owned eaten entries.
- Simplified **Library** `+ Add` day picker to add meals directly to the chosen day's Food Log and promoted **Recipes** to a top-level Plan tab.
- Preserved API, sync, and local persistence backwards compatibility: optional `planWeekKey`/`planSlotId` on `FoodEntrySchema` and mobile SQLite, `FoodEntry.status === "planned"` flows, `"week-plan"` in shared shopping list schemas and `apps/api`, `getWeekDateKeys`/`getWeekStartDateKey` exported from `@diana/contracts`, and `diana.weekPlans.v1` cleanup on account deletion.
