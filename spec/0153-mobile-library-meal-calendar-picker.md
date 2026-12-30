---
id: 0153-mobile-library-meal-calendar-picker
title: Calendar day picker when adding a meal from Plan Library or Recipes
status: spec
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
