---
id: 0139-mobile-bowel-detail-drawer-and-backdating
title: Bowel detail drawer (tap to edit/delete) and past-date logging
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, dashboard, bowel, history, ux]
---

# Bowel detail drawer (tap to edit/delete) and past-date logging

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0121-mobile-scale-weight-detail-sheet.md](./0121-mobile-scale-weight-detail-sheet.md), [0134-mobile-bowel-tracking.md](./0134-mobile-bowel-tracking.md)

## Brief

### Why

- **Logging bowel movements for past dates is currently awkward.** `BowelLogSheet` displays the date as a read-only subtitle with no way to change it, and `+ Log` on `BowelTrendCard` always defaults to today. Backdating an entry requires navigating away to the Food Log timeline, switching to that past day, and tapping `+ Bowel`.
- **The Bowel card lacks a Scale Weight–style detail drawer for browsing and managing entries.** `ScaleWeightTrendSheet` gives users a dedicated bottom sheet with summary tiles, a `7D / 30D / 90D / ALL` range chart, window stats, and a newest-first history list. On `BowelTrendCard`, the `Total / Avg` tile is static, so reviewing, editing, or deleting individual recent entries across longer windows requires hunting through individual chart bars or the calendar heatmap.

### What

Add **past-date selection** directly inside `BowelLogSheet` (and contextual past-day `+ Log` triggers), and add an interactive **`BowelDetailSheet`** bottom drawer modeled on `ScaleWeightTrendSheet` where users can inspect bowel history across `7D / 30D / 90D / ALL`, **tap any entry to edit**, **delete entries inline**, and **log new entries for today or past dates**.

#### 1. Past-Date Picker in `BowelLogSheet` (`apps/mobile`)

- Add a compact, tactile date selector inside `BowelLogSheet` (available in both **create** and **edit** modes):
  - **Day stepper:** `‹` previous day · `Tue, 29 Dec 2026` · `›` next day (next-day button disabled once at `todayDate` so future dates cannot be logged).
  - **Quick-pick pills:** `Today`, `Yesterday`, `2d ago` (highlighting the active pill when it matches).
  - When editing an existing entry, changing the date updates `entry.date` via `foodLogActions.updateBowelEntry`.
- **Contextual past-day `+ Log` buttons:**
  - `BowelTrendCard` day inspector: add a compact `+ Log` button next to the selected date header so tapping any past bar on the chart lets you log directly for that date.
  - `BowelHeatmapSheet` selected-day bar: add a `+ Log` button alongside `Open Day >` so tapping any past day on the calendar lets you log directly for that date.

#### 2. Interactive `Total / Avg` Tile & `BowelDetailSheet` Drawer (`apps/mobile`)

- Make the `Total / Avg` stat tile on `BowelTrendCard` interactive (`Tappable` with bordered `statBoxInteractive` style and a top-right `↗` indicator, matching `SCALE WEIGHT ↗` on `WeightTrendCard`). Tapping it opens `BowelDetailSheet`, while `Ideal (3–4)` continues to open `BowelHeatmapSheet`.
- `BowelDetailSheet` uses `@/ui` `Sheet` (`variant="bottom"`), `ScrollView`, and `themedStyles((c) => ...)` with no hard-coded hex colors:

```text
Bowel Log Over Time                                    [ + Log ]
34 entries logged
───────────────────────────────────────────────────────────────
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│ TOTAL        │  │ AVG BRISTOL  │  │ IDEAL (3–4)  │
│ 34           │  │ 3.9          │  │ 74%          │
│ 26 days      │  │ Ideal        │  │ 1.1 / day    │
└──────────────┘  └──────────────┘  └──────────────┘

┌─────────────────────────────────────────────────────────────┐
│ [7D]  [30D]  90D  ALL                                       │
│                                                             │
│ 3 │       █           █                                     │
│ 2 │   █   █   █   █   █       █                             │
│ 1 │   █   █   █   █   █   █   █                             │
│   29 Nov                                             29 Dec │
│ ─────────────────────────────────────────────────────────── │
│ LOGS 24  ·  AVG/DAY 0.8  ·  AVG BRISTOL 3.9  ·  IDEAL 75%   │
└─────────────────────────────────────────────────────────────┘

RECENT ENTRIES · TAP TO EDIT
  29 Dec   08:15   ● T4 · Smooth & soft                   [🗑]
  28 Dec   19:40   ● T4 · Smooth & soft                   [🗑]
  28 Dec   07:55   ● T2 · Lumpy sausage                   [🗑]
  26 Dec   09:10   ● T6 · Mushy  •                        [🗑]
  ...

[ Log Bowel Movement ]
```

- **Top summary row (3 tiles, mirroring `ScaleWeightTrendSheet`):**
  - `TOTAL`: all-time entry count (`tabular`) and unique logged days count.
  - `AVG BRISTOL`: overall average Bristol type (`tabular`, bucket-colored) and category label (`Constipated` / `Ideal` / `Loose`), or `—` when empty.
  - `IDEAL (3–4)`: overall `%` of ideal entries (`tabular`) and average entries per logged/span day (or red-flag count when `> 0`).
- **Range chart card (`7D` / `30D` / `90D` / `ALL`, default `30D`):**
  - Segmented range switcher matching `TrendRangeCard`.
  - Daily SVG bar chart colored by Bristol bucket (`1–2` warning, `3–4` success, `5–7` danger) with red-flag dots and start/end date labels.
  - Window stats strip: `LOGS`, `AVG / DAY`, `AVG BRISTOL`, `IDEAL %`.
- **Recent entries list (`RECENT ENTRIES`):**
  - Lists individual bowel entries within the selected range in reverse-chronological order (newest first), showing short date, `HH:MM` time, color-coded Bristol dot + type/label, optional subtle red-flag dot / note indicator, and an inline delete (`trash`) button.
  - **Tap any row:** opens `BowelLogSheet` in edit mode for that entry (with date stepper, time stepper, Bristol picker, optional details, and Delete button).
  - **Tap inline delete (`trash`):** deletes the entry immediately (propagating the `"bowel_entry"` delete tombstone to sync) and shows an inline `Deleted · Undo` banner inside the drawer so accidental deletions can be restored in 1 tap.
- **Log button & empty state:**
  - Includes a `+ Log` action in the header and a bottom `Button` (`"Log Bowel Movement"`) that opens `BowelLogSheet` with date selection enabled — reachable even when zero entries exist.
- **Idle performance:** Skips range/window/history calculations while `visible === false`.

### What it costs

- **JS/TS-only mobile change:** Touches only `apps/mobile/src/features/bowel/` (`BowelLogSheet.tsx`), `apps/mobile/src/features/dashboard/` (new `BowelDetailSheet.tsx` + pure helpers/unit tests, `BowelTrendCard.tsx`, `BowelHeatmapSheet.tsx`).
- **Zero native, API, contract, or sync overhead:** No `expo prebuild`, no new npm dependencies, no `packages/contracts` schema changes, no `apps/api` routes, and no sync payload changes (reuses existing `BowelEntry`, `logBowelEntry`, `updateBowelEntry`, and `deleteBowelEntry`).

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
