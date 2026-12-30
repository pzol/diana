---
id: 0154-mobile-plus-hold-add-menu
title: Long-press Plus button menu for all addable items
status: release
build: 70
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
  - **Log weight** opens a compact global `LogWeightSheet` (`variant="bottom"`) with a kg input (latest scale weight as placeholder) and date defaulting to today, saving directly via `logManualWeightAndSync` so users can log weight from any tab without navigating into Settings.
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

- Holding (`onLongPress`) the center `+` tab button in `DianaTabBar` triggers light haptic feedback on iOS/Android (`expo-haptics`, no-op on web) and opens the global **Add** bottom sheet (`variant="bottom"`).
- Single-tapping `+` remains unchanged and immediately opens `AddFoodSheet` in `search` mode with zero added latency.
- The `+` button includes an accessibility hint announcing that holding opens the full add menu.
- The **Add** bottom sheet renders a compact **2-column tile grid** grouped into three sections (`Food Log`, `Body & Health`, `Prep`) so all items fit on screen without scrolling on standard phones:
  - **Food Log:** `Add food` (search & recents), `AI photo` (omitted on web), `Barcode`, `Quick add`, `Custom food`, `Scan label` (shown only when `isNutritionOcrSupported()` is true).
  - **Body & Health:** `Weight` (opens compact global `LogWeightSheet`), `Bowel` (shown only when `showBowelTracking` is true; opens `BowelLogSheet` for today at the current time).
  - **Prep:** `Shopping item` (navigates to `/plan` shopping tab and opens `ShoppingAddItemSheet` with full shared-list support), `Saved meal` (opens `EditMealSheet` in create mode), `Recipe` (opens `EditRecipeSheet` in create mode).
- `openAddFoodModal` supports optional `initialMode?: "search" | "quick" | "custom"` and `initialOpenLabelScanner?: boolean`, and `AddFoodSheet` honors them when opened.
- `LogWeightSheet` (`variant="bottom"`) validates manual weight input (`20–400 kg`, supporting both `.` and `,` decimal separators), shows the latest scale weight as placeholder, saves via `logManualWeightAndSync`, tracks `weight_log`, and closes cleanly on success.
- Selecting any tile closes the **Add** sheet before opening the target sheet/route so modals never stack simultaneously.
- All pure menu-section filtering and weight-input parsing helpers live in a React-Native-free module with Node unit tests.

## Implementation plan

- [x] **Slice 1 — Quick Add menu helpers, modal stores & `AddFoodSheet` initial-mode support**
  - **Files:** `apps/mobile/src/features/entry/quickAddMenuHelpers.ts`, `apps/mobile/src/features/entry/quickAddMenuHelpers.test.ts`, `apps/mobile/src/store/addFoodModalStore.ts`, `apps/mobile/src/store/quickAddMenuStore.ts`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - **Interfaces:** `buildQuickAddMenuSections({ isWeb, ocrSupported, showBowelTracking })`, `parseManualWeightKg(raw)`, `QuickAddActionId`, `QuickAddSection`; extend `openAddFoodModal` with `initialMode` and `initialOpenLabelScanner`; `openQuickAddMenu()`, `closeQuickAddMenu()`, `requestOpenShoppingAddItem()`, `consumeShoppingAddItemRequest()`, `useQuickAddMenu()`.
- [x] **Slice 2 — `LogWeightSheet`, `QuickAddMenuSheet` & `QuickAddMenuHost` components**
  - **Files:** `apps/mobile/src/features/entry/LogWeightSheet.tsx`, `apps/mobile/src/features/entry/QuickAddMenuSheet.tsx`, `apps/mobile/src/features/entry/QuickAddMenuHost.tsx`
  - **Interfaces:** `LogWeightSheet({ visible, latestScaleKg, onClose })`, `QuickAddMenuSheet({ visible, sections, onClose, onSelect })`, `QuickAddMenuHost()` hosting the menu and global sheets (`LogWeightSheet`, `BowelLogSheet`, `EditMealSheet`, `EditRecipeSheet`).
- [x] **Slice 3 — Tab bar long-press trigger, `AppStack` mount & Prep shopping-item handoff**
  - **Files:** `apps/mobile/src/ui/Tappable.tsx`, `apps/mobile/src/app/(tabs)/_layout.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/plan/ShoppingListView.tsx`
  - **Interfaces:** `Tappable` optional `hint?: string` (`accessibilityHint`); `DianaTabBar` `+` button `onLongPress`; `<QuickAddMenuHost />` in `AppStack`; `PlanScreen` / `ShoppingListView` consuming `shoppingAddItemRequestId` to switch to `shopping` tab and open `ShoppingAddItemSheet`.

## Shipped

- Added pure menu-section builder (`buildQuickAddMenuSections`) in `apps/mobile/src/features/entry/quickAddMenuHelpers.ts`, shared manual weight parser (`parseManualWeightKg`) in `apps/mobile/src/lib/weightSync.ts` (reused by both `LogWeightSheet` and `HealthConnectCard`), pure `addFoodModalStoreCore.ts` state transitions, and `quickAddMenuStore.ts` with 9 Node unit tests in `quickAddMenuHelpers.test.ts`.
- Extended `openAddFoodModal` and `AddFoodSheet` to support `initialMode` (`"search" | "quick" | "custom"`) and `initialOpenLabelScanner`, resetting cleanly on plain single-tap opens.
- Built `LogWeightSheet`, `QuickAddMenuSheet` (compact 2-column grouped grid in a `variant="bottom"` sheet), `QuickAddMenuHost`, and shared `useModalHandoff` (deferring modal-to-modal handoffs on iOS to avoid UIKit dismissal races while keeping single-tap `+` synchronous).
- Wired `onLongPress` + native light haptic feedback (`expo-haptics`) and accessibility hint onto the center `+` button in `DianaTabBar`, mounted `QuickAddMenuHost` in `AppStack`, and wired `PlanScreen` / `ShoppingListView` to switch to the Shopping tab (clearing any Library selection mode) and open `ShoppingAddItemSheet` while respecting the `isAccessRemoved` guard.
