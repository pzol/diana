---
id: 0129-mobile-dashboard-eu-recommendations
title: Official EU nutrition & alcohol recommendations on Dashboard charts
status: release
build: 59
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, dashboard, alcohol, fiber, carbs, efsa, who, eu, ux]
---

# Official EU nutrition & alcohol recommendations on Dashboard charts

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **The Dashboard Alcohol card shows raw intake without any health reference.** Users see grams, drinks, daily average, and alcohol-free days, but have no immediate benchmark for how their intake compares to official EU and WHO Europe guidance.
- **Personal Carbs and Fiber targets hide how the plan compares to EFSA Dietary Reference Values.** A user may hit or miss their custom macro targets without realizing whether their actual intake meets the EU Adequate Intake for fiber (≥25 g/d) or falls inside the EU Reference Intake range for carbohydrates (45–60% of energy).

### What

#### 1. Alcohol card (`AlcoholTrendCard`, `apps/mobile`)

Surface both the official WHO Europe / European Code Against Cancer stance (no safe level of alcohol; `0 g/d` is ideal) and the EU national low-risk reference thresholds (since Diana does not store biological sex, show both `≤10 g/d` women / `≤20 g/d` men and `≥2 alcohol-free days/week`):

- **Dashed EU reference line on the Alcohol bar chart:**
  - Ensure chart Y-axis `maxY >= 25 g` so the reference threshold is always on-scale.
  - Draw a subtle horizontal dashed reference line at `20 g` (EU upper low-risk cap) and, when `maxY <= 60 g`, a second fainter dashed line at `10 g` (women's low-risk cap) with a compact inline label (`EU ≤20g` or `EU 10–20g`) that never collides with Y-axis ticks when a heavy night scales the chart to `180 g+`.
- **Comparison badges on the Avg and Alcohol-free stat tiles:**
  - **Avg (`g/d`) tile:** show a compact status pill comparing `trend.avgAlcohol` against the EU reference (hidden when `loggedDays === 0`):
    - `avg === 0` → `0g · Best` (`success` tone)
    - `0 < avg <= 10` → `≤10g EU` (`success` tone)
    - `10 < avg <= 20` → `≤20g EU` (`warning` tone — within men's cap, above women's cap)
    - `avg > 20` → `>20g EU` (`danger` tone)
  - **Alcohol-free days tile:** compare `alcoholFreeDays` against the EU `≥2 alcohol-free days/week` guideline scaled to logged days (`requiredFreeDays = Math.ceil((loggedDays * 2) / 7)`, hidden when `loggedDays === 0`):
    - `alcoholFreeDays >= requiredFreeDays` → `≥2d/wk ✓` (`success` tone)
    - `alcoholFreeDays < requiredFreeDays` → `<2d/wk` (`warning` tone)
- **Compact source note** at the bottom of the Alcohol card:
  - `WHO/EU: no safe level (0 g ideal) · EU low-risk ≤10 g/d (F) / ≤20 g/d (M) · ≥2 alcohol-free d/wk`

```text
Alcohol                                         [7d | 30d | 90d]
Thu, 10 Dec · 155.8 g · 15.6 drinks · 1 091 kcal
┌──────────────────────────────────────────────────────────────┐
│ 180g ─────────────────────────────────────────────────────── │
│  90g ─────────────────────────█───────────────────────────── │
│  20g - - - - - - - - - - - - -█- - - - - - - - - - EU ≤20g   │
│   0g ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─█─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─  │
│      29 Nov         9 Dec         18 Dec         28 Dec      │
└──────────────────────────────────────────────────────────────┘
┌───────────────────────────┬──────────────────────────────────┐
│ 155.8 g                   │ 5.2 g/d              [≤10g EU]   │
│ 15.6 drinks (30d)         │ Avg (36 kcal/d)                  │
├───────────────────────────┼──────────────────────────────────┤
│ 29 / 30       [≥2d/wk ✓]  │ 36 days                          │
│ Alcohol-free days (30d)   │ Longest streak · since 8 Jun  >  │
└───────────────────────────┴──────────────────────────────────┘
WHO/EU: no safe level (0 g ideal) · EU low-risk ≤10 g/d (F) / ≤20 g/d (M) · ≥2 alcohol-free d/wk
```

#### 2. Carbs & Fiber EFSA references (`WeeklyMacrosChart`, `apps/mobile`)

Add compact, non-intrusive EFSA Dietary Reference Value (DRV) indicators to the existing Carbs and Fiber rows without replacing or crowding the user's personal target band:

- **Carbs row — EFSA Reference Intake `45–60% E%`:**
  - Compute window-average carbohydrate energy share over completed logged days (`avgKcal > 0`):
    `carbsEnergyPct = Math.round(((avgCarbs * 4) / avgKcal) * 100)`.
  - Display a compact pill next to the `Avg` pill so the row header stays single-line on phones: e.g. `52% E% ✓` (`success` tone when `45 <= carbsEnergyPct <= 60`) or `42% E%` (`warning` tone when outside; omitted when `loggedDays === 0` or `avgKcal <= 0`).
- **Fiber row — EFSA Adequate Intake `≥25 g/d`:**
  - Display a compact pill next to the `Avg` pill: `EU ≥25g ✓` (`success` tone) when `avgFiber >= 25`, or `EU ≥25g` (`textMuted` / `warning` tone) when `< 25` (omitted when `loggedDays === 0`).
  - Draw a subtle horizontal dashed reference line at `25 g` on the Fiber row chart when the user's personal fiber target is not already `25 g` (and `25 <= scale.maxY`), distinct from the primary personal target line.
- **Legend footer:** append `· EFSA: C 45–60% E% · Fi ≥25g` to the existing `Rows` legend (and `· EFSA C 45–60% E%` to the `%` stacked legend).

```text
• Carbs  [Avg 188 / 221g] [42% E%]                        [85%]
• Fiber  [Avg 5 / 30g]    [EU ≥25g]                       [14%]
```

#### 3. Worked arithmetic examples

- **Alcohol `avg = 5.2 g/d`, `29 / 30` alcohol-free days (`loggedDays = 30`):**
  - Avg badge: `0 < 5.2 <= 10` → `≤10g EU` (`success`).
  - Alcohol-free badge: `requiredFreeDays = Math.ceil((30 * 2) / 7) = 9`; `29 >= 9` → `≥2d/wk ✓` (`success`).
- **Alcohol `avg = 14.0 g/d`, `1 / 7` alcohol-free days (`loggedDays = 7`):**
  - Avg badge: `10 < 14.0 <= 20` → `≤20g EU` (`warning`).
  - Alcohol-free badge: `requiredFreeDays = Math.ceil((7 * 2) / 7) = 2`; `1 < 2` → `<2d/wk` (`warning`).
- **Carbs `avgCarbs = 188 g`, `avgKcal = 1800 kcal`:**
  - `carbsEnergyPct = Math.round(((188 * 4) / 1800) * 100) = 42%` → outside `45–60%` → `42% E%` (`warning`).
- **Fiber `avgFiber = 27 g`, personal target `30 g`:**
  - Personal compliance pill stays `90%` (`27 / 30`); EFSA pill shows `EU ≥25g ✓` (`success`), and a subtle `25 g` dashed reference line renders below the `30 g` personal target line.

#### 4. Pure guideline evaluation helpers & unit tests (`apps/mobile`)

- Extract pure helper functions (e.g. `evaluateAlcoholEuGuideline`, `evaluateCarbsEfsaGuideline`, `evaluateFiberEfsaGuideline`) with unit tests covering boundary values (`0`, `10`, `10.1`, `20`, `20.1` g/d; `loggedDays = 0, 1, 7, 30, 90`; `44%`, `45%`, `60%`, `61%` E%; `24.9`, `25` g fiber).

### What it costs

No material cost. Pure client-side React Native UI and lightweight math helpers over already-loaded dashboard series; zero API, sync, schema, or bundle-asset changes.

## Requirements

- **Pure EU/WHO/EFSA guideline helpers (`apps/mobile/src/features/dashboard/euGuidelines.ts`):**
  - Export constants `EU_ALCOHOL_LOW_RISK_WOMEN_G = 10`, `EU_ALCOHOL_LOW_RISK_MEN_G = 20`, `EU_ALCOHOL_FREE_DAYS_PER_WEEK = 2`, `EFSA_CARBS_ENERGY_MIN_PCT = 45`, `EFSA_CARBS_ENERGY_MAX_PCT = 60`, `EFSA_FIBER_AI_G = 25`.
  - Export `EuGuidelineBadge = { label: string; tone: "success" | "warning" | "danger" }`.
  - Export `evaluateAlcoholAvgEuBadge(avgGramsPerDay, loggedDays): EuGuidelineBadge | null`:
    - Returns `null` when `loggedDays <= 0` or `!Number.isFinite(avgGramsPerDay)`.
    - Returns `{ label: "0g · Best", tone: "success" }` when `avgGramsPerDay <= 0`.
    - Returns `{ label: "≤10g EU", tone: "success" }` when `avgGramsPerDay <= 10`.
    - Returns `{ label: "≤20g EU", tone: "warning" }` when `avgGramsPerDay <= 20`.
    - Returns `{ label: ">20g EU", tone: "danger" }` when `avgGramsPerDay > 20`.
  - Export `evaluateAlcoholFreeDaysEuBadge(alcoholFreeDays, loggedDays): EuGuidelineBadge | null`:
    - Returns `null` when `loggedDays <= 0`.
    - Computes `requiredFreeDays = Math.ceil((loggedDays * 2) / 7)`.
    - Returns `{ label: "≥2d/wk ✓", tone: "success" }` when `alcoholFreeDays >= requiredFreeDays`, otherwise `{ label: "<2d/wk", tone: "warning" }`.
  - Export `evaluateCarbsEfsaBadge(avgCarbsGrams, avgKcal, loggedDays): EuGuidelineBadge | null`:
    - Returns `null` when `loggedDays <= 0`, `avgKcal <= 0`, or non-finite inputs.
    - Computes `pct = Math.round(((avgCarbsGrams * 4) / avgKcal) * 100)`.
    - Returns `{ label: "${pct}% E% ✓", tone: "success" }` when `45 <= pct <= 60`, otherwise `{ label: "${pct}% E%", tone: "warning" }`.
  - Export `evaluateFiberEfsaBadge(avgFiberGrams, loggedDays): EuGuidelineBadge | null`:
    - Returns `null` when `loggedDays <= 0` or non-finite input.
    - Returns `{ label: "EU ≥25g ✓", tone: "success" }` when `avgFiberGrams >= 25`, otherwise `{ label: "EU ≥25g", tone: "warning" }`.
- **Alcohol card (`apps/mobile/src/features/dashboard/AlcoholTrendCard.tsx`):**
  - Keep existing Y-axis scaling (`peak >= 20`, which yields `maxY >= 25`) so the `20 g` EU low-risk line is always on-scale.
  - Render a dashed horizontal reference line at `20 g` (`warning` stroke, labeled `EU ≤20g` when `maxY > 60` or `20g (M)` when `maxY <= 60`), and when `maxY <= 60`, also render a subtle `10–20 g` translucent band plus a `10 g` dashed line (`success` stroke, labeled `10g (F)`).
  - Render the `Avg` comparison badge inside the `Avg (g/d)` stat tile and the `Alcohol-free` comparison badge inside the `Alcohol-free days` stat tile (using theme tokens, hidden when `null`).
  - Render the compact WHO/EU footnote below the stat grid: `WHO/EU: no safe level (0 g ideal) · EU low-risk ≤10 g/d (F) / ≤20 g/d (M) · ≥2 alcohol-free d/wk`.
- **Macro Compliance chart (`apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`):**
  - Compute raw (unrounded) window-average calories, carbs, and fiber over completed logged days (matching `compliance.loggedDays`) via `computeRawLoggedAverages` to evaluate `evaluateCarbsEfsaBadge` and `evaluateFiberEfsaBadge` without `ceilMacro` rounding drift.
  - Render the compact EFSA badge pill in the Carbs row header (`42% E%` / `52% E% ✓`) and Fiber row header (`EU ≥25g` / `EU ≥25g ✓`) without wrapping the compliance percentage pill on mobile widths.
  - In the Fiber row SVG, render a secondary dashed `warning` line at `25 g` with a subtle `EFSA 25g` label (with backdrop) whenever `Math.round(row.target) !== 25`.
  - Append the EFSA reference summary to the `Rows` legend footer (`EFSA: C 45–60% E% · Fi ≥25g`) and `%` stacked legend footer (`EFSA C 45–60% E%`).

## Implementation plan

- [x] **Slice 1: Pure EU/WHO/EFSA guideline evaluation helpers & unit tests**
  - **Files:** `apps/mobile/src/features/dashboard/euGuidelines.ts`, `apps/mobile/src/features/dashboard/euGuidelines.test.ts`
  - **Interfaces:** Export guideline constants, `EuGuidelineTone`, `EuGuidelineBadge`, `evaluateAlcoholAvgEuBadge`, `evaluateAlcoholFreeDaysEuBadge`, `evaluateCarbsEfsaBadge`, `evaluateFiberEfsaBadge`; add Node test runner unit tests covering all boundary values and empty/invalid inputs.
- [x] **Slice 2: Alcohol card EU reference lines, stat badges, and WHO/EU footnote**
  - **Files:** `apps/mobile/src/features/dashboard/AlcoholTrendCard.tsx`
  - **Interfaces:** Consume `evaluateAlcoholAvgEuBadge`, `evaluateAlcoholFreeDaysEuBadge`, `EU_ALCOHOL_LOW_RISK_WOMEN_G`, `EU_ALCOHOL_LOW_RISK_MEN_G` in `AlcoholTrendCard` to render dashed chart reference lines (`maxY >= 25`, dual 10g/20g lines when `maxY <= 60`, single 20g line when `maxY > 60`), comparison badges on Avg and Alcohol-free tiles, and the WHO/EU footnote.
- [x] **Slice 3: Carbs & Fiber EFSA badges, Fiber 25g reference line, and legend updates**
  - **Files:** `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`
  - **Interfaces:** Consume `evaluateCarbsEfsaBadge`, `evaluateFiberEfsaBadge`, `EFSA_FIBER_AI_G` in `WeeklyMacrosChart` to display compact EFSA pills on Carbs and Fiber rows, render the secondary 25g dashed reference line on Fiber when personal target differs from 25g, and update both `Rows` and `%` legend footers.

## Shipped

- Added pure EU / WHO Europe / EFSA guideline evaluators (`evaluateAlcoholAvgEuBadge`, `evaluateAlcoholFreeDaysEuBadge`, `evaluateCarbsEfsaBadge`, `evaluateFiberEfsaBadge`) and threshold constants in `apps/mobile/src/features/dashboard/euGuidelines.ts` with unit tests in `euGuidelines.test.ts`, plus `computeRawLoggedAverages` in `weeklyMacrosMath.ts` / `weeklyMacrosMath.test.ts` so EFSA checks evaluate unrounded logged averages without `ceilMacro` rounding drift.
- Updated `apps/mobile/src/features/dashboard/AlcoholTrendCard.tsx` with dashed EU low-risk reference line(s) on the bar chart (`20 g` when `maxY > 60`, dual `10 g` / `20 g` lines + translucent band when `maxY <= 60`, with `c.page` label backdrops), shared `<Badge />` comparison pills on the `Avg (g/d)` (evaluated on unrounded `totalAlcohol / loggedDays`) and `Alcohol-free days` tiles, and the WHO/EU guidance footnote.
- Updated `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx` with compact EFSA header badges on the `Carbs` (`45–60% E%`) and `Fiber` (`≥25 g/d`) rows with spoken accessibility labels, a secondary `25 g` dashed EFSA reference line with backdrop label on the `Fiber` row when personal target differs from `25 g`, and EFSA reference notes in both `Rows` and `%` legend footers.
