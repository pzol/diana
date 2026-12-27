---
id: 0103-mobile-macro-compliance-exclude-today
title: Show 7d + today on Macro Compliance while excluding today from compliance
status: release
build: 40
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, dashboard, analytics, macro-compliance]
---

# Show 7d + today on Macro Compliance while excluding today from compliance

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Today is an incomplete day.** Mid-day intake (for example, 532 kcal at 10:11 AM) is well below daily macro targets, so counting today inside the 7-day compliance window artificially tanks the compliance score, per-macro hit ratios, and 7-day averages.
- **Users still want to see today's progress in context.** Removing today from the chart altogether would lose the quick visual comparison of today's P/F/C bars against the past week and target bands.

### What

- **Exclude today from compliance calculations:** On the Dashboard's Macro Compliance card (`WeeklyMacrosChart`), compute compliance (`computeMacroCompliance`) over the completed `windowDays` ending yesterday (`shiftDateKey(endDateKey, -1)`), so today's in-progress intake never affects `loggedDays`, averages, per-macro hit counts/percentages, or the overall `% on target` badge.
- **Show `7d + today` (8 bars) in the 7d view:** Render the 7 completed days (yesterday back 7 days) plus today as an 8th bar on the right, keeping the bottom date strip tappable for all 8 days and the inspector able to view and open today in the Food Log.
- **Keep 30d and 90d consistent:** Exclude today from compliance in 30d and 90d as well (evaluating the 30 or 90 completed days ending yesterday); in 30d also show today as an extra in-progress bar on the right (31 bars, excluded from the 7d EMA and compliance stats), while 90d continues to show weekly averages over the 90 completed days.
- **Visually distinguish today as in-progress / not counted:** Style today's bar as an in-progress bar (no out-of-band miss dot, subtle dashed/in-progress styling) and show an explicit indicator in the day inspector (`TODAY` + `NOT COUNTED` pill) and card subtitle (`Last 7d + today · X/7 days logged`) so it is immediately clear why today does not change the compliance score.

### What it costs

- Minimal complexity: pure date-window adjustment in `WeeklyMacrosChart` and `weeklyMacrosMath.ts` with unit tests, keeping `computeMacroCompliance` in `@diana/contracts` backward-compatible with its inclusive `endDateKey` contract.
- The 7d bottom date strip holds 8 columns instead of 7, which fits cleanly on mobile widths with the existing flex layout and 3-letter weekday + day number labels.
- No schema, sync, API, or native-module changes.

## Requirements

- **Compliance excludes today (`endDateKey`):**
  - `WeeklyMacrosChart` computes `computeMacroCompliance` with `complianceEndDateKey = shiftDateKey(endDateKey, -1)` for all three windows (`7d`, `30d`, `90d`).
  - Today's logged entries (whether partial, complete, or empty) never change `loggedDays`, per-macro `avg`, per-macro `compliantDays` / `compliancePct`, or the overall P/F/C `% on target` pill.
- **Visible series (`7d + today`, `30d + today`, `90d`):**
  - In `7d` mode, the chart displays 8 daily bars: the 7 completed days ending yesterday followed by today on the right, with an 8-column tappable bottom date strip.
  - In `30d` mode, the chart displays 31 daily bars: the 30 completed days ending yesterday followed by today on the right; the 7-day EMA overlay uses only completed compliance-counted days (today carries forward without pulling the EMA down).
  - In `90d` mode, the chart displays weekly buckets over the 90 completed days ending yesterday (excluding today).
- **In-progress styling & inspector:**
  - Today's slot carries its real eaten `kcal`, `protein`, `fat`, and `carbs` totals so its bar height and stacked `%` split reflect today's actual intake so far, while its compliance status is `"empty"` (excluded from compliance) so it never shows an out-of-band miss dot or ✓ compliance checkmarks.
  - In `Rows` mode, today's bar renders with the macro's color in a dashed in-progress style (`strokeDasharray="2,2"`), visually distinct from both completed bars and excluded past partial/fasting bars.
  - In the day inspector, selecting today displays `TODAY` and `NOT COUNTED` pills, today's live kcal and P/F/C grams, and remains tappable to open today in the Food Log.
  - Card subtitle reads `Last 7d + today · X/7 days logged` for `7d`, `Last 30d + today · X/30 days logged` for `30d`, and `Last 90d · X/90 days logged (weekly avg)` for `90d`.
- **Default selection:**
  - Defaults to the most recent completed logged day (falling back to the last slot when no completed days are logged).
- **Backward compatibility:**
  - `computeMacroCompliance` in `@diana/contracts` keeps its existing inclusive `endDateKey` signature and behavior.

## Implementation plan

- [x] **Slice 1: Pure window-math helpers and unit tests**
  - **Files:** `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts`, `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts`
  - **Interfaces:** Add `resolveMacroWindowConfig(todayKey, windowDays)` returning `{ complianceEndDateKey, seriesEndDateKey, seriesWindowDays, includesToday }` and test `7d` (8 days, compliance ends yesterday), `30d` (31 days, compliance ends yesterday), `90d` (90 days ending yesterday), plus verify today is excluded from compliance and EMA.
- [x] **Slice 2: Update `WeeklyMacrosChart` to render `7d + today` (and `30d + today`) with today excluded from compliance**
  - **Files:** `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`
  - **Interfaces:** Wire `resolveMacroWindowConfig` into `WeeklyMacrosChart`, mark the today slot with `isToday: true` and `hasData: false` (status `"empty"`), render dashed macro-colored in-progress bar styling for today in `Rows` mode, show `TODAY` + `NOT COUNTED` in the inspector and updated subtitle, and render all 8 day cells in the `7d` bottom date strip.

## Shipped

- Added `resolveMacroWindowConfig` in `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts` so compliance always evaluates the completed `windowDays` ending yesterday (`shiftDateKey(todayKey, -1)`), while the chart renders `7d + today` (8 bars), `30d + today` (31 bars), and `90d` (90 completed days).
- Updated `WeeklyMacrosChart` (`apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`) to exclude today from compliance counts, macro averages, overall `% on target`, and the 30d EMA overlay; render today as a dashed macro-colored in-progress bar with no miss dot; show `TODAY` + `NOT COUNTED` pills with wrap-safe header layout and clean screen-reader labels in the inspector; and display all 8 tappable days in the `7d` bottom date strip.
- Added unit tests in `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts` verifying `7d + today`, `30d + today` (including 7d EMA carry-forward across today), and `90d` date alignment and compliance exclusion.
