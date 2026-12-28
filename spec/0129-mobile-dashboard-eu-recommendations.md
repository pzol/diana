---
id: 0129-mobile-dashboard-eu-recommendations
title: Official EU nutrition & alcohol recommendations on Dashboard charts
status: spec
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
  - Display a compact pill next to the `Avg` pill (or in the row header): e.g. `41% E% · EU 45–60%` (tinted `success` when `45 <= carbsEnergyPct <= 60`, `textMuted` / `warning` when outside; omitted when `loggedDays === 0` or `avgKcal <= 0`).
- **Fiber row — EFSA Adequate Intake `≥25 g/d`:**
  - Display a compact pill next to the `Avg` pill: `EU ≥25g ✓` (`success` tone) when `avgFiber >= 25`, or `EU ≥25g` (`textMuted` / `warning` tone) when `< 25` (omitted when `loggedDays === 0`).
  - Draw a subtle horizontal dashed reference line at `25 g` on the Fiber row chart when the user's personal fiber target is not already `25 g` (and `25 <= scale.maxY`), distinct from the primary personal target line.
- **Legend footer:** append `· EFSA: C 45–60% E% · Fi ≥25g` to the existing `Rows` legend (and `· EFSA C 45–60% E%` to the `%` stacked legend).

```text
• Carbs  [Avg 188 / 221g] [42% E% · EU 45–60%]            [85%]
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
  - `carbsEnergyPct = Math.round(((188 * 4) / 1800) * 100) = 42%` → outside `45–60%` → `42% E% · EU 45–60%` (`warning` / muted).
- **Fiber `avgFiber = 27 g`, personal target `30 g`:**
  - Personal compliance pill stays `90%` (`27 / 30`); EFSA pill shows `EU ≥25g ✓` (`success`), and a subtle `25 g` dashed reference line renders below the `30 g` personal target line.

#### 4. Pure guideline evaluation helpers & unit tests (`apps/mobile`)

- Extract pure helper functions (e.g. `evaluateAlcoholEuGuideline`, `evaluateCarbsEfsaGuideline`, `evaluateFiberEfsaGuideline`) with unit tests covering boundary values (`0`, `10`, `10.1`, `20`, `20.1` g/d; `loggedDays = 0, 1, 7, 30, 90`; `44%`, `45%`, `60%`, `61%` E%; `24.9`, `25` g fiber).

### What it costs

No material cost. Pure client-side React Native UI and lightweight math helpers over already-loaded dashboard series; zero API, sync, schema, or bundle-asset changes.

## Requirements

_To be written in Stage 2 (`build`) before implementation._

## Implementation plan

_To be written in Stage 2 (`build`) before implementation._

## Shipped

_To be filled in Stage 4 (`built`)._
