---
id: 0153-mobile-library-meal-calendar-picker
title: Calendar day picker when adding a meal from Plan Library or Recipes
status: release
build: 69
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, plan, library, recipes, calendar, ux]
---

# Calendar day picker when adding a meal from Plan Library or Recipes

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0149-mobile-drop-week-plan-keep-shopping-library-recipes.md](./0149-mobile-drop-week-plan-keep-shopping-library-recipes.md)

## Brief

### Why

- **A long vertical list of 14 identical rows is hard to scan.** Tapping `+ Add` on a meal in **Plan → Library** (or a recipe in **Plan → Recipes**) currently opens a full-screen sheet listing `Today`, `Tomorrow`, `Fri 1 Jan`, …, `Tue 12 Jan` with repeated `Adds to <Day>'s Food Log` subtitles, forcing users to read down a monochrome list instead of seeing week structure at a glance.
- **Weekday context and month boundaries are obscured.** Without a Monday–Sunday calendar grid, it takes extra mental effort to spot weekends, next week, or the start of a new month, and users cannot pick a day beyond the hardcoded 14-day list (or log to an earlier day).
- **No visibility into what is already logged or planned on each day.** Unlike Diana's main Calendar screen, the list gives no hint of which days already have entries in the Food Log.

### What

Replace the full-screen 14-day list sheet in `PlanScreen` with a compact, reusable **calendar day picker bottom sheet** (`MealDayCalendarSheet`) that uses Diana's existing `getMonthGrid` helper and design tokens:

```text
┌───────────────────────────────────────────────┐
│  Add "Breakfast"                           ✕  │
│  420 kcal · adds at 08:00                     │
├───────────────────────────────────────────────┤
│  [ Today ]   [ Tomorrow ]                     │
│                                               │
│     ‹           December 2026           ›     │
│   Mon   Tue   Wed   Thu   Fri   Sat   Sun     │
│    30     1     2     3     4     5     6     │
│     7     8     9    10    11    12    13     │
│    14    15    16    17    18    19    20     │
│    21    22    23    24    25    26    27     │
│    28    29   [30]   31     1     2     3     │
│                 •                             │
│                                               │
│  [        Add to Today · Wed 30 Dec        ]  │
└───────────────────────────────────────────────┘
```

- **Bottom sheet presentation (`variant="bottom"`):** Opens cleanly over **Plan → Library** and **Plan → Recipes** without taking over the whole screen.
- **Quick-select shortcuts:** `Today` and `Tomorrow` pills at the top jump the calendar view to that month and select that day in one tap.
- **Interactive Monday–Sunday month grid:**
  - Powered by `@diana/contracts`'s `getMonthGrid(viewYear, viewMonth)` with previous/next month arrows (`‹` / `›`), allowing selection of any date (past, today, or any future month — removing the arbitrary 14-day cap).
  - Out-of-month leading/trailing cells are dimmed (`opacity`) and tapping one jumps to that month and selects the day.
  - **Today** is clearly marked (e.g. accent dot/ring) and the **selected day** uses the primary highlight treatment (`c.primary` / `c.primarySoft`).
  - Subtle dot indicator under days that already have logged or planned Food Log entries so users can see busy vs empty days at a glance.
  - Default selection when opened: `todayKey` (or `selectedDate` if the user wants today by default — defaulting to `todayKey` keeps `Add to Today` one tap away).
- **Clear confirmation CTA:** Full-width primary button **`Add to <Day label>`** (e.g. `Add to Today · Wed 30 Dec`, `Add to Tomorrow · Thu 31 Dec`, or `Add to Fri 1 Jan`) that calls `planMealBundle`, closes the sheet, and shows the existing notice banner (`Added <title> to <day>'s Food Log.` with **Open** link). Prevents accidental mis-taps on adjacent calendar cells.
- **Shared across both Library and Recipes `+ Add` flows:** Both `PlanScreen` entry points (`libraryAddTarget`) automatically use the new calendar picker, and the obsolete `upcomingFourteenDays` list and `dayPickerRow` styles are removed.

### What it costs

No material cost. Mobile UI only (`apps/mobile`); reuses existing `getMonthGrid`, `@/ui` primitives, and `planMealBundle`. Zero API, schema, or dependency changes.

## Requirements

- Tapping `+ Add` on a meal in **Plan → Library** or a recipe in **Plan → Recipes** opens a `variant="bottom"` `MealDayCalendarSheet` titled `Add "<meal title>"` with a subtitle summarizing the meal's kcal and typical hour (e.g. `420 kcal · adds to Food Log at 08:00`).
- The sheet opens with `todayKey` selected and the calendar displaying `todayKey`'s month, resetting cleanly each time a new target is opened.
- `Today` and `Tomorrow` quick-pick pills at the top jump the calendar to the corresponding month and select that day, highlighting the active pill when `selectedDate` matches.
- The calendar renders a Monday–Sunday month grid using `@diana/contracts`'s `getMonthGrid(viewYear, viewMonth)` with previous/next month arrows (`‹` / `›`), supporting any past, present, or future date without a 14-day cap.
- Out-of-month leading/trailing day cells are visually dimmed; tapping one selects that date and switches the visible month to match.
- Today's cell is visually distinguished even when another day is selected, and the currently selected cell uses the primary highlight styling (`c.primary` / `c.primarySoft`).
- Days with existing Food Log entries display a subtle status dot (`c.success` for logged/eaten entries, `c.carbs` for planned-only entries) computed via `dayCaloriesAndPlannedMaps`, paired with a compact legend and a selected-day calorie hint (e.g. `1 480 kcal logged`, `640 kcal planned`, `1 480 logged · 420 planned`, or `No entries yet`).
- A full-width primary CTA button (`Add to Today · Wed 30 Dec`, `Add to Tomorrow · Thu 31 Dec`, or `Add to <Day>`) confirms the selection, calls `foodLogActions.planMealBundle`, closes the sheet, tracks `food_entry_add`, and shows the existing notice banner with an **Open** action.
- Obsolete 14-day list code (`upcomingFourteenDays`, `dayPickerContent`, `dayPickerRow`, and unused imports/helpers) is removed from `PlanScreen.tsx`.

## Implementation plan

- [x] **Slice 1 — Calendar picker pure helpers & unit tests**
  - **Files:** `apps/mobile/src/features/plan/mealDayCalendarHelpers.ts`, `apps/mobile/src/features/plan/mealDayCalendarHelpers.test.ts`
  - **Interfaces:** Pure Node-testable helpers (`formatMealCalendarDayLabel`, `formatMealCalendarCtaLabel`, `formatMealCalendarDayHint`, `getCalendarDayStatus`, `shiftCalendarMonth`) with zero React Native imports, covering Today/Tomorrow/other dates, month rollover, and logged/planned/combined/empty calorie status.
- [x] **Slice 2 — `MealDayCalendarSheet` component & `PlanScreen` integration**
  - **Files:** `apps/mobile/src/features/plan/MealDayCalendarSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - **Interfaces:** `MealDayCalendarSheet` (`visible`, `mealTitle`, `mealKcal`, `typicalHour`, `todayKey`, `entries`, `onClose`, `onConfirm(dateKey)`) using `@/ui` primitives, `themedStyles`, `getMonthGrid`, and `dayCaloriesAndPlannedMaps`; wire `PlanScreen`'s `libraryAddTarget` sheet to `MealDayCalendarSheet` and remove the obsolete 14-day list code.

## Shipped

- Added pure calendar day-picker formatting, month-shifting, and logged/planned entry status helpers in `apps/mobile/src/features/plan/mealDayCalendarHelpers.ts` with Node unit tests in `apps/mobile/src/features/plan/mealDayCalendarHelpers.test.ts` (covering Today/Tomorrow/cross-year labels, month/year rollover, and positive/0-kcal/empty entry states).
- Built `MealDayCalendarSheet` (`apps/mobile/src/features/plan/MealDayCalendarSheet.tsx`) as a compact `variant="bottom"` sheet with `Today`/`Tomorrow` quick-select pills, a fixed 6-row Monday–Sunday month grid (`getMonthGrid`) with prev/next month navigation, dimmed out-of-month jump-on-tap cells, logged/planned status dots (`dayCaloriesAndPlannedMaps`) with legend and wrapped selected-day calorie hint, and a full-width `Add to <Day>` confirmation CTA.
- Replaced the full-screen 14-day list sheet in `apps/mobile/src/features/plan/PlanScreen.tsx` with `MealDayCalendarSheet` for both **Plan → Library** and **Plan → Recipes** `+ Add` actions, and removed the obsolete `upcomingFourteenDays`, `formatUpcomingDayLabel`, and `dayPicker*` styles/imports.
