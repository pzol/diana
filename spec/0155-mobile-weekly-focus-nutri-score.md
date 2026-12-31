---
id: 0155-mobile-weekly-focus-nutri-score
title: Nutri-Score Daily Rating Option in Weekly Review Focus
status: release
build: 71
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
  - *Reviewed week has 5 complete days with daily grades `A, B, B, C, B` (4 B+ days):* proposes *"Hit Nutri-Score B+ on 5+ days"* (`targetValue: 5`, `minGrade: "B"`, subtitle *"Up from 4 days this week"*).
  - *Reviewed week has 7 complete days with 6 B+ days:* proposes *"Hit Nutri-Score B+ on 6+ days"* (`targetValue: 6`, `minGrade: "B"`, subtitle *"Keep your 6/7 B+ streak going"*).
  - *Grading next Monday:* `gradeFocus` counts complete logged days meeting `>= minGrade`. With 5 B+ days against target 5 → `achieved: true`, summary *"Hit Nutri-Score B+ on 5/7 days"*. With 3 B+ days → `achieved: false`, summary *"Focus: 3/5 B+ days"*.
- **Live Dashboard progress & Monday grading:**
  - `computeCurrentWeekFocusProgress` evaluates `nutri-grade-days` across `[Monday .. todayKey]` using the user's active `nutriScoreSystem`, feeding `WeeklyFocusCard` on `DashboardScreen` (e.g. `3 / 5 days`, progress bar, `3 of 5 days · 4 days left`).
  - Because logging more food later in the current day can still lower today's aggregate grade before midnight, mid-week attainment shows `✓ On track` (matching `fat-cap-days`) and switches to `✓ Achieved` once graded at week end.
  - If a user turns `nutriScoreSystem` to `"off"` after already locking a `nutri-grade-days` focus, live progress and Monday grading fall back to `DEFAULT_NUTRI_SCORE_SYSTEM` (`"satiety"`) so the locked focus still grades deterministically.
- **Sync & backwards compatibility:**
  - `weeklyReviewFocuses` is persisted in the existing `preferences` sync payload as an opaque map on `apps/api`; no API endpoint or DB migration is needed.
  - Older mobile clients filter `weeklyReviewFocuses` through `WeeklyReviewFocusRecordSchema` per entry and skip unknown focus kinds without crashing or losing other weeks' records. Note: matching [0126](./0126-mobile-weekly-review-reentry-and-active-focus.md), because the server stores the `preferences` singleton as last-write-wins, a pre-0155 client writing preferences can overwrite the server's `weeklyReviewFocuses` map without the `nutri-grade-days` entry until a 0155 client pushes preferences again (the 0155 device retains its local copy).

### What it costs

No material cost. Contracts and mobile UI only (`packages/contracts`, `apps/mobile`); reuses existing `computeMealNutriScore`, `aggregateMealNutriScoreInput`, `WeeklyReviewSheet`, `WeeklyFocusCard`, and `preferences` sync. Zero API, database, or dependency changes.

## Requirements

1. **Contracts schema & Nutri-Score focus option (`@diana/contracts`):**
   - `WeeklyReviewFocusKindSchema` includes `"nutri-grade-days"`.
   - `WeeklyReviewFocusOption` and `WeeklyReviewFocusRecordSchema` support an optional `minGrade` (`NutriScoreGradeSchema.optional()`), defaulting to `"B"` when grading `"nutri-grade-days"`.
   - `WeeklyReviewInput` and `CurrentWeekFocusProgressInput` accept optional `nutriScoreSystem?: NutriScoreSystem` (defaulting to `DEFAULT_NUTRI_SCORE_SYSTEM`).
   - Each complete logged day's daily Nutri-Score is computed from its eaten entries via `computeMealNutriScore(aggregateMealNutriScoreInput(dayEntries), effectiveSystem)`. Grade ranking is `A > B > C > D > E`, and a day counts as a hit iff its computed grade is `>= minGrade`.
   - `buildSuggestedFocuses` preserves the top 2 tailored options from the existing macro/steps/consistency pool (first marked `recommended: true`), and when `nutriScoreSystem !== "off"` always appends a 3rd `nutri-grade-days` option with `minGrade: "B"`, `targetValue = Math.max(4, Math.min(6, nutriHitDays + 1))`, title `"Hit Nutri-Score B+ on ${target}+ days"`, and a clear subtitle reflecting last week's `nutriHitDays`. When `nutriScoreSystem === "off"`, no Nutri-Score option is appended (stays at 2 options).
2. **Monday grading & live current-week progress (`@diana/contracts`):**
   - `gradeFocus` (used by both `buildWeeklyReviewSummary` and `computeCurrentWeekFocusProgress`) grades `"nutri-grade-days"` by comparing complete-day hits against `lockedFocus.targetValue`, falling back to `DEFAULT_NUTRI_SCORE_SYSTEM` if `nutriScoreSystem === "off"` so an already-locked focus always grades deterministically.
   - Summary text uses `"A"` for `minGrade === "A"` and `"${minGrade}+"` otherwise: `"Hit Nutri-Score ${gradeLabel} on ${actual}/7 days"` when achieved, or `"Focus: ${actual}/${target} ${gradeLabel} days"` when missed.
   - `computeCurrentWeekFocusProgress` evaluates `"nutri-grade-days"` across `[Monday .. min(todayKey, Sunday)]`, formatting `badgeLabel` as `"${actual} / ${target} days"` (or `"✓ On track"` mid-week / `"✓ Achieved"` once `daysRemaining === 0`, since later entries on today can lower today's aggregate grade) and `detailLabel` as `"${actual} of ${target} days · ${suffix}"`.
   - At week end (`todayKey >= weekEndDate`), `computeCurrentWeekFocusProgress` matches `buildWeeklyReviewSummary.focusResult` (`actualValue` and `achieved`) across all 5 focus kinds.
3. **Mobile wiring & persistence (`apps/mobile`):**
   - `DashboardScreen` passes `nutriScoreSystem: state.nutriScoreSystem` to `buildWeeklyReviewSummary`, `computeCurrentWeekFocusProgress`, and `WeeklyReviewSheet`.
   - `WeeklyReviewSheet` accepts `nutriScoreSystem?: NutriScoreSystem`, forwards it to `buildWeeklyReviewSummary`, preserves `minGrade` when locking `nextWeekFocus` and when reconstructing a previously locked option, and allows updating the focus when either `kind` or `minGrade` changes.
   - `reminderReconcilerCore` / `reminderReconciler` forward `nutriScoreSystem: state.nutriScoreSystem` so Monday reminder copy grades locked `nutri-grade-days` focuses accurately.
   - Existing `preferences` sync (`syncDiff.ts`, `syncPull.ts`) round-trips `nutri-grade-days` records including optional `minGrade` with zero API changes.

## Implementation plan

- [x] **Slice 1 — Contracts Nutri-Score weekly focus engine & tests**
  - **Files:** `packages/contracts/src/weeklyReview.ts`, `packages/contracts/src/weeklyReview.test.ts`
  - **Interfaces:** Extend `WeeklyReviewFocusKindSchema`, `WeeklyReviewFocusOption`, `WeeklyReviewFocusRecordSchema` (`minGrade?: NutriScoreGrade`), `WeeklyReviewInput`, and `CurrentWeekFocusProgressInput` (`nutriScoreSystem?: NutriScoreSystem`); add `isNutriGradeHit` helper using `aggregateMealNutriScoreInput` + `computeMealNutriScore`; update `buildSuggestedFocuses`, `gradeFocus`, `buildWeeklyReviewSummary`, and `computeCurrentWeekFocusProgress`; add unit tests covering suggestion (on/off, both scoring systems, target scaling), Monday grading, live mid-week vs week-end parity, and `off` fallback for locked focus.
- [x] **Slice 2 — Mobile wiring, WeeklyReviewSheet & reminder/sync tests**
  - **Files:** `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/dashboard/WeeklyReviewSheet.tsx`, `apps/mobile/src/lib/reminderReconcilerCore.ts`, `apps/mobile/src/lib/reminderReconciler.ts`, `apps/mobile/src/lib/reminderReconcilerCore.test.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
  - **Interfaces:** Wire `nutriScoreSystem` through `DashboardScreen`, `WeeklyReviewSheet`, `reminderReconciler`, and `reminderReconcilerCore`; preserve optional `minGrade` in `WeeklyReviewSheet` focus locking and option fallback; add tests for reminder grading and sync round-trip of `nutri-grade-days` focus records.

## Shipped

- Added `"nutri-grade-days"` to `WeeklyReviewFocusKindSchema` along with optional `minGrade` (`DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE = "B"`), shared `NUTRI_SCORE_GRADE_RANK` in `packages/contracts/src/nutriScore.ts`, and `nutriScoreSystem` inputs on `buildWeeklyReviewSummary` and `computeCurrentWeekFocusProgress`.
- Updated `buildSuggestedFocuses` to always append a 3rd daily Nutri-Score **B+** focus option (e.g. *"Hit Nutri-Score B+ on 5+ days"*) whenever `nutriScoreSystem !== "off"`, and to omit it when set to `"off"`.
- Added per-day Nutri-Score grading (matching `TimelineScreen`'s daily aggregate formula), live mid-week `"✓ On track"` / week-end `"✓ Achieved"` Dashboard progress, and `"satiety"` fallback when grading an already-locked focus after switching Nutri-Score off.
- Wired `state.nutriScoreSystem` through `DashboardScreen`, `WeeklyReviewSheet` (preserving and matching normalized `kind + minGrade` keys), and `reminderReconciler` / `reminderReconcilerCore`, with unit and sync round-trip tests.
