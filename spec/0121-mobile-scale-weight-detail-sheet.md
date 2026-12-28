---
id: 0121-mobile-scale-weight-detail-sheet
title: Scale weight detail popout sheet on Dashboard
status: spec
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
- **Range chart card (`30D` / `90D` / `ALL`, default `30D`):**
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
