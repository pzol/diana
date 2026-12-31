---
id: 0172-mobile-activity-today-hero-and-details-drawer
title: Dashboard Activity Today hero tile and averages/daily-log details drawer
status: release
build: 75
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, dashboard, activity, health, ux]
---

# Dashboard Activity Today hero tile and averages/daily-log details drawer

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md)

## Brief

### Why

- **Today's steps and active burn are buried as tiny subtitles.** On the Dashboard `ActivityCard`, today's live activity values currently sit in small muted captions beneath the 7d/30d/90d average KPIs, making it hard to glance at how active you have been today.
- **Showing averages inline crowds the card without offering per-day detail.** Two average KPI tiles take up prime space above the chart while still hiding the multi-window comparison (`7D` vs `30D` vs `90D`) and exact daily numbers behind a small bar/line chart.

### What

Replace the two inline average KPI tiles on `ActivityCard` with a single full-width, tappable **Today** hero tile, and move the multi-window averages and scrollable daily log into a bottom drawer (`Sheet`) opened by tapping the Today tile.

```text
DASHBOARD CARD:
┌──────────────────────────────────────────────────────────┐
│ Activity  [Light]                         [7D|30D|90D]   │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ ● Today                            Averages & log ›  │ │
│ │ 5 895               │  232 kcal                      │ │
│ │ Steps               │  Active Burn                   │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│  [ Steps / Active kcal dual-axis chart ]                 │
│                                                          │
│ ■ Steps (left)  ▬ Active kcal (right)  ┈ 8k Light/Mod    │
│ Health Connect · Tap Today for averages & daily data     │
└──────────────────────────────────────────────────────────┘

DRAWER (on tap Today):
┌──────────────────────────────────────────────────────────┐
│  Activity                                           [✕]  │
│  Health Connect · Light activity                         │
│                                                          │
│  ┌────────────────────────────────────────────────────┐  │
│  │ ● Today · Thu 31 Dec                  In progress  │  │
│  │ 5 895                 │  232 kcal                  │  │
│  │ Steps (+6% vs 30d)    │  Active Burn               │  │
│  └────────────────────────────────────────────────────┘  │
│                                                          │
│  AVERAGES (COMPLETE DAYS)                                │
│  [ 7D avg    ]   [ 30D avg * ]   [ 90D avg   ]           │
│  [ 6 420     ]   [ 5 564     ]   [ 6 110     ]           │
│  [ 380 kcal  ]   [ 343 kcal  ]   [ 362 kcal  ]           │
│  [ 7 days    ]   [ 30 days   ]   [ 84 days   ]           │
│                                                          │
│  DAILY LOG (30D)                                         │
│  31 Dec [Today]                    5 895      232 kcal   │
│  30 Dec                           17 210      710 kcal   │
│  29 Dec                            8 412      470 kcal   │
│  ...                                                     │
└──────────────────────────────────────────────────────────┘
```

1. **Dashboard `ActivityCard`:**
   - Remove the two inline average tiles (`Avg Steps` and `Active Burn`).
   - Render a full-width tappable **Today** hero tile above the chart showing today's steps (big `primary` metric) and today's active burn (big `fat` metric) side by side with a vertical divider, a `Today` label with live indicator dot on the left, and an `Averages & log ›` affordance on the right.
   - Keep the existing `7D | 30D | 90D` window switcher, dual-axis chart, legend, and source footer (updated to hint that tapping Today opens averages and daily data).
2. **Activity Details Drawer (`ActivityDetailsSheet`):**
   - Opens when tapping the Today hero tile on `ActivityCard`.
   - Uses `@/ui` `Sheet` with title `Activity` and subtitle `<Source> · <Level> activity` (or just `<Source>` when no calibration level exists).
   - **Today summary tile:** displays today's formatted date, `In progress` label, today's steps (with optional `% vs <window>d` delta when the selected window has a positive step average), and today's active burn kcal.
   - **Averages (complete days):** displays `7D`, `30D`, and `90D` average tiles side by side, each showing avg steps, avg active kcal, and complete-day count (excluding today, matching `computeActivityWindowSummary`). The active window defaults to the dashboard card's current `windowDays`; tapping any of the three tiles selects that window and updates the daily log below.
   - **Daily log:** lists days in the selected window in reverse chronological order (Today at the top with a `Today` badge, followed by complete days), showing formatted date, steps, and active burn kcal (`—` when missing).

### What it costs

No material cost. Pure mobile UI refactor reusing existing `computeActivityWindowSummary`, `calibrateActivityLevel`, and `@/ui` `Sheet` primitives; no API, schema, or sync changes.

## Requirements

- `ActivityCard` hides the two inline average tiles (`Avg Steps` and `Active Burn`) and renders a single full-width tappable **Today** hero tile above the dual-axis chart showing today's steps (`primary`, tabular) and today's active burn kcal (`fat`, tabular) side by side with a vertical divider, live indicator dot, and `Averages & log ›` affordance.
- Missing today values render as `—` (never `0` or `NaN`), and the footer hints that tapping Today opens averages and daily data.
- Tapping the Today hero tile opens `ActivityDetailsSheet` (`@/ui` `Sheet`, `variant="bottom"`) with title `Activity` and subtitle `<Source> · <Level> activity` (or `<Source>` when calibration is unavailable).
- `ActivityDetailsSheet` displays:
  - A **Today** hero tile with formatted weekday/date (`formatWeekdayShortDate`), `In progress` label, today's steps with optional signed integer `% vs <window>d` delta when both today's steps and the selected window's `avgSteps > 0` are present, and today's active burn kcal.
  - **Averages (complete days)**: `7D`, `30D`, and `90D` tiles side by side showing average steps, average active kcal, and recorded complete-day count (excluding today, matching `computeActivityWindowSummary`). The selected window initializes from the dashboard card's active `windowDays` when opened and switches on tap.
  - **Daily log (<window>D)**: reverse-chronological rows for the selected window (Today pinned first with a `Today` badge, followed by days that have recorded steps or active kcal, or a clean empty state when none exist).
- Pure derivations live in `activityDetails.ts` with unit tests covering multi-window summaries, percentage deltas (positive, negative, zero, missing), and daily-log ordering/filtering.

## Implementation plan

- [x] **Slice 1 — Activity details derivation helpers & unit tests**
  - Files: `apps/mobile/src/features/dashboard/activityDetails.ts`, `apps/mobile/src/features/dashboard/activityDetails.test.ts`
  - Interfaces: `ACTIVITY_WINDOWS`, `ActivityWindowAverage`, `formatStepsOrDash`, `formatActiveKcalOrDash`, `buildActivityWindowAverages(entries, todayKey)`, `computeTodayVsAvgPct(todayValue, avgValue)`, `buildActivityDailyLog(summary)`
- [x] **Slice 2 — `ActivityTodayMetrics`, `ActivityDetailsSheet` bottom drawer, and `ActivityCard` Today hero refactor**
  - Files: `apps/mobile/src/features/dashboard/ActivityTodayMetrics.tsx`, `apps/mobile/src/features/dashboard/ActivityDetailsSheet.tsx`, `apps/mobile/src/features/dashboard/ActivityCard.tsx`
  - Interfaces: `ActivityTodayMetrics(...)`, `ActivityDetailsSheet({ visible, onClose, entries, todayKey, initialWindowDays, sourceLabel, activityLevelLabel })`, updated `ActivityCard({ entries, todayKey })`

## Shipped

- Replaced the two inline average KPI tiles on Dashboard `ActivityCard` with a single full-width tappable **Today** hero tile showing today's steps and active burn side by side with a live indicator dot and `Averages & log ›` cue, and updated the source footer hint.
- Added shared `ActivityTodayMetrics` component with single-line auto-fitting typography (`numberOfLines={1} adjustsFontSizeToFit`) for narrow widths and large font scales.
- Added `ActivityDetailsSheet` bottom drawer opened by tapping Today, displaying today's live steps (with optional signed `% vs <window>d` delta) and active burn, interactive `7D` / `30D` / `90D` complete-day average tiles (defaulting to the dashboard card's active window), and a reverse-chronological daily log with accessible row labels and an empty state when no earlier days are recorded.
- Added pure helper derivations and 10 unit tests in `activityDetails.ts` and `activityDetails.test.ts`.
