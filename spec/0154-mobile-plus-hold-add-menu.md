---
id: 0154-mobile-plus-hold-add-menu
title: Long-press Plus button menu for all addable items
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, navigation, ux, food-log, weight, bowel, plan, recipes, shopping-list]
---

# Long-press Plus button menu for all addable items

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0134-mobile-bowel-tracking.md](./0134-mobile-bowel-tracking.md), [0149-mobile-drop-week-plan-keep-shopping-library-recipes.md](./0149-mobile-drop-week-plan-keep-shopping-library-recipes.md), [0150-mobile-timeline-single-top-bar.md](./0150-mobile-timeline-single-top-bar.md)

## Brief

### Why

- **Tapping `+` only opens food search, while every other "add" flow is scattered across different tabs.** Logging a barcode, AI food photo, quick calories, custom food, manual weight, bowel movement, shopping item, saved meal, or recipe currently requires navigating into different tabs or subscreens first.
- **Common capture flows take 2–4 taps from the wrong tab.** Logging a manual weight requires `More → Weight & Health Connect`, creating a shopping item, saved meal, or recipe requires switching to `Prep`, and scanning a barcode or taking an AI food photo requires opening `Add Food` first and tapping a secondary icon.
- **The center `+` tab button is always reachable from every tab**, making a long-press gesture the natural universal launcher without disrupting the fast single-tap `Add food` muscle memory.

### What

Add a long-press gesture to the center `+` button in the bottom tab bar (`DianaTabBar`) that triggers subtle haptic feedback on native devices and opens a grouped **Add…** bottom sheet (`variant="bottom"`) containing every addable item in Diana. Single-tap on `+` remains unchanged (opens `AddFoodSheet` in `search` mode).

```text
┌──────────────────────────────────────────────────────────┐
│  Add                                                [✕]  │
│  ──────────────────────────────────────────────────────  │
│  FOOD LOG                                                │
│  🔍  Add food                Search & recents            │
│  📷  AI food photo           Snap or pick meal photos    │  (native)
│  ⫼   Scan barcode            Scan product packaging      │
│  ⚡  Quick add               Calories & macros           │
│  ✏️  Custom food             Create a custom food item   │
│  ✨  Scan nutrition label    On-device label OCR         │  (when OCR supported)
│                                                          │
│  BODY & HEALTH                                           │
│  ⚖️  Log weight              Record scale weight (kg)    │
│  ➕  Log bowel movement      Add a Bristol scale entry   │  (when bowel tracking is on)
│                                                          │
│  PREP                                                    │
│  🛒  Shopping item           Add to your shopping list   │
│  🔖  Saved meal              Create a Library meal       │
│  📖  Recipe                  Create a custom recipe      │
└──────────────────────────────────────────────────────────┘
```

- **Trigger & feedback (`DianaTabBar`):**
  - Pressing `+` normally continues to call `openAddFoodModal()` with zero added latency.
  - Holding `+` (`onLongPress`) fires light haptic feedback via `expo-haptics` (on iOS/Android) and opens the global **Add** menu sheet.
  - Accessibility hint on `+` announces that holding opens the full add menu.
- **Food Log actions (via `AddFoodSheet`):**
  - Extend `openAddFoodModal` options with `initialMode?: "search" | "quick" | "custom"` and `initialOpenLabelScanner?: boolean` alongside the existing `initialOpenScanner` and `initialOpenAiPhoto`.
  - **Add food** opens `AddFoodSheet` in `search` mode.
  - **AI food photo** opens `AddFoodSheet` with `initialOpenAiPhoto: true` (omitted on web where AI camera capture is unavailable).
  - **Scan barcode** opens `AddFoodSheet` with `initialOpenScanner: true`.
  - **Quick add** opens `AddFoodSheet` directly in `quick` mode.
  - **Custom food** opens `AddFoodSheet` directly in `custom` mode.
  - **Scan nutrition label** opens `AddFoodSheet` in `custom` mode with `initialOpenLabelScanner: true` (shown only when `isNutritionOcrSupported()` is true).
- **Body & Health actions:**
  - **Log weight** opens a compact global `LogWeightSheet` (`variant="bottom"`) with a kg input (latest scale weight as placeholder) and date defaulting to today, saving directly via `foodLogActions.upsertWeightEntry` so users can log weight from any tab without navigating into Settings.
  - **Log bowel movement** is shown only when `showBowelTracking` is enabled and opens `BowelLogSheet` directly (defaulting to current date and time) from any tab.
- **Prep actions:**
  - **Shopping item** opens `ShoppingAddItemSheet` directly from any tab and saves into the shopping list store.
  - **Saved meal** opens `EditMealSheet` in create mode and saves to the Plan Library.
  - **Recipe** opens `EditRecipeSheet` in create mode and saves to Recipes.
- **Clean handoff from any tab:**
  - Tapping any menu item closes the **Add** sheet before presenting the target sheet so modals never stack awkwardly.
  - The menu and global add sheets are mounted once in `AppStack` alongside `<AddFoodSheet />`, working identically regardless of which tab is active.

### What it costs

No material cost. Mobile UI only (`apps/mobile`); reuses existing `Sheet`, `AddFoodSheet`, `BowelLogSheet`, `ShoppingAddItemSheet`, `EditMealSheet`, `EditRecipeSheet`, and `expo-haptics`, plus one small `LogWeightSheet` reusing existing weight upsert logic. Zero API, schema, sync, or dependency changes.

## Requirements

_Pending Stage 2 (`build`)._

## Implementation plan

_Pending Stage 2 (`build`)._

## Shipped

_Pending Stage 4 (`built`)._
