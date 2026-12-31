---
id: 0155-mobile-weekly-focus-nutri-score
title: Nutri-Score Daily Rating Option in Weekly Review Focus
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, contracts, dashboard, weekly-review, focus, nutri-score, ux]
---

# Nutri-Score Daily Rating Option in Weekly Review Focus

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0123-mobile-weekly-review-rewards-and-leaderboard.md](./0123-mobile-weekly-review-rewards-and-leaderboard.md), [0126-mobile-weekly-review-reentry-and-active-focus.md](./0126-mobile-weekly-review-reentry-and-active-focus.md)

## Brief

### Why

- **Weekly Review focuses only cover macros, steps, and logging consistency — not overall food quality.** Users can hit calorie and macro targets with low-quality choices and have no way to commit to a minimum daily Nutri-Score grade for the week ahead.
- **Daily Nutri-Score is already calculated on the Food Log, but disconnected from the Weekly Review coaching loop.** Users who want to keep their daily rating at grade `B` or better cannot lock it in under **Next Week's Focus**, track live progress on the Dashboard, or have it graded on Monday.

### What

Add a new **`nutri-grade-days`** focus option to **Next Week's Focus** in `WeeklyReviewSheet` that lets users commit to hitting a minimum daily Nutri-Score grade (starting at **B or better**, i.e., `A` or `B`) on a target number of days, always included as an extra choice (up to **3 options** total) whenever `nutriScoreSystem !== "off"`.

```text
┌──────────────────────────────────────────────────────────┐
│ NEXT WEEK'S FOCUS                     Graded next Monday │
│                                                          │
│ [✓] Hit ≥90% protein on 4+ days              [Suggested] │
│     Up from 2 days this week                             │
│                                                          │
│ [○] Keep fat ≤105% on 5+ days                            │
│     You averaged 110% of your fat target                 │
│                                                          │
│ [○] Hit Nutri-Score B+ on 5+ days                        │
│     Up from 4 days this week                             │
│                                                          │
│ [         Lock Focus & Claim 5 Stamps                 ]  │
└──────────────────────────────────────────────────────────┘
```

- **Daily Nutri-Score evaluation (`@diana/contracts`):**
  - For each complete logged day (excluding `partial`, `fasting`, and 0-kcal days, matching existing focus rules), compute the day's aggregate Nutri-Score using `computeMealNutriScore(aggregateMealNutriScoreInput(dayEatenEntries), nutriScoreSystem)` — the same formula used by the daily `CONSUMED` card on `TimelineScreen`.
  - Grade ordering is `A > B > C > D > E`. A day counts as a hit when its computed grade is `>= minGrade` (default `"B"`, meaning grade `A` or `B`).
- **Always-available 3rd focus option when Nutri-Score is enabled:**
  - `buildSuggestedFocuses` continues to pick the top 2 tailored options from the existing macro/steps/consistency pool (marking the first as `recommended`).
  - When `nutriScoreSystem !== "off"`, it always appends a `nutri-grade-days` option (yielding up to 3 options):
    - `targetDays = Math.max(4, Math.min(6, nutriHitDays + 1))` (e.g. `0–3` days this week → `4+ days`; `4` days → `5+ days`; `5–7` days → `6+ days`).
    - `minGrade = "B"` (stored optionally on `WeeklyReviewFocusRecord`, defaulting to `"B"`).
    - Title: `"Hit Nutri-Score B+ on ${targetDays}+ days"`.
    - Subtitle: `"Up from ${nutriHitDays} ${nutriHitDays === 1 ? "day" : "days"} this week"` when `nutriHitDays > 0 && nutriHitDays < targetDays`, `"Keep your ${nutriHitDays}/7 B+ streak going"` when `nutriHitDays >= targetDays`, or `"Aim for daily grade B or better"` when `nutriHitDays === 0`.
  - When `nutriScoreSystem === "off"`, no Nutri-Score option is added and the picker stays at 2 options.
- **Worked examples:**
  - *Reviewed week has 4 complete days with daily grades `A, B, B, C, B` (4 B+ days):* proposes *"Hit Nutri-Score B+ on 5+ days"* (`targetValue: 5`, `minGrade: "B"`, subtitle *"Up from 4 days this week"*).
  - *Reviewed week has 7 complete days with 6 B+ days:* proposes *"Hit Nutri-Score B+ on 6+ days"* (`targetValue: 6`, `minGrade: "B"`, subtitle *"Keep your 6/7 B+ streak going"*).
  - *Grading next Monday:* `gradeFocus` counts complete logged days meeting `>= minGrade`. With 5 B+ days against target 5 → `achieved: true`, summary *"Hit Nutri-Score B+ on 5/7 days"*. With 3 B+ days → `achieved: false`, summary *"Focus: 3/5 B+ days"*.
- **Live Dashboard progress & Monday grading:**
  - `computeCurrentWeekFocusProgress` evaluates `nutri-grade-days` across `[Monday .. todayKey]` using the user's active `nutriScoreSystem`, feeding `WeeklyFocusCard` on `DashboardScreen` (e.g. `3 / 5 days`, progress bar, `3 of 5 days · 4 days left`).
  - Because logging more food later in the current day can still lower today's aggregate grade before midnight, mid-week attainment shows `✓ On track` (matching `fat-cap-days`) and switches to `✓ Achieved` once graded at week end.
  - If a user turns `nutriScoreSystem` to `"off"` after already locking a `nutri-grade-days` focus, live progress and Monday grading fall back to `DEFAULT_NUTRI_SCORE_SYSTEM` (`"satiety"`) so the locked focus still grades deterministically.
- **Sync & backwards compatibility:**
  - `weeklyReviewFocuses` is persisted in the existing `preferences` sync payload as an opaque map on `apps/api`; no API endpoint or DB migration is needed.
  - Older mobile clients filter `weeklyReviewFocuses` through `WeeklyReviewFocusRecordSchema` per entry and safely ignore unknown focus kinds without failing sync or losing other weeks' records.

### What it costs

No material cost. Contracts and mobile UI only (`packages/contracts`, `apps/mobile`); reuses existing `computeMealNutriScore`, `aggregateMealNutriScoreInput`, `WeeklyReviewSheet`, `WeeklyFocusCard`, and `preferences` sync. Zero API, database, or dependency changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
