---
id: 0106-mobile-health-steps-activity-calibration
title: Read daily steps from Health Connect & Apple Health to calibrate Activity Level
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, health-connect, healthkit, goals, tdee]
---

# Read daily steps from Health Connect & Apple Health to calibrate Activity Level

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md)

## Brief

### Why

- **Users guess their Activity Level even though their phone already tracks daily steps.** On **Goal Plan & Macros**, picking between `Sedentary`, `Light`, `Moderate`, and `Active` shifts estimated maintenance by 200–650 kcal/day, yet users have to mentally recall their recent step average from another app.
- **Weight already has a one-tap Health shortcut, while Activity Level does not.** Users who connect Health Connect or Apple Health get a `Use 85.9 kg (Health Connect)` shortcut for Current Weight, but still configure Activity Level manually without seeing their actual recent movement.
- **Early maintenance estimates need a realistic prior before Dynamic TDEE converges.** Until a user logs enough days of food intake and weigh-ins for Dynamic TDEE to take over, a step-calibrated Activity Level produces a much closer starting calorie target.

### What

- **Read daily step totals from Health Connect (Android) and Apple Health (iOS):**
  - Extend the `DianaHealthConnect` native module with `readDailyStepTotals(days)` and a `readSteps` boolean on `HealthConnectPermissions`.
  - Android: add `android.permission.health.READ_STEPS` in `withHealthConnect.js` and aggregate `StepsRecord.COUNT_TOTAL` by local calendar day (`aggregateGroupByPeriod` with 1-day periods) so multiple sources (phone + watch) are deduplicated by Health Connect rather than double-counted.
  - iOS: add `HKQuantityTypeIdentifier.stepCount` to HealthKit read types, update `NSHealthShareUsageDescription` to mention daily step count, and query daily cumulative sums with `HKStatisticsCollectionQuery` (anchored to local midnight) so Apple Health deduplicates iPhone + Apple Watch steps.
  - Step permission is strictly optional: if `readSteps` is denied or unavailable, existing weight and body-composition sync continues to work without error.

- **Pure 14-day step calibration helper in `@diana/contracts`:**
  - Considers the **14 complete calendar days** prior to `todayKey` (`[today - 14d, today - 1d]`), excluding today's in-progress total.
  - Filters to days with `steps > 0` (so days when the phone/watch wasn't worn do not distort the average) and requires at least **5** recorded days to produce a calibration.
  - Computes `averageDailySteps = Math.round(sum / recordedDays)` and maps it to `ActivityLevel` using the same cutoffs displayed on the Activity Level selector:
    - `< 5 000` → `sedentary`
    - `5 000–7 999` → `light`
    - `8 000–11 999` → `moderate`
    - `>= 12 000` → `active`
  - Worked example: 12 recorded days in the last 14 complete days totaling `83 040` steps → `averageDailySteps = 6 920` → suggested `ActivityLevel = "light"`.

- **One-tap calibration chip on Goal Plan & Macros (`GoalPlanScreen.tsx`):**
  - Directly below the **Activity Level** segmented control, when a valid 14-day step calibration is available, show a compact chip mirroring the weight shortcut:

```text
Activity Level                                5 000–8 000 steps/day
┌──────────────┬──────────────┬──────────────┬──────────────┐
│  Sedentary   │    Light     │   Moderate   │    Active    │
│     <5k      │    5–8k      │    8–12k     │     12k+     │
└──────────────┴──────────────┴──────────────┴──────────────┘
  [ 👟 Use Light · avg 6 920 steps/day (12d · Health Connect) ]
```

  - Tapping the chip selects the suggested `ActivityLevel` and marks the form dirty so the user can review the updated calorie preview before pressing **Apply Goal & Macro Targets**.
  - When the suggested level is already selected, display the chip as an informational pill (`Matches Light · avg 6 920 steps/day (12d · Health Connect)`) so the user can still see the underlying average.
  - Never silently overwrites a saved `GoalPlan` or overrides Dynamic TDEE's intake-vs-weight-trend calculation once enough food & weigh-in days are logged.

- **Health Settings visibility (`Weight & Health Connect` subscreen):**
  - Request step-read permission alongside existing Health permissions on connect / re-authorize, and show the latest 14-day daily step average in the Health status summary when available.

### What it costs

- **Native rebuild required:** Adding `android.permission.health.READ_STEPS`, updating `NSHealthShareUsageDescription`, and extending `DianaHealthConnect` (Kotlin + Swift) requires `expo prebuild` and a new Android APK / iOS TestFlight build.
- **Re-authorization for existing Health users:** Users who already connected Health Connect or Apple Health will not have `readSteps` granted until they tap reconnect / grant permission in system Health settings; weight and body-composition sync must stay unaffected if they skip it.
- **No backend or sync cost:** Step totals are read on device (and optionally cached in local state) without changing the sync API, SQLite schema, or cloud storage.

## Requirements

_To be filled in during Stage 2 (`build`)._

## Implementation plan

_To be filled in during Stage 2 (`build`)._

## Shipped

_To be filled in during Stage 4 (`built`)._
