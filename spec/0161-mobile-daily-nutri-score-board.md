---
id: 0161-mobile-daily-nutri-score-board
title: Interactive Daily & Per-Meal Nutri-Score Strip in Weekly Focus
status: release
build: 72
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

1. **Contracts per-day & per-meal Nutri-Score breakdown (`@diana/contracts`):**
   - `CurrentWeekFocusProgress` includes optional `nutriDays?: WeeklyFocusNutriDay[]`, populated whenever `focus.kind === "nutri-grade-days"` and omitted for all other focus kinds.
   - `nutriDays` always contains 7 ordered entries covering `[weekStartDate .. weekEndDate]` (Monday index `0` through Sunday index `6`), each carrying `dateKey`, `weekdayIndex`, `weekdayLetter`, `isToday`, `status` (`"logged" | "today-empty" | "unlogged" | "partial" | "fasting" | "future"`), `dailyNutriScore`, `dailyMacros`, `isHit`, and `meals`.
   - For each complete logged day (`status === "logged"`), `dailyNutriScore` is computed once using `computeMealNutriScore(aggregateMealNutriScoreInput(dayEntries), effectiveGradingNutriSystem)` (falling back to `DEFAULT_NUTRI_SCORE_SYSTEM` when `nutriScoreSystem === "off"`), and `isHit` matches `NUTRI_SCORE_GRADE_RANK[dailyNutriScore.grade] >= NUTRI_SCORE_GRADE_RANK[lockedMinGrade]`, guaranteeing `nutriDays.filter((d) => d.isHit).length === actualValue`.
   - For each complete logged day, `meals` groups that day's eaten entries by ascending `entry.hour` (`0..23`), computing each meal's `nutriScore`, `macros`, and `entryCount`. Non-logged days have `dailyNutriScore: null`, `dailyMacros: null`, `isHit: false`, and `meals: []`.
2. **Interactive Nutri-Score Stamp Strip & Day Spotlight (`apps/mobile`):**
   - When `progress.nutriDays` is present on `WeeklyFocusCard`, replace the flat linear progress bar with the 7-day Mon–Sun Nutri-Score stamp strip using `fixedColors.nutriScore` (`A`–`E`):
     - Hit days show the grade tile with a primary highlight ring and star badge; non-hit logged days show the grade tile without the hit ring; `today-empty` shows a dashed primary slot (`·`); `unlogged`/`partial`/`fasting` past days show a muted neutral slot (`–`); `future` days show a faint dotted empty slot.
     - Logged days render per-meal colored dots beneath the stamp (one per meal in chronological order, capped at 5 dots with a `+N` overflow indicator).
   - Tapping a logged day toggles an inline Day Spotlight panel inside `WeeklyFocusCard` displaying the formatted date, daily grade badge, tappable per-meal chips (`HH:00 <Grade>`), and a `Breakdown ▸` CTA. Tapping the selected day again collapses the spotlight; switching weeks or losing the selected logged day clears selection safely.
3. **Dashboard `MealInsightsSheet` integration (`apps/mobile`):**
   - `DashboardScreen` wires `onInspectNutriDay` and `onInspectNutriMeal` on `WeeklyFocusCard` to open `MealInsightsSheet` in `mode: "daily"` or `mode: "meal"` respectively, passing the day's or meal's title, macros, and `nutriScore` without navigating away from Dashboard.

## Implementation plan

- [x] **Slice 1 — Contracts per-day & per-meal Nutri-Score week breakdown**
  - **Files:** `packages/contracts/src/weeklyReview.ts`, `packages/contracts/src/weeklyReview.test.ts`
  - **Interfaces:** Export `WeeklyFocusNutriMeal`, `WeeklyFocusNutriDayStatus`, `WeeklyFocusNutriDay`; add optional `nutriDays?: WeeklyFocusNutriDay[]` to `CurrentWeekFocusProgress`; compute `nutriDays` inside `computeCurrentWeekFocusProgress` for `nutri-grade-days` without double-computing daily scores; add unit tests for all 6 day statuses, hit-count parity, ascending hour meal grouping, `minGrade: "A"`/`"B"`, and `off` fallback.
- [x] **Slice 2 — `WeeklyFocusCard` interactive stamp strip, Day Spotlight & `MealInsightsSheet` wiring**
  - **Files:** `apps/mobile/src/features/dashboard/WeeklyReviewCard.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - **Interfaces:** Render the interactive Mon–Sun Nutri-Score stamp strip, per-meal dots, and toggleable inline Day Spotlight inside `WeeklyFocusCard` when `progress.nutriDays` is present; add `onInspectNutriDay` and `onInspectNutriMeal` callbacks; mount and wire `MealInsightsSheet` on `DashboardScreen`.

## Shipped

- Extended `CurrentWeekFocusProgress` in `packages/contracts/src/weeklyReview.ts` with optional `nutriDays?: WeeklyFocusNutriDay[]` for `nutri-grade-days` focuses (omitted for other focus kinds), computing each complete logged day's aggregate Nutri-Score once via shared `gradeMeetsMin`, classifying all 7 Mon–Sun days (`logged`, `today-empty`, `unlogged`, `partial`, `fasting`, `future`), and grouping eaten meals by ascending hour with per-meal Nutri-Scores and macros.
- Upgraded `WeeklyFocusCard` in `apps/mobile/src/features/dashboard/WeeklyReviewCard.tsx` to replace the flat progress bar with an interactive Mon–Sun Nutri-Score stamp strip (color-coded `A`–`E` tiles, primary hit ring + `★` accent, estimated `~` marker, wrapping per-meal colored dots capped at 5 + `+N`, and full screen-reader labels) plus a toggleable inline Day Spotlight showing daily grade, `Breakdown ▸`, and tappable per-meal chips.
- Wired `MealInsightsSheet` (`mode: "daily"` and `mode: "meal"`) in `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, consolidated short weekday date formatting into shared `formatWeekdayShortDate` in `apps/mobile/src/features/dashboard/formatters.ts` (reused by `WeeklyReviewSheet.tsx`), and added unit tests in `weeklyReview.test.ts` and `formatters.test.ts`.
