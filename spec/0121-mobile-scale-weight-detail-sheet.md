---
id: 0121-mobile-scale-weight-detail-sheet
title: Scale weight detail popout sheet on Dashboard
status: release
build: 58
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, dashboard, weight, trend, ux]
---

# Scale weight detail popout sheet on Dashboard

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Scale weight lacks the detail popout that Body Fat % already has.** On the Dashboard `Weight & Trend` card, `BODY FAT %` is interactive (`↗`) and opens `BodyFatTrendSheet` with a full `30D / 90D / ALL` graph, whereas `SCALE WEIGHT` is a static tile.
- **The inline weight chart is capped to the last 30 readings with no range switching or per-day history.** Users cannot inspect 90-day or all-time weight trajectories, see min/max/average over a window, or review individual recent weigh-ins without leaving the Dashboard.
- **Jumping to manual weight logging or Health sync from the card is not discoverable.** Adding a direct action inside the scale weight popout mirrors `BodyFatTrendSheet` and keeps weight management one tap away.

### What

Make the `SCALE WEIGHT` tile on `WeightTrendCard` interactive so tapping it opens a bottom `ScaleWeightTrendSheet` matching `BodyFatTrendSheet`'s visual language and interaction model.

#### 1. Interactive `SCALE WEIGHT` tile (`WeightTrendCard`)

- Wrap the `SCALE WEIGHT` stat tile in `Tappable` with the same interactive border (`statTileInteractive`) and top-right `↗` indicator used by `BODY FAT %`:

```text
┌──────────────────────────────┐  ┌──────────────────────────────┐
│ SCALE WEIGHT               ↗ │  │ 7D TREND (EMA)               │
│ 85.1 kg                      │  │ 85.6 kg                      │
│ 28 Dec                       │  │ 28 readings                  │
└──────────────────────────────┘  └──────────────────────────────┘
```

- Tapping the tile opens `ScaleWeightTrendSheet`.

#### 2. Scale Weight Detail Popout (`ScaleWeightTrendSheet`)

Uses `@/ui` `Sheet` (`variant="bottom"`) and `themedStyles((c) => ...)` with no hard-coded hex colors:

```text
Scale Weight Over Time
28 readings · Health Connect & Manual
──────────────────────────────────────────────────────────
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│ CURRENT      │  │ 7D TREND     │  │ 7D DELTA     │
│ 85.1 kg      │  │ 85.6 kg      │  │ -0.3 kg      │
│ 28 Dec       │  │ EMA smoothed │  │ vs ~7d ago   │
└──────────────┘  └──────────────┘  └──────────────┘

┌────────────────────────────────────────────────────────┐
│ [30D]  90D  ALL                                        │
│                                                        │
│ 88.7 · · · · · · · · · · · · · · · · · · · · · · · · · │
│      ───●───●───●───●───●───●───●                      │
│ 85.0 · · · · · · · · · · · · · · · · · · · · · · · · · │
│      22 Nov                                     28 Dec │
│ ── 7d Trend (EMA)   ● Scale reading                    │
│ ────────────────────────────────────────────────────── │
│ Low 85.0 kg  ·  High 88.7 kg  ·  Avg 86.4 kg  ·  -3.6  │
└────────────────────────────────────────────────────────┘

RECENT WEIGH-INS
  28 Dec   85.1 kg   -0.2 kg   Health Connect
  27 Dec   85.3 kg   +0.1 kg   Health Connect
  26 Dec   85.2 kg   -0.3 kg   Manual
  ... (up to 10 most recent in selected range)

[ Manage Weight & Health Sync ]
```

- **Header:** Title `"Scale Weight Over Time"`, subtitle with total reading count (`N reading(s)`).
- **Top summary row (3 tiles):**
  - `CURRENT`: latest scale weight (`tabular`) and short date.
  - `7D TREND`: latest 7-day EMA trend weight (`primary`, `tabular`) and `"EMA smoothed"`.
  - `7D DELTA`: 7-day trend delta (`formatSignedKg`, color-coded matching `WeightTrendCard`) and `"vs ~7d ago"` (or `"Need ~7d span"` when `null`).
- **Range chart card (`7D` / `30D` / `90D` / `ALL`, default `30D`):**
  - Filters `trend.points` to readings within `range` days of the latest reading (`daysBetweenDateKeys(pt.date, latestDate) <= range`), or all points for `ALL`.
  - Renders the SVG chart (`CHART_HEIGHT = 172`) with dashed min/max grid lines, `kg` axis labels, scale-reading dots (`c.textSubtle`), 7d EMA trend line (`c.primary`), highlighted latest trend dot, date labels, and legend.
  - When fewer than 2 readings exist in the selected range, shows a concise empty-chart hint (`"Need at least 2 scale weight readings on different days to plot a trend line."`).
  - **Window stats strip** (when `>= 1` point in range): displays `Low`, `High`, `Avg` (mean of scale weights in the selected range, rounded to 1 decimal), and `Change` (`last.scaleWeightKg - first.scaleWeightKg` when `>= 2` points, else `—`).
- **Recent weigh-ins list:**
  - Lists up to the 10 most recent readings in the selected range in reverse-chronological order (newest first).
  - Each row shows short date, scale weight (`tabular`), signed delta against the immediately preceding reading in the full sorted series (`formatSignedKg`, or `—` for the earliest reading), and platform-aware source label (`Apple Health` on iOS / `Health Connect` on Android for `health-connect`, `Manual` for `manual`).
- **Manage button:** Secondary `Button` (`"Manage Weight & Health Sync"`) that closes the sheet and calls `onPressManage` (same navigation to `/settings/weight`).
- **Idle performance:** Skips trend and window calculations while `visible === false`.

#### Worked Example

- Suppose the user has 4 readings in the `30D` window:
  - `2026-12-20`: `86.0 kg` (`health-connect`)
  - `2026-12-22`: `85.6 kg` (`health-connect`)
  - `2026-12-26`: `85.3 kg` (`manual`)
  - `2026-12-28`: `85.1 kg` (`health-connect`)
- Window stats (`30D`):
  - `Low`: `85.1 kg`, `High`: `86.0 kg`, `Avg`: `(86.0 + 85.6 + 85.3 + 85.1) / 4 = 85.5 kg`, `Change`: `85.1 - 86.0 = -0.9 kg`.
- Recent weigh-ins rows (newest first):
  - `28 Dec` · `85.1 kg` · `-0.2 kg` · `Health Connect` (or `Apple Health` on iOS)
  - `26 Dec` · `85.3 kg` · `-0.3 kg` · `Manual`
  - `22 Dec` · `85.6 kg` · `-0.4 kg` · `Health Connect`
  - `20 Dec` · `86.0 kg` · `—` · `Health Connect`

### What it costs

- **No material cost.** Purely client-side UI in `apps/mobile` reusing `computeWeightTrend`, `@/ui` `Sheet`, and existing `weightEntries` state. No schema, API, sync, or native dependency changes.

## Requirements

- **Pure trend detail helpers (`apps/mobile/src/features/dashboard/trendDetails.ts`):**
  - Free of React Native imports so `tsx --test` runs directly in Node.
  - `TrendRangeDays = 7 | 30 | 90 | 0` and `TREND_RANGE_OPTIONS` (`7D`, `30D`, `90D`, `ALL`).
  - `filterTrendPointsByRange(points, range)` filters sorted trend points (`{ date: DateKey }`) to those within `range` calendar days of the latest point (`daysBetweenDateKeys(pt.date, latestDate) <= range`), or returns all points when `range === 0` or `points.length <= 1`.
  - `computeTrendWindowStats(points, roundDelta)` returns `null` when `points` is empty; otherwise returns `low`, `high`, `avg` (rounded to 0.1), and `change` (`last - first` when `points.length >= 2`, else `null`).
  - `buildRecentTrendHistory(allPoints, rangePoints, roundDelta, limit = 10)` returns up to `limit` newest-first items from `rangePoints`, computing `deltaFromPrev` against each item's immediately preceding reading in `allPoints` (so the oldest reading in a window still shows its true delta if an earlier reading exists, and the earliest reading overall has `deltaFromPrev: null`).
  - `computeTrendChartGeometry(...)` computes SVG coordinates, trend path, axis bounds/labels, and bottom-axis visibility for both detail sheets.
  - `formatWeightSourceLabel(source, isIos)` returns `"Apple Health"` / `"Health Connect"` for `"health-connect"` and `"Manual"` for `"manual"`, and `getSignedDeltaColor(delta)` maps signed deltas to semantic color tokens.
  - Unit tests in `trendDetails.test.ts` and `formatters.test.ts` cover range filtering (`7D`, `30D`, `90D`, `ALL`, empty/single-point), window stats, recent history ordering, limit truncation, cross-window previous-reading deltas, chart geometry, delta colors, source labels, `formatSignedKg`, and `formatSignedPct`.
- **Shared detail sections (`apps/mobile/src/features/dashboard/TrendDetailSections.tsx`):**
  - `TrendRangeCard` renders the `7D / 30D / 90D / ALL` switcher, accessible `172px` SVG chart, legend, empty-chart hint, and `Low / High / Avg / Change` window stats strip.
  - `TrendHistoryCard` renders up to 10 newest-first readings with proportional `flex` columns for date, value, delta, and source.
- **`ScaleWeightTrendSheet` (`apps/mobile/src/features/dashboard/ScaleWeightTrendSheet.tsx`):**
  - Uses `@/ui` `Sheet` (`variant="bottom"`), `Button`, `Text`, `themedStyles((c) => ...)` (no hard-coded hex colors), `TrendRangeCard`, and `TrendHistoryCard`.
  - Skips computing trend and window derivations while `visible === false` and returns `null` when no valid readings exist.
  - Displays header `"Scale Weight Over Time"` and reading-count subtitle, 3 summary tiles (`CURRENT`, `7D TREND`, `7D DELTA`), `7D / 30D / 90D / ALL` range chart + window stats, `RECENT WEIGH-INS` table, and `"Manage Weight & Health Sync"` secondary button that closes the sheet and invokes `onPressManage`.
- **`WeightTrendCard` & `BodyFatTrendSheet` parity integration:**
  - `SCALE WEIGHT` tile on `WeightTrendCard` is wrapped in `Tappable` with `[st.statTile, st.statTileInteractive]`, an accessible label announcing the latest scale weight and date, and top-right `↗` indicator matching `BODY FAT %`; pressing it opens `ScaleWeightTrendSheet`.
  - `BodyFatTrendSheet` shares `TrendRangeCard` and `TrendHistoryCard` for matching layout (`ScrollView`, `7D / 30D / 90D / ALL`, `Low / High / Avg / Change`, `RECENT READINGS` table, and `"Manage Weight & Health Sync"` button) while preserving its `MUSCLE / LEAN BODY MASS` card and reachable empty state.

## Implementation plan

- [x] **Slice 1 — Shared trend window stats, history, chart geometry, and range-filter helpers with unit tests.**
  - **Files:** `apps/mobile/src/features/dashboard/trendDetails.ts`, `apps/mobile/src/features/dashboard/trendDetails.test.ts`, `apps/mobile/src/features/dashboard/formatters.ts`, `apps/mobile/src/features/dashboard/formatters.test.ts`
  - **Interfaces:** `TrendRangeDays`, `TREND_RANGE_OPTIONS`, `TrendSeriesPoint`, `TrendWindowStats`, `TrendHistoryItem`, `filterTrendPointsByRange`, `computeTrendWindowStats`, `buildRecentTrendHistory`, `computeTrendChartGeometry`, `getSignedDeltaColor`, `formatWeightSourceLabel`, `formatSignedPct`
- [x] **Slice 2 — Shared `TrendDetailSections`, `ScaleWeightTrendSheet`, `WeightTrendCard` interactive `SCALE WEIGHT` tile, and `BodyFatTrendSheet` layout parity.**
  - **Files:** `apps/mobile/src/features/dashboard/TrendDetailSections.tsx`, `apps/mobile/src/features/dashboard/ScaleWeightTrendSheet.tsx`, `apps/mobile/src/features/dashboard/WeightTrendCard.tsx`, `apps/mobile/src/features/dashboard/BodyFatTrendSheet.tsx`
  - **Interfaces:** `TrendRangeCard`, `TrendHistoryCard`, `ScaleWeightTrendSheet` props (`visible`, `onClose`, `weightEntries`, `onPressManage`)

## Shipped

- Made the `SCALE WEIGHT` tile on `WeightTrendCard` interactive (`Tappable` with bordered interactive styling, `↗` indicator, and an accessible label announcing weight and date) to open `ScaleWeightTrendSheet`.
- Built `ScaleWeightTrendSheet` with `CURRENT`, `7D TREND`, and `7D DELTA` summary tiles, a `7D / 30D / 90D / ALL` trend chart, a `LOW / HIGH / AVG / CHANGE` window summary strip, a newest-first `RECENT WEIGH-INS` table (up to 10 readings with cross-window previous-reading deltas and platform-aware source labels), and a `"Manage Weight & Health Sync"` button.
- Extracted shared pure helpers in `trendDetails.ts` (`filterTrendPointsByRange`, `computeTrendWindowStats`, `buildRecentTrendHistory`, `computeTrendChartGeometry`, `getSignedDeltaColor`, `formatWeightSourceLabel`), `formatSignedPct` in `formatters.ts`, and shared UI sections in `TrendDetailSections.tsx` (`TrendRangeCard`, `TrendHistoryCard`), bringing `BodyFatTrendSheet` to the exact same `7D / 30D / 90D / ALL` chart, window summary, recent readings table, and manage-button layout while preserving its lean body mass card and empty state.
- Added 24 unit tests across `trendDetails.test.ts` and `formatters.test.ts` covering range boundaries, window stats, cross-window deltas, chart geometry, semantic delta colors, source labels, and signed kg/% formatting.
