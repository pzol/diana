---
id: 0161-mobile-daily-nutri-score-board
title: Daily & Per-Meal Nutri-Score Board on Dashboard and Weekly Focus
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, contracts, dashboard, weekly-review, nutri-score, ux]
---

# Daily & Per-Meal Nutri-Score Board on Dashboard and Weekly Focus

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0148-mobile-meal-insights-sheet-tabbed-redesign.md](./0148-mobile-meal-insights-sheet-tabbed-redesign.md), [0155-mobile-weekly-focus-nutri-score.md](./0155-mobile-weekly-focus-nutri-score.md)

## Brief

### Why

- **Daily Nutri-Score progress is hidden behind a flat counter.** On Dashboard, an active *"Hit Nutri-Score B+ on 6+ days"* Weekly Focus only displays `0 / 6 days` and a plain progress bar — users cannot see which days hit `A`/`B`, which days dipped to `C`/`D`/`E`, or how close today is.
- **Per-meal Nutri-Scores are trapped inside individual Food Log days.** Checking how meal quality looks across a week or month requires stepping day by day through Food Log instead of seeing an inviting, glanceable board on Dashboard.

### What

Add two connected, playful Nutri-Score visualizations on `DashboardScreen` so users can see daily and per-meal Nutri-Scores at a glance, tap any day or meal for its breakdown, and track B+ streaks over time.

#### 1. Interactive 7-day Nutri-Score Stamp Strip inside `WeeklyFocusCard`

When the active weekly focus has `kind === "nutri-grade-days"`, upgrade `WeeklyFocusCard` with a tactile **Mon–Sun daily grade stamp strip** alongside the `X / N days` badge and detail footer:

```text
┌──────────────────────────────────────────────────────────┐
│ THIS WEEK'S FOCUS · 28 DEC – 3 JAN            3 / 6 days │
│ Hit Nutri-Score B+ on 6+ days                            │
│                                                          │
│   M      T      W      T      F      S      S            │
│  [A★]   [B★]   [C ]   [B★]   [· ]   [  ]   [  ]          │
│                                                          │
│ 3 of 6 days · 3 days left               [Weekly Review]  │
└──────────────────────────────────────────────────────────┘
```

- Each Mon–Sun slot renders the day's aggregate Nutri-Score (`A`–`E`) using `fixedColors.nutriScore`:
  - **Target hit (`grade >= minGrade`, default `B`):** vivid grade stamp with a subtle highlight ring / star accent.
  - **Below target (`C`/`D`/`E`):** grade-colored stamp without the hit ring so dips stand out immediately.
  - **Today with 0 eaten kcal:** dashed primary-tinted slot (`·`).
  - **Past unlogged, partial, or fasting day:** muted neutral dash (`–`).
  - **Future day:** faint dotted empty slot.
- Tapping any logged day opens `MealInsightsSheet` (`mode: "daily"`) for that day directly from Dashboard.

#### 2. Playful "Daily Nutri-Score" Dashboard Card (`nutri_score_trend`)

Add a dedicated, reorderable `nutri_score_trend` card to `DASHBOARD_CARD_IDS` (placed after `weekly_macros` by default, hidden automatically when `nutriScoreSystem === "off"`).

```text
┌──────────────────────────────────────────────────────────┐
│ NUTRI-SCORE · B+ STREAK 4D 🔥              [7D][30D][90D]│
│ 5 of 7 green days this week                              │
│                                                          │
│  A │ [A]                    [A]                          │
│  B │      [B]        [B]         [B]                     │
│  C │           [C]                                       │
│  D │                                                     │
│  E │                                   ·                 │
│      Fri  Sat  Sun  Mon  Tue  Wed  Thu                   │
│      ●●●  ●●   ●●●  ●●●  ●●●  ●●●   ·   ← per-meal dots  │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ Wed 30 Dec · Daily [B]                 Breakdown ▸   │ │
│ │ [08:00 A]  [13:00 B]  [19:00 C]                      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [ B+ STREAK: 4d ]   [ BEST: 9d ]   [ AVG GRADE: B ]      │
│                                        Full Heatmap ▸    │
└──────────────────────────────────────────────────────────┘
```

- **7D view — Stepped Grade Podium + Per-Meal Dots:**
  - 7 interactive columns for the rolling 7 days ending `todayKey`. Each logged day places its chunky `A`–`E` grade badge on a **5-tier stepped height track** (`A` highest, `E` lowest) with a soft vertical stem so daily quality forms an unmistakable visual rhythm.
  - Directly under each weekday label, **per-meal colored dots** (one dot per eaten meal hour group in chronological order, up to 5 dots + `+N` overflow) show every meal's Nutri-Score for that day.
  - Tapping a day updates the **Day Spotlight** bar below the chart with that day's overall grade, tappable per-meal pills (`08:00 A`, `13:00 B`, `19:00 C`), and a `Breakdown ▸` action. Tapping a meal pill opens `MealInsightsSheet` in meal mode; tapping `Breakdown ▸` opens `MealInsightsSheet` in daily mode.
- **30D / 90D view — Nutri-Score Color Quilt + Grade Mix Bar:**
  - Reuses `buildHeatmapGrid` (`heatmapGrid.ts`) to display a compact GitHub-style **A–E color quilt** where tapping any tile updates the Day Spotlight bar for that date.
  - Renders a segmented **Grade Mix bar** below the quilt showing the proportional share of `A / B / C / D / E` complete logged days in the selected window.
- **Streak & Summary Tiles + Full History Sheet:**
  - Shows **B+ Streak** (current consecutive complete logged days at grade `A` or `B`), **Best B+ Streak**, and **Avg Grade** (`A`–`E`).
  - Tapping `Full Heatmap ▸` opens `NutriScoreHeatmapSheet` (`3M / 6M / 1Y / All`), mirroring `AlcoholHeatmapSheet` and `BowelHeatmapSheet`.

#### Arithmetic & edge-case rules

- **Daily grade:** computed for complete logged days (`flag !== "partial" && flag !== "fasting"`, eaten `kcal > 0`) via `computeMealNutriScore(aggregateMealNutriScoreInput(dayEatenEntries), nutriScoreSystem)` — identical to `TimelineScreen` and [0155](./0155-mobile-weekly-focus-nutri-score.md).
- **Per-meal grade:** group a day's eaten entries by `entry.hour` (ascending `0..23`), then compute `computeMealNutriScore(aggregateMealNutriScoreInput(hourEntries), nutriScoreSystem)` per meal group.
- **Average grade:** map grades to numeric ranks (`A=5, B=4, C=3, D=2, E=1`), compute `mean = sum(rank) / completeDays`, and map back via nearest integer (`>= 4.5 → A`, `>= 3.5 → B`, `>= 2.5 → C`, `>= 1.5 → D`, else `E`).
- **B+ streak:** walks backward from `todayKey`. If `todayKey` has no eaten entries yet, starts from `todayKey - 1` so an unlogged morning does not falsely reset an active streak. Fasting days (`flag === "fasting"`) are transparent (neither increment nor break); partial, unlogged, or `C`/`D`/`E` days break the streak.
- **Worked example:** 7 complete days `[A, A, B, B, C, B, A]` → ranks `[5, 5, 4, 4, 3, 4, 5]` → `mean = 30 / 7 = 4.29` → **Avg Grade `B`**, **6 of 7 green days**, **Current B+ Streak `2d`** (last two days `B, A`), **Best B+ Streak `4d`** (`A, A, B, B`).

### What it costs

No material cost. Pure client-side contracts and mobile UI (`packages/contracts`, `apps/mobile`). Reuses existing `computeMealNutriScore`, `aggregateMealNutriScoreInput`, `heatmapGrid.ts`, `MealInsightsSheet`, and `normalizeDashboardLayout` (which strips unknown card IDs on older clients for backwards-compatible `preferences` sync). Zero API, database, or dependency changes.

## Requirements

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
