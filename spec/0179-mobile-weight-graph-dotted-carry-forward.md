---
id: 0179-mobile-weight-graph-dotted-carry-forward
title: Weight Graph Dotted Carry-Forward Line to Today
status: release
build: 77
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [mobile, dashboard, weight, chart, ux]
---

# Weight Graph Dotted Carry-Forward Line to Today

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0121-mobile-scale-weight-detail-sheet.md](./0121-mobile-scale-weight-detail-sheet.md), [0138-mobile-scale-graph-bowel-dots.md](./0138-mobile-scale-graph-bowel-dots.md)

## Brief

### Why

- **Weight graphs currently freeze at the date of the last weigh-in instead of showing today.** When the user skips weighing in for a few days (e.g., last weigh-in on `29 Dec` while today is `1 Jan`), the Dashboard weight chart ends at `29 Dec` and gives no visual sense of the unlogged gap up to today.
- **Unlogged days after the latest weigh-in hide time passing and clip recent bowel dots.** Because the x-axis stops at the last scale reading, it is easy to mistake stale weight data for current data, and bowel logs recorded between the last weigh-in and today fall outside the chart's x-axis range.

### What

Extend the weight trend graphs (**Dashboard `WeightTrendCard`** and **Scale Weight Detail Sheet `ScaleWeightTrendSheet`**) horizontally from the latest recorded weigh-in date to **today** using a flat **dotted continuation line** at the last known `7d Trend (EMA)` weight whenever the latest weigh-in is older than today.

```text
WEIGHT & TREND (today = 1 Jan, last weigh-in = 29 Dec at 85.6 kg trend)

88.7 ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─
     ●───╮
         ╰───●────╮          ╭────╮
                  ╰──●───────╯    ╰──●──● · · · · · ·
85.0 ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─
     ───────────────────────────────────────────────●─────●──
     22 Nov                                              1 Jan
     ── 7d Trend (EMA)   ● Scale weight   ● Bowel log
```

1. **Horizontal dotted carry-forward when `lastDate < today`:**
   - Compute `axisEndDate = lastDate < today ? today : lastDate` using the user's current local `DateKey` (`todayKey()`).
   - Plot the solid `7d Trend (EMA)` path across all real weigh-in points from `firstDate` to `lastDate`, keeping the existing highlighted circle marker on the final real trend point `(lastDate, lastTrendKg)`.
   - When `lastDate < today`, draw a horizontal dotted SVG line (`strokeDasharray="2 4"`, same `primary` trend stroke color at slightly softer opacity, `strokeLinecap="round"`) from `(lastDate, lastTrendKg)` to `(today, lastTrendKg)`.
   - Update the right-hand x-axis date label to `formatShortDate(axisEndDate)` (e.g. `1 Jan`) and include the carry-forward date in the chart's `accessibilityLabel`.
2. **No synthetic data or stat distortion:**
   - Do not fabricate scale-weight dots or persist synthetic `WeightEntry` records for unlogged days.
   - All summary tiles and window statistics (`SCALE WEIGHT`, `7D TREND (EMA)`, `7D DELTA`, `LOW`, `HIGH`, `AVG`, `CHANGE`, and recent history rows) continue to be calculated strictly from real weigh-ins.
3. **Consistent x-axis alignment for the bowel strip:**
   - Pass the same `axisEndDate` into `computeBowelStripLayout` / `computeBowelStripDots` so bowel dots logged between `lastDate` and `today` align accurately along the extended timeline.
4. **No-op when weighed in today:**
   - When `lastDate >= today`, `axisEndDate === lastDate` and no dotted segment is rendered; the chart renders identically to today.

#### Worked Example

- Today is `2027-01-01`. The user's last 30 weigh-ins span `2026-11-22` through `2026-12-29` (`37` days), with latest trend `85.6 kg` and latest scale weight `85.5 kg`.
- Because `2026-12-29 < 2027-01-01`, `axisEndDate = 2027-01-01` and `totalDays = daysBetweenDateKeys("2026-11-22", "2027-01-01") = 40`.
- The solid EMA line runs from `x(2026-11-22)` to `x(2026-12-29)` (`37 / 40 = 92.5%` of inner width) with the solid marker at `2026-12-29`.
- A dotted horizontal line continues at `y(85.6)` from `x(2026-12-29)` to `x(2027-01-01)` (`100%` of inner width).
- The right x-axis label displays `1 Jan`, and any bowel log on `30 Dec`, `31 Dec`, or `1 Jan` renders at its true position on the bottom bowel strip.

### What it costs

No material cost. Pure client-side SVG geometry update in `apps/mobile` (`WeightTrendCard`, `TrendDetailSections`, `ScaleWeightTrendSheet`, `trendDetails`); zero API, contract, storage, or dependency changes.

## Requirements

1. **Carry-forward geometry (`computeTrendChartGeometry`):**
   - Accepts an optional `extendToDate?: DateKey`.
   - When `extendToDate` is strictly after the latest point's `date`, scales all point x-coordinates across `daysBetweenDateKeys(firstDate, extendToDate)`, formats `lastDateLabel` from `extendToDate`, and returns `carryForward = { x1: lastCoord.x, x2: padLeft + innerW, y: lastCoord.trendY }`.
   - When `extendToDate` is omitted or `<= lastDate`, `lastDateLabel` stays on `lastDate` and `carryForward === null` (identical to existing behavior).
2. **Bowel strip alignment (`computeBowelStripLayout`):**
   - Accepts an optional `extendToDate?: DateKey` and uses the same `axisEndDate = extendToDate && extendToDate > lastDate ? extendToDate : lastDate` for dot filtering, x-positioning, and `getBowelDotRadii` day-span calculation.
3. **Dashboard `WeightTrendCard` and `ScaleWeightTrendSheet` rendering:**
   - `DashboardScreen` passes `todayDate={todayKey}` to `WeightTrendCard`, which forwards it to `ScaleWeightTrendSheet` and `TrendRangeCard` (defaulting to `toDateKey(new Date())` if omitted).
   - `WeightTrendCard` reuses `computeTrendChartGeometry` instead of duplicating chart geometry math.
   - When `chartGeometry.carryForward` is present, both charts render a horizontal dotted SVG line (`strokeDasharray="2 4"`, `strokeLinecap="round"`, trend stroke color at `0.82` opacity) from `(x1, y)` to `(x2, y)`, keep the solid highlight dot at the last real trend point, highlight the right-hand x-axis label for today, show a compact `Carried forward` dotted legend item, and include `"carried forward to <date>"` in the chart `accessibilityLabel`.
   - Summary tiles, 7d delta, window stats (`LOW`/`HIGH`/`AVG`/`CHANGE`), and recent history rows remain computed solely from actual recorded weigh-ins.

## Implementation plan

- [x] **Slice 1 — Shared carry-forward geometry & bowel-strip alignment with unit tests**
  - Files: `apps/mobile/src/features/dashboard/trendDetails.ts`, `apps/mobile/src/features/dashboard/trendDetails.test.ts`
  - Interfaces: `TrendChartCarryForward`, `computeTrendChartGeometry({ ..., extendToDate?: DateKey })`, `computeBowelStripLayout({ ..., extendToDate?: DateKey })`
- [x] **Slice 2 — Render dotted carry-forward on `WeightTrendCard` and `ScaleWeightTrendSheet`**
  - Files: `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/dashboard/WeightTrendCard.tsx`, `apps/mobile/src/features/dashboard/ScaleWeightTrendSheet.tsx`, `apps/mobile/src/features/dashboard/TrendDetailSections.tsx`
  - Interfaces: `WeightTrendCard({ ..., todayDate?: DateKey })`, `ScaleWeightTrendSheet({ ..., todayDate?: DateKey })`, `TrendRangeCard({ ..., extendToDate?: DateKey })`

## Shipped

- Extended `computeTrendChartGeometry` and `computeBowelStripLayout` in `apps/mobile/src/features/dashboard/trendDetails.ts` with optional `extendToDate` support (sharing a single `resolveAxisEndDate` helper) to scale x-coordinates through today, compute horizontal carry-forward line coordinates when the latest reading precedes today, and align bowel dots across the extended span.
- Updated `DashboardScreen`, `WeightTrendCard`, `ScaleWeightTrendSheet`, and `TrendDetailSections` to pass `todayDate`, reuse `computeTrendChartGeometry` without duplicated chart math, render the dotted carry-forward trend line via shared `CarryForwardLineSvg` and `CarryForwardLegendSwatch`, highlight today's x-axis label, and annotate carry-forward accessibility labels.
- Added unit tests in `apps/mobile/src/features/dashboard/trendDetails.test.ts` covering carry-forward geometry, no-op equal/earlier dates, and extended bowel strip dot alignment.
