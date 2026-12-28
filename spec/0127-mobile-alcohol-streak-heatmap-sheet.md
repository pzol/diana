---
id: 0127-mobile-alcohol-streak-heatmap-sheet
title: GitHub-style alcohol calendar heatmap popup from the alcohol-free streak tile
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, dashboard, alcohol, streak, calendar, heatmap, ux]
---

# GitHub-style alcohol calendar heatmap popup from the alcohol-free streak tile

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **The `Longest alcohol-free streak` tile is static and hides the underlying pattern.** Users see a single day count on the Dashboard Alcohol card but cannot inspect when their streaks happened, how often drinking days cluster on weekends, or how drinking intensity changed over months.
- **Bar charts (`7d` / `30d` / `90d`) do not show multi-month or year-long patterns at a glance.** A compact calendar heatmap makes alcohol-free stretches, occasional drinking days, and heavy nights immediately readable across 3–12 months.

### What

#### 1. Tappable streak tile on `AlcoholTrendCard` (`apps/mobile`)

- Convert the `Longest alcohol-free streak` stat box on `AlcoholTrendCard` into a `Tappable` card with a subtle chevron affordance (`chevronRight`) so users know it opens a detail popup.
- Tapping the tile opens `AlcoholHeatmapSheet` (built on the shared `Sheet` bottom-sheet component, matching `ScaleWeightDetailSheet`).

#### 2. GitHub-style alcohol contribution calendar (`AlcoholHeatmapSheet`)

- **Range selector:** Segmented control at the top of the sheet for `3M` (13 weeks), `6M` (26 weeks), `1Y` (52 weeks, default), and `ALL` (full history from the earliest logged entry or fasting day through `endDateKey`, showing year markers like `Jan '25`, `Jan '26`), ending at `endDateKey`.
- **Summary strip (2×2 or compact stats grid):**
  - **Current streak** & **Longest streak** (all-time from `computeAlcoholFreeStreak`),
  - **Alcohol days** & **Total drinks** in the selected range,
  - **Avg / month** (`g` and standard drinks per month across the selected range's elapsed span, `totalGrams / (spanDays / 30.4375)`),
  - **Avg / year** (`g` and standard drinks per year across the selected range's elapsed span, `totalGrams / (spanDays / 365.25)`).
- **GitHub-style week-column grid:**
  - **7 rows** (Monday top → Sunday bottom) with compact weekday labels (`M`, `W`, `F`) on the left, **columns = weeks** chronologically left → right, and **month labels** (`Jan`, `Feb`, …) aligned above the first week of each month.
  - Horizontally scrollable when wider than the viewport, auto-scrolled to the most recent week on the right.
  - **Cell visual states** (using existing theme tokens):
    - **Future / out-of-range padding:** transparent (non-interactive).
    - **Unlogged day** (no food entries and not marked `fasting`): faint `surfaceMuted` square with hairline border.
    - **Alcohol-free day** (logged food entries or `fasting`, `alcohol === 0`): subtle `successSoft` square (clearly distinct from unlogged days).
    - **Alcohol day (`alcohol > 0`):** 4 intensity tiers in the `alcohol` palette based on standard drinks (`drinks = alcoholGramsToStandardDrinks(grams, standardDrinkGrams)`):
      - Level 1: `> 0` to `1.5` drinks (lightest `alcohol` tint)
      - Level 2: `> 1.5` to `3.0` drinks
      - Level 3: `> 3.0` to `5.0` drinks
      - Level 4: `> 5.0` drinks (full `alcohol` saturation)
  - **Legend row** below the grid: `No log` · `Alcohol-free` · `Less [1][2][3][4] More`.

```text
Alcohol Calendar                      3M · 6M · 1Y · ALL
┌────────────────────────┬─────────────────────────────┐
│ Current · 17 days      │ Longest · 32 days           │
├────────────────────────┼─────────────────────────────┤
│ Avg / month            │ Avg / year                  │
│ 215 g · 21.5 drinks    │ 2 580 g · 258 drinks        │
└────────────────────────┴─────────────────────────────┘
      Jul     Aug     Sep     Oct     Nov     Dec
  M   ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ▓ ░ ░ ░ ░ ░ ░ ░
  W   ░ ░ ░ ░ ▒ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░ ░
  F   ░ ░ ▓ ░ ░ ░ ▒ ░ ░ ░ ▓ ░ ░ ░ ▒ ░ ░ ░ ▓ ░ ░ ░ ░ ░
      No log □  Alcohol-free ░  Less ▒ ▓ █ More

Selected: Mon, 2 Nov · 117.5 g · 11.8 drinks · 823 kcal   [Open Day]
```

#### 3. Tap-to-inspect day & jump to Food Log

- Tapping any day cell highlights it and shows a detail bar: formatted date, grams of pure alcohol, standard drinks (respecting `standardDrinkGrams`), ethanol kcal (or `Alcohol-free` / `No entries`).
- When `onSelectDate` is provided, an **Open Day** action closes the sheet and navigates directly to that date in the Food Log.

#### 4. Pure heatmap builder & unit tests (`apps/mobile`)

- Implement pure grid & summary builder `buildAlcoholHeatmap(entries, dayFlags, endDateKey, range, standardDrinkGrams)` in `apps/mobile/src/features/dashboard/alcoholHeatmap.ts` with unit tests in `alcoholHeatmap.test.ts` covering week alignment (Mon–Sun), `3M`/`6M`/`1Y`/`ALL` ranges, month/year headers, intensity tier cutoffs, fasting/clean vs unlogged classification, range totals, and monthly/yearly averages.
- Respect `showAlcohol`: because `AlcoholTrendCard` is already hidden when `showAlcohol` is off, the sheet is never reachable when alcohol display is disabled.

### What it costs

No material cost. Pure client-side React Native UI + lightweight pure grid helper over already-loaded `FoodEntry[]` and `dayFlags`; zero API, sync, schema, or bundle-asset changes.

## Requirements

<!-- Filled in during Stage 2 (build) before writing code. -->

## Implementation plan

<!-- Filled in during Stage 2 (build) before writing code. -->

## Shipped

<!-- Filled in during Stage 4 (built / WRAPUP). -->
