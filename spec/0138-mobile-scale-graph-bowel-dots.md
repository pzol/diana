---
id: 0138-mobile-scale-graph-bowel-dots
title: Brown bowel-log indicator dots along the bottom of scale weight graphs
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, dashboard, weight, bowel, trend, ux]
---

# Brown bowel-log indicator dots along the bottom of scale weight graphs

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0121-mobile-scale-weight-detail-sheet.md](./0121-mobile-scale-weight-detail-sheet.md), [0134-mobile-bowel-tracking.md](./0134-mobile-bowel-tracking.md)

## Brief

### Why

- **Bowel context is currently absent from the scale graph itself.** Today, bowel-to-weight correlation only appears as text — a conditional live-alert pill above the Dashboard chart and gap notes in the **Recent Weigh-Ins** list of `ScaleWeightTrendSheet`.
- **Visual alignment makes scale fluctuations immediately readable.** Temporary 0.5–1.0 kg scale bumps during multi-day bowel gaps and sharp drops after relief are much easier to spot when bowel-log days appear directly underneath the weight curve along the same date axis.

### What

Add a compact **bottom row of brown bowel-log dots** along the baseline of the scale weight graph — rendered **only when opt-in bowel tracking is enabled** (`showBowelTracking === true`) and at least one bowel entry falls within the plotted chart window.

```text
  87.6 kg ┈●┈┈┈┈┈┈┈┈┈┈┈┈┈●┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈
            ╲           ╱ ╲
             ●─●─●───●─╯   ╲
                            ●─●─●────●──●
  85.0 kg ┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈●┈┈┈┈┈┈┈┈┈┈┈
          ──●─◎─●───●─●─●───────◎───●─●─◎──●──  ← bottom row of brown dots
          29 Nov                        29 Dec
          ━ 7d Trend (EMA)   ● Scale reading   ● Bowel log (ring = 2+)
```

#### 1. Bottom-Row Dot Encoding (`apps/mobile`)

- **Bottom row only:** Scale reading dots and the 7d EMA trend line remain visually unchanged so weight readability is preserved.
- **Dedicated baseline strip:** When bowel dots are active, reserve a compact horizontal track below the lowest weight gridline and above the start/end date labels, separated by a subtle hairline.
- **Date-aligned brown dots:** For every calendar date within `[firstDate, lastDate]` of the plotted chart window that has `>= 1` bowel log, draw a warm brown dot (`#A46B39` with high contrast on both dark and light themes) at its exact date-proportional `x` coordinate — including dates without a scale weigh-in, so bowel cadence is continuous across the full window.
  - **1 bowel log on that day:** standard brown dot (`r ≈ 3`).
  - **2+ bowel logs on that day:** slightly larger brown dot (`r ≈ 3.6`) with a subtle translucent brown halo ring so multi-log relief days stand out without clutter.
  - **0 bowel logs on that day:** left blank, making multi-day bowel gaps visually obvious directly beneath temporary scale spikes.
- **Legend update:** Append `● Bowel log (ring = 2+)` (or `● Bowel log` when no 2+ day exists in the window, or consistently `● Bowel log (ring = 2+)`) to the chart legend row whenever bowel dots are displayed.

#### 2. Chart Coverage & Opt-In Guard

- **Expanded `ScaleWeightTrendSheet` (`TrendRangeCard`):** Displays the bottom row across all selectable ranges (`7D`, `30D`, `90D`, `ALL`). For dense windows (`90D` / `ALL`), scale down dot radius slightly if needed to prevent visual muddiness while keeping gaps legible.
- **Dashboard `WeightTrendCard`:** Displays the same compact bottom row on the 30-day Dashboard weight chart so the overview card and detail sheet stay consistent.
- **Opt-in invariant:** When `showBowelTracking` is `false` (default) or no bowel entries exist in the plotted date window, render zero extra vertical height, zero baseline strip, and zero legend changes — keeping the graph identical for users who do not use bowel tracking.

#### 3. Pure Geometry Helper & Data Wiring

- Compute a `Record<DateKey, number>` (`bowelCountsByDate`) once in `DashboardScreen` (memoized, `undefined` when `!state.showBowelTracking`) and pass it through `WeightTrendCard` → `ScaleWeightTrendSheet` → `TrendRangeCard`.
- Extend `trendDetails.ts` with a pure, unit-tested helper that maps `bowelCountsByDate` onto `[firstDate, lastDate]` x-coordinates within the chart geometry.

### What it costs

- **JS/TS-only mobile change:** Touches only `apps/mobile/src/features/dashboard/` (`DashboardScreen.tsx`, `WeightTrendCard.tsx`, `ScaleWeightTrendSheet.tsx`, `TrendDetailSections.tsx`, `trendDetails.ts`, and unit tests).
- **Zero native, API, contract, or sync overhead:** No `expo prebuild`, no new npm dependencies, no `packages/contracts` schema changes, no `apps/api` routes, and no sync payload changes (reuses already-persisted `state.bowelEntries`).

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
