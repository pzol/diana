---
id: 0106-mobile-health-steps-activity-calibration
title: Health steps & active calories for Dashboard Activity panel and Goal Plan calibration
status: release
build: 46
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, health-connect, healthkit, dashboard, goals, tdee]
---

# Health steps & active calories for Dashboard Activity panel and Goal Plan calibration

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md)

## Brief

### Why

- **Users guess their Activity Level even though their phone already tracks daily steps and active burn.** On **Goal Plan & Macros**, picking between `Sedentary`, `Light`, `Moderate`, and `Active` shifts estimated maintenance by 200–650 kcal/day, yet users have to recall their recent movement from another app.
- **Weight already has a one-tap Health shortcut and Dashboard trend card, while Activity has neither.** Users who connect Health Connect or Apple Health can see weight trends on the Dashboard and tap `Use 85.9 kg (Health Connect)` in Goal Plan, but have no visibility into daily steps or active calories inside Diana.
- **Steps alone undercount non-step workouts.** Lifting, cycling, rowing, or swimming burn meaningful active energy without adding many steps, so combining steps with active calories gives a much better calibration prior before Dynamic TDEE converges.

### What

- **Read daily steps and active calories from Health Connect (Android) and Apple Health (iOS):**
  - Extend the `DianaHealthConnect` native module with `readDailyStepTotals(days)` and `readDailyActiveCalories(days)` (defaulting to `90` days to power the Dashboard `7D / 30D / 90D` ranges), plus `readSteps` and `readActiveCalories` booleans on `HealthConnectPermissions`.
  - Android: add `android.permission.health.READ_STEPS` and `android.permission.health.READ_ACTIVE_CALORIES_BURNED` in `withHealthConnect.js`; aggregate `StepsRecord.COUNT_TOTAL` and `ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL` by local calendar day (`aggregateGroupByPeriod` with 1-day periods) so phone + watch sources are deduplicated by Health Connect.
  - iOS: add `HKQuantityTypeIdentifier.stepCount` and `HKQuantityTypeIdentifier.activeEnergyBurned` to HealthKit read types, update `NSHealthShareUsageDescription` to mention daily steps and active energy, and query daily cumulative sums with `HKStatisticsCollectionQuery` (anchored to local midnight) so Apple Health deduplicates iPhone + Apple Watch data.
  - Both permissions are strictly optional: if either or both are denied/unavailable, existing weight and body-composition sync continues unchanged, and calibration gracefully falls back to steps-only or active-calories-only when only one is granted.

- **Pure step + active-calorie calibration helper in `@diana/contracts`:**
  - Considers the **14 complete calendar days** prior to `todayKey` (`[today - 14d, today - 1d]`), excluding today's in-progress totals.
  - For each metric (steps, active kcal), filters to days with `> 0` and requires at least **5** recorded days in the 14-day window to produce a metric average (`Math.round(sum / recordedDays)`).
  - Maps each available average to an `ActivityLevel`:
    - **Steps:** `< 5 000` → `sedentary`, `5 000–7 999` → `light`, `8 000–11 999` → `moderate`, `>= 12 000` → `active`.
    - **Active burn:** `< 300` → `sedentary`, `300–499` → `light`, `500–749` → `moderate`, `>= 750` kcal/day → `active`.
  - **Combined suggestion:** takes the **higher** of the steps tier and active-burn tier so non-step training is not undercounted.
  - Worked examples:
    - 12 recorded days averaging `6 920` steps (`light`) and `410` active kcal (`light`) → suggested `light`.
    - 12 recorded days averaging `6 100` steps (`light`) and `580` active kcal (`moderate`) → suggested `moderate`.

- **Dashboard Activity panel (`ActivityCard.tsx` on `DashboardScreen`):**
  - Renders when Health step or active-calorie data is available (hidden cleanly when neither is synced/granted).
  - Uses the same **`7D / 30D / 90D`** range selector as **Calories & 7d EMA** and **Macro Compliance**, **defaulting to `30D`**.
  - Shows the calibrated **Activity Level** badge (`Sedentary` / `Light` / `Moderate` / `Active`), two KPI tiles (**Avg Steps** and **Active Burn** for the selected range's complete days, with today's live in-progress total shown underneath), and a combo chart:
    - **Bars (left axis):** daily steps, with today's in-progress bar visually distinguished and a dashed threshold line for the active tier boundary.
    - **Line overlay (right axis):** daily active calories (when available), with compact spaced X-axis labels on `30D` and `90D`.

- **One-tap calibration chip on Goal Plan & Macros (`GoalPlanScreen.tsx`):**
  - Directly below the **Activity Level** segmented control, when a valid 14-day calibration is available, show a compact chip mirroring the weight shortcut:

```text
Activity Level                                5 000–8 000 steps/day
┌──────────────┬──────────────┬──────────────┬──────────────┐
│  Sedentary   │    Light     │   Moderate   │    Active    │
│     <5k      │    5–8k      │    8–12k     │     12k+     │
└──────────────┴──────────────┴──────────────┴──────────────┘
  [ Use Light · 6 920 steps · 410 kcal/d (Health Connect) ]
```

  - Tapping the chip selects the suggested `ActivityLevel` and marks the form dirty so the user can review the updated calorie preview before pressing **Apply Goal & Macro Targets**.
  - When the suggested level is already selected, display the chip in a confirmed/informational state (`Matches Light · 6 920 steps · 410 kcal/d`) so the user can still see the underlying averages.
  - Never silently overwrites a saved `GoalPlan` or overrides Dynamic TDEE's intake-vs-weight-trend calculation once enough food & weigh-in days are logged.

- **Health Settings visibility (`Weight & Health Connect` subscreen):**
  - Request `readSteps` and `readActiveCalories` alongside existing Health permissions on connect / re-authorize, and surface step & active-burn status / 14-day averages in the Health summary when available.

### What it costs

- **Native rebuild required:** Adding `android.permission.health.READ_STEPS` and `READ_ACTIVE_CALORIES_BURNED`, updating `NSHealthShareUsageDescription`, and extending `DianaHealthConnect` (Kotlin + Swift) requires `expo prebuild` and a new Android APK / iOS TestFlight build.
- **Re-authorization for existing Health users:** Users who already connected Health Connect or Apple Health will not have step / active-calorie read access until they reconnect or grant permission in system Health settings; weight and body-composition sync must stay unaffected if they skip it.
- **Local-only storage:** Daily step and active-calorie totals (up to 90 days) are cached locally on device with zero backend/API or cloud-sync schema changes.
- **Android 30-day pre-grant history window:** Without Play Console's restricted `READ_HEALTH_DATA_HISTORY` permission, Android Health Connect limits initial backfill to 30 days prior to the first permission grant; the `90D` Dashboard range populates progressively beyond 30 days as days accrue on Android (iOS HealthKit reads the full 90 days immediately).

## Requirements

- **R1 — Optional Health Connect & Apple Health reads:** `DianaHealthConnect` exposes `readDailyStepTotals(days)` and `readDailyActiveCalories(days)` plus `readSteps` / `readActiveCalories` permission flags. Android aggregates `StepsRecord.COUNT_TOTAL` and `ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL` per local calendar day (`READ_STEPS`, `READ_ACTIVE_CALORIES_BURNED`); iOS aggregates `.stepCount` and `.activeEnergyBurned` per local calendar day via `HKStatisticsCollectionQuery`. Denying either permission never blocks weight or body-composition sync.
- **R2 — Pure calibration & window math:** `calibrateActivityLevel(entries, todayKey)` averages non-zero values over the last 14 complete calendar days (`[today - 14d, today - 1d]`, excluding today), requires at least 5 recorded days per metric, maps steps (`<5k`, `5–8k`, `8–12k`, `12k+`) and active kcal (`<300`, `300–499`, `500–749`, `750+`), and returns the higher tier when both are present (or the single available tier when only one metric is present).
- **R3 — Local-only 90-day activity cache:** Health sync fetches up to 90 days of daily steps and active calories in parallel with weight sync, persists them locally on device without touching cloud sync or backend schemas, and retains up to 90 days of history.
- **R4 — Dashboard Activity panel (`7D / 30D / 90D`, default `30D`):** `DashboardScreen` renders `ActivityCard` when local activity data exists, with a `7D / 30D / 90D` selector defaulting to `30D`, KPI tiles for complete-day average steps and active burn (with today's live total underneath), calibrated level badge, and an SVG combo chart (steps bars + active-kcal line overlay + distinct in-progress today bar).
- **R5 — Goal Plan one-tap calibration chip & Health settings readout:** `GoalPlanScreen` shows a one-tap chip below **Activity Level** when a 14-day calibration is available (`Use <Level> · X steps · Y kcal/d`), selecting that level without auto-applying or overriding Dynamic TDEE; `HealthConnectCard` requests the new optional permissions and displays the 14-day activity summary when available.
- **R6 — Startup missing-permissions check & popup:** On app start, when Health integration is enabled (`healthConnectEnabled === true`) and any Health permission (e.g. Steps or Active Calories) is not yet granted, Diana shows a polite one-time popup listing the missing permissions with **Add Permissions** (which launches the OS permission sheet and syncs immediately) and **Not Now** (which remembers the dismissal locally so it does not nag on every launch).

## Implementation plan

- [x] **Slice 1 — Contracts: daily activity schema, calibration & dashboard series math.** `Files`: `packages/contracts/src/schemas.ts`, `packages/contracts/src/activity.ts`, `packages/contracts/src/activity.test.ts`, `packages/contracts/src/index.ts`. `Interfaces`: `DailyActivityEntrySchema`, `DailyActivityEntry`, `calibrateActivityLevel`, `computeActivityWindowSummary`, `activityLevelFromSteps`, `activityLevelFromActiveKcal`.
- [x] **Slice 2 — Native Health Connect & Apple Health module + Expo plugin.** `Files`: `apps/mobile/plugins/withHealthConnect.js`, `apps/mobile/modules/diana-health-connect/index.ts`, `apps/mobile/modules/diana-health-connect/index.web.ts`, `apps/mobile/modules/diana-health-connect/android/src/main/java/app/diana/calories/healthconnect/DianaHealthConnectModule.kt`, `apps/mobile/modules/diana-health-connect/ios/DianaHealthConnectModule.swift`, `apps/mobile/src/lib/healthConnectState.ts`, `apps/mobile/src/lib/healthConnectState.test.ts`. `Interfaces`: `HealthConnectPermissions` (`readSteps`, `readActiveCalories`), `HealthConnectDailyStepsRecord`, `HealthConnectDailyActiveCaloriesRecord`, `readDailyStepTotals`, `readDailyActiveCalories`.
- [x] **Slice 3 — Local-only activity sync & store.** `Files`: `apps/mobile/src/lib/activitySync.ts`, `apps/mobile/src/lib/activitySync.test.ts`, `apps/mobile/src/store/activityStoreCore.ts`, `apps/mobile/src/store/activityStore.ts`, `apps/mobile/src/lib/healthConnectSync.ts`. `Interfaces`: `mapHealthConnectDailyActivity`, `mergeDailyActivityEntries`, `createActivityStore`, `useActivityStore`, `activityStoreActions`, `DEFAULT_ACTIVITY_SYNC_DAYS`.
- [x] **Slice 4 — Dashboard Activity card, Goal Plan calibration chip, Health settings summary & startup permission popup.** `Files`: `apps/mobile/src/features/dashboard/ActivityCard.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/goals/GoalPlanScreen.tsx`, `apps/mobile/src/features/settings/HealthConnectCard.tsx`, `apps/mobile/src/lib/healthConnectState.ts`, `apps/mobile/src/lib/healthConnectState.test.ts`, `apps/mobile/src/app/_layout.tsx`. `Interfaces`: `ActivityCard`, `GoalPlanScreen` calibration chip, `HealthConnectCard` 14-day activity readout, `getMissingHealthPermissionLabels`, startup missing-permissions prompt.

## Shipped

- Added `DailyActivityEntrySchema`, pure 14-day step + active-calorie calibration (`calibrateActivityLevel`, taking the higher of steps `<5k / 5–8k / 8–12k / 12k+` and active burn `<300 / 300–499 / 500–749 / 750+ kcal/day`), and `7D / 30D / 90D` window math in `packages/contracts/src/activity.ts` with 19 unit and property tests.
- Extended `DianaHealthConnect` (Kotlin + Swift) and `withHealthConnect.js` with optional `readDailyStepTotals(days)` and `readDailyActiveCalories(days)` daily aggregations, updated Android `PermissionsRationaleActivity` and iOS `NSHealthShareUsageDescription`, and preserved backward compatibility for existing Health users.
- Added a local-only 90-day activity cache (`activityStoreCore.ts`, `activityStore.ts`, `activitySync.ts`) synced in parallel with weight, clearing revoked metrics on confirmed permission loss and wiping `diana.activity.v1` during account deletion.
- Added the Dashboard **Activity** panel (`ActivityCard.tsx`, `7D / 30D / 90D` defaulting to `30D`, KPI tiles + steps-bars and active-kcal-line combo chart), the Goal Plan one-tap Activity Level calibration chip, per-metric 14-day Health settings tiles, and a non-nagging startup missing-permissions popup.
