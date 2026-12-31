---
id: 0161-mobile-daily-nutri-score-board
title: Interactive Daily & Per-Meal Nutri-Score Strip in Weekly Focus
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, contracts, dashboard, weekly-review, nutri-score, ux]
---

# Interactive Daily & Per-Meal Nutri-Score Strip in Weekly Focus

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0148-mobile-meal-insights-sheet-tabbed-redesign.md](./0148-mobile-meal-insights-sheet-tabbed-redesign.md), [0155-mobile-weekly-focus-nutri-score.md](./0155-mobile-weekly-focus-nutri-score.md)

## Brief

### Why

- **Daily Nutri-Score progress is hidden behind a flat counter.** On Dashboard, an active *"Hit Nutri-Score B+ on 6+ days"* Weekly Focus only displays `0 / 6 days` and a plain progress bar — users cannot see which days hit `A`/`B`, which days dipped to `C`/`D`/`E`, or which meals drove each day's grade.
- **Inspecting meal-level Nutri-Scores requires leaving Dashboard.** Checking how each meal contributed to a day's grade forces users to jump day by day through Food Log instead of tapping straight from the Weekly Focus card.

### What

Upgrade `WeeklyFocusCard` on `DashboardScreen` when the active focus is `nutri-grade-days` so the flat progress bar is replaced by a playful, interactive **Mon–Sun Nutri-Score Stamp Strip** with per-meal dots and an expandable inline **Day Spotlight** — keeping everything in one place with no extra Dashboard card.

```text
┌──────────────────────────────────────────────────────────┐
│ THIS WEEK'S FOCUS · 28 DEC – 3 JAN            2 / 6 days │
│ Hit Nutri-Score B+ on 6+ days                            │
│                                                          │
│   M      T      W      T      F      S      S            │
│  [A★]   [C ]   [B★]   [· ]   [  ]   [  ]   [  ]          │
│   ●●●    ●●●    ●●●     ·                 ← meal dots    │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ Wed 30 Dec · Daily [B]                 Breakdown ▸   │ │
│ │ [08:00 A]  [13:00 B]  [19:00 C]                      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ 2 of 6 days · 3 days left               [Weekly Review]  │
└──────────────────────────────────────────────────────────┘
```

- **Mon–Sun Nutri-Score Stamp Strip:**
  - Each day in `[weekStartDate .. weekEndDate]` renders a tactile grade stamp using `fixedColors.nutriScore` (`A`–`E`):
    - **Target hit (`grade >= minGrade`, default `B`):** vivid grade stamp with a primary highlight ring and tiny `★` badge.
    - **Below target (`C`/`D`/`E`):** grade-colored stamp without the hit ring so dips stand out immediately.
    - **Today with 0 eaten kcal:** dashed primary-tinted slot (`·`).
    - **Past unlogged, partial, or fasting day:** muted neutral dash (`–`).
    - **Future day:** faint dotted empty slot.
  - Directly beneath each logged day's stamp, tiny **per-meal grade dots** (one colored dot per eaten meal hour group in chronological order, up to 5 dots + `+N` overflow) show the meal-by-meal Nutri-Score story at a glance.
- **Inline Day Spotlight (tappable):**
  - Tapping any logged day toggles a compact **Day Spotlight** strip inside `WeeklyFocusCard` showing the date, overall daily grade badge, tappable per-meal chips (`08:00 A`, `13:00 B`, `19:00 C`), and a `Breakdown ▸` link.
  - Tapping `Breakdown ▸` opens `MealInsightsSheet` (`mode: "daily"`) for that date; tapping a meal chip opens `MealInsightsSheet` (`mode: "meal"`) for that hour's meal; tapping the selected day again collapses the spotlight.
- **Deterministic calculation rules:**
  - Daily grade uses the exact same rule as `TimelineScreen` and [0155](./0155-mobile-weekly-focus-nutri-score.md): complete logged days only (`flag !== "partial" && flag !== "fasting"`, eaten `kcal > 0`), computed via `computeMealNutriScore(aggregateMealNutriScoreInput(dayEatenEntries), effectiveGradingNutriSystem)` (falling back to `DEFAULT_NUTRI_SCORE_SYSTEM` if `nutriScoreSystem === "off"` on an already-locked focus).
  - Per-meal grades group that day's eaten entries by `entry.hour` (ascending `0..23`) and compute `computeMealNutriScore(aggregateMealNutriScoreInput(hourEntries), effectiveGradingNutriSystem)` for each meal group.
  - **Worked example:** Week `28 Dec – 3 Jan` (today `Thu 31 Dec`, `minGrade: "B"`): Mon has meals `08:00 A, 13:00 A, 19:00 B` → daily `A` (hit ★, 3 dots); Tue has `09:00 B, 14:00 D, 20:00 B` → daily `C` (miss, 3 dots); Wed has `08:00 A, 13:00 B, 19:00 C` → daily `B` (hit ★, 3 dots); Thu has 0 eaten kcal → dashed `·` slot; Fri–Sun → future empty slots. Card badge reads `2 / 6 days`.

### What it costs

No material cost. Pure client-side contracts + mobile UI (`packages/contracts`, `apps/mobile`). Reuses `computeCurrentWeekFocusProgress`, `WeeklyFocusCard`, `computeMealNutriScore`, `aggregateMealNutriScoreInput`, and `MealInsightsSheet`. Zero API, database, `dashboardLayout`, or dependency changes.

## Requirements

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
