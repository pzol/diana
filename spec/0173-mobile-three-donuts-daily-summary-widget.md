---
id: 0173-mobile-three-donuts-daily-summary-widget
title: Three-Donut Daily Summary Home Screen Widget (Calories, Steps & Activity, Macros)
status: release
build: 74
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, widgets, ios, android, calories, activity, macros, ux]
---

# Three-Donut Daily Summary Home Screen Widget (Calories, Steps & Activity, Macros)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0111-mobile-logging-streak-counter.md](./0111-mobile-logging-streak-counter.md)

## Brief

### Why

- **Today's steps and active burn are invisible from the home screen.** The existing **Diana Calories** widget shows calories and macro bars, while **Diana Weight Trend** and **Diana Logging Streak** cover weight and consistency — leaving no home-screen glance for daily movement alongside intake.
- **Users who want a complete daily dashboard on the home screen must open the app.** Seeing total calories, daily steps/active burn, and macro balance side by side in one medium widget removes the need to switch between the food log and the Dashboard Activity card.

### What

Add a new medium-size Home Screen widget on both **iOS** (WidgetKit, `.systemMedium`) and **Android** (AppWidget, 4×2) alongside the existing widgets (`Diana Calories`, `Diana Weight Trend`, and `Diana Logging Streak` remain unchanged). Styled after the first widget (`Diana Calories`) — same dark card (`#10161F`), monospaced tabular digits, and right-hand column of three quick-action tiles (AI Snap, highlighted emerald Barcode Scan, Search) — its main summary area is divided into **three equal donut columns**: **Steps & Activity**, **Total Calories**, and **Macros**.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│     ╭───╮           ╭───╮           ╭───╮                       ┌─────┐ │
│    ╱  ◉  ╲         ╱  ◉  ╲         ╱ P/F ╲                      │  ✦  │ │
│   │  6.4k │       │ 1 188 │       │  /C   │                     ├─────┤ │
│   │320 cal│       │/ 2000 │       │  64%  │                     │ ▐█▌ │ │
│    ╲     ╱         ╲     ╱         ╲     ╱                      ├─────┤ │
│     ╰───╯           ╰───╯           ╰───╯                       │  🔍 │ │
│   Activity        Calories        Macros                        └─────┘ │
│  6 420 steps      812 left      P120 F20 C137                           │
└─────────────────────────────────────────────────────────────────────────┘
```

1. **Three-part donut layout (left/main area):**
   - **Donut 1 — Steps & Activity** (taps open `diana://` Dashboard):
     - Dual-metric ring using today's Apple Health / Health Connect data from `activityStore`:
       - Outer progress arc in sky (`#38BDF8`) showing `todaySteps / stepGoal` (default `8,000` steps, matching `ACTIVITY_STEPS_CUTOFFS.moderate`, clamped to `[0, 1]`).
       - Inner progress arc in amber (`#F59E0B`) showing `todayActiveKcal / activeKcalGoal` (default `400 kcal`, clamped to `[0, 1]`) when active burn is available.
     - Center text: compact today's steps (e.g. `6.4k`, or exact `<1,000` count, or `—` when unsynced) over today's active burn (e.g. `320 cal`, or `steps` when active burn is unavailable).
     - Caption below: `Activity` and exact today's steps (`6 420 steps`, or `<active> kcal` when only burn is synced, or `—` when unsynced).
   - **Donut 2 — Total Calories** (taps open `diana://food-log`):
     - Emerald (`#10B981`) progress ring (`kcal / kcalTarget`, clamped to `[0, 1]`) on `#1E293B` track.
     - Center text: consumed `kcal` (bold) over `/ <kcalTarget>` (muted).
     - Caption below: `Calories` and `<remaining> left` / `<over> over` (or `No target`).
   - **Donut 3 — Macros** (taps open `diana://food-log`):
     - Three-color segmented/concentric donut in the app's macro palette: **Protein** (`#F43F5E`), **Fat** (`#F59E0B`), and **Carbs** (`#38BDF8`) showing each macro's progress toward its daily target (3 concentric rings: outer Protein, middle Carbs, inner Fat — matching the progress semantics of the 1st widget's macro bars).
     - Center text: overall macro completion percentage (mean of clamped P/F/C target percentages) or `P·F·C` cue.
     - Compact color-coded caption below: `P120 F20 C137` (grams).
2. **Quick-action column (right edge, matching the 1st widget):**
   - Keeps the exact 3 vertical rounded-square action tiles from `Diana Calories`: AI Snap (`diana://add-food?aiSnap=1`), highlighted emerald Barcode Scan (`diana://add-food?scan=1`), and Search (`diana://add-food`).
3. **New variation of the 1st widget (`Diana Calories & Steps`):**
   - Adds a dedicated variation alongside the existing `Diana Calories` widget (keeping `Diana Calories` unchanged for existing home screens).
   - Preserves the exact layout of `Diana Calories` (left donut, middle Protein/Fat/Carbs progress bars, right 3 quick-action tiles), adding an **inner sky-blue (`#38BDF8`) steps progress ring** (`todaySteps / stepsTarget`, default `8,000`) nested inside the emerald calorie ring, with a compact steps readout (e.g. `6.4k`) below `/ <kcalTarget>`.
4. **Widget snapshot & sync updates:**
   - Extend `WidgetSnapshot` (strictly additive, optional on native decoders so older snapshots keep working) with today's activity fields: `todaySteps: number | null`, `todayActiveKcal: number | null`, `stepsTarget: number` (default `8000`), and `activeKcalTarget: number` (default `400`).
   - Pass `activityStore` entries into `computeWidgetSnapshot` and refresh the widget snapshot whenever `activityStore` merges synced health data (in addition to food log changes).
   - **Midnight rollover:** when `payload.dateKey != today`, today's calories, macros, steps, and active burn all reset to `0` / empty rings while preserving targets.

### What it costs

No backend, API, or database changes. Adds two additive widget definitions (`Diana Daily Summary` and `Diana Calories & Steps`) to the iOS WidgetKit bundle (`DianaWidget.swift`) and Android AppWidget manifest (`DianaSummaryWidgetProvider.kt`, `DianaCaloriesStepsWidgetProvider.kt`, XML layouts/info), plus 4 small optional fields in the local JSON widget snapshot. Because native widget files change, a native iOS/Android rebuild is required to ship it.

## Requirements

- `computeWidgetSnapshot` accepts optional `activityEntries?: readonly DailyActivityEntry[]` and outputs additive fields `todaySteps: number | null`, `todayActiveKcal: number | null`, `stepsTarget: number` (default `8000`), and `activeKcalTarget: number` (default `400`), matching today's `dateKey` entry (or `null` when absent).
- Syncing health data into `activityStore` triggers a widget snapshot refresh so steps and active burn update on Home Screen widgets without waiting for a food log mutation.
- **iOS (`DianaWidget.swift`)** and **Android (`modules/diana-widget/android`)** both expose two new medium Home Screen widgets alongside the existing 3 widgets (`Diana Calories`, `Diana Weight Trend`, `Diana Logging Streak`):
  1. **Diana Daily Summary** (`DianaDailySummaryWidget` / `DianaSummaryWidgetProvider`): 3 equal donut columns (Total Calories, Steps & Activity dual-ring, Macros 3-ring concentric) + right-hand 3 quick-action tiles (AI Snap, highlighted emerald Barcode Scan, Search).
  2. **Diana Calories & Steps** (`DianaCaloriesStepsWidget` / `DianaCaloriesStepsWidgetProvider`): matches `Diana Calories` (left ring + 3 middle macro bars + 3 right quick-action tiles) with an inner sky-blue steps progress ring inside the emerald calorie ring and compact steps readout.
- Both new widgets handle missing/unsynced activity data (`—` / empty steps ring), over-target values (clamped ring arcs at `100%`), and midnight rollover (`dateKey != today` resets today's intake, steps, and active burn to zero/empty while keeping targets).
- Deep links match existing conventions: calories/macros tap opens `diana://food-log`, activity donut opens `diana://`, and the 3 action tiles open `diana://add-food?aiSnap=1`, `diana://add-food?scan=1`, and `diana://add-food`.

## Implementation plan

- [x] **Slice 1 — Widget snapshot & activity sync**
  - Files: `apps/mobile/src/lib/widgetSnapshot.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/lib/healthConnectSync.ts`, `apps/mobile/src/lib/widgetSnapshot.test.ts`, `apps/mobile/src/store/foodLogStore.test.ts`
  - Interfaces: extend `WidgetSnapshot` and `computeWidgetSnapshot` with `activityEntries`, `todaySteps`, `todayActiveKcal`, `stepsTarget`, `activeKcalTarget`; wire `getActivitySnapshot().entries` in `foodLogStore.ts` and trigger `syncFoodLogWidget()` after `activityStoreActions.mergeSyncedActivity`.
- [x] **Slice 2 — iOS WidgetKit widgets (`Diana Daily Summary` & `Diana Calories & Steps`)**
  - Files: `apps/mobile/modules/diana-widget/ios-widget/DianaWidget.swift`, `apps/mobile/plugins/withDianaWidget.js`
  - Interfaces: extend `WidgetSnapshotPayload` and `DianaWidgetEntry` with optional activity fields; add `DianaSummaryWidget` (`kind: "DianaDailySummaryWidget"`) and `DianaCaloriesStepsWidget` (`kind: "DianaCaloriesStepsWidget"`) to `DianaWidgetBundle`.
- [x] **Slice 3 — Android AppWidgets (`Diana Daily Summary` & `Diana Calories & Steps`)**
  - Files: `apps/mobile/modules/diana-widget/android/src/main/java/app/diana/calories/widget/DianaSummaryWidgetProvider.kt`, `apps/mobile/modules/diana-widget/android/src/main/java/app/diana/calories/widget/DianaCaloriesStepsWidgetProvider.kt`, `apps/mobile/modules/diana-widget/android/src/main/java/app/diana/calories/widget/DianaWidgetModule.kt`, `apps/mobile/modules/diana-widget/android/src/main/AndroidManifest.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/values/strings.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/layout/diana_summary_widget.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/layout/diana_calories_steps_widget.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/xml/diana_summary_widget_info.xml`, `apps/mobile/modules/diana-widget/android/src/main/res/xml/diana_calories_steps_widget_info.xml`
  - Interfaces: shared ring-drawing helpers + both `AppWidgetProvider`s registered in `AndroidManifest.xml` and refreshed in `DianaWidgetModule.kt`.

## Shipped

- Extended `WidgetSnapshot` (`apps/mobile/src/lib/widgetSnapshot.ts`) with strictly additive today's activity fields (`todaySteps`, `todayActiveKcal`, `stepsTarget` = `8000`, `activeKcalTarget` = `400`), hydrated `activityStore` before initial widget delivery on cold start (`apps/mobile/src/store/foodLogStore.ts`), and subscribed widget refreshes to `activityStore` mutations/clears without resetting the Live Activity dedupe cache.
- Added two new medium Home Screen widgets on both iOS (`apps/mobile/modules/diana-widget/ios-widget/DianaWidget.swift`) and Android (`apps/mobile/modules/diana-widget/android/`):
  - **Diana Daily Summary**: three equal donut columns (**Activity** dual-ring with exact steps caption, **Calories** ring, and **Macros** triple concentric ring with `P/F/C` grams) paired with the three right-hand quick-action tiles.
  - **Diana Calories & Steps**: variation of **Diana Calories** adding an inner sky-blue steps ring and compact steps readout inside the calorie donut.
- Verified with unit & property tests (`widgetSnapshot.test.ts`, `foodLogStore.test.ts`), `@diana/mobile` lint/typecheck/format, iOS 16.4 simulator `swiftc -typecheck`, and Android `xmllint` validation.
