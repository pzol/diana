---
id: 0108-mobile-weekly-checkin-adaptive-targets
title: Weekly Check-In with adaptive Dynamic TDEE target updates
status: release
build: 50
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, contracts, dashboard, goals, tdee, checkin, sync]
---

# Weekly Check-In with adaptive Dynamic TDEE target updates

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md)

## Brief

### Why

- **Dynamic TDEE updates every day, but daily targets stay frozen until the user manually edits their Goal Plan.** As a user's real expenditure shifts due to metabolic adaptation, step changes, or weight loss, their saved calorie target drifts out of sync with their goal pace.
- **There is no recurring weekly coaching ritual that pulls users back into the app.** Charts passively display history, whereas an explicit weekly check-in gives users a concrete, high-value decision to make once a week.
- **Silent auto-adjustments erode trust.** Automatically changing someone's calorie budget behind their back feels unpredictable; users want to see *why* a change is proposed (intake, weight trend, expenditure shift) and explicitly accept or keep their current targets.

### What

- **Pure Weekly Check-In evaluator in `@diana/contracts`:**
  - Runs against the user's `GoalPlan`, current `DailyTargets`, Dynamic TDEE estimate, recent food log, and weight trend.
  - **Eligibility:** triggers once per ISO week on or after the user's configured check-in day (default: **Monday**) when:
    1. A `GoalPlan` is active.
    2. The user has not already completed (`accepted` / `kept`) or snoozed this week's check-in (`lastCheckInWeekKey !== currentWeekKey`).
    3. Dynamic TDEE is data-backed (not pure formula fallback) with at least **4 complete logged food days** and **2 weigh-ins** in the last 14 days so recommendations are never driven by noise.
  - **Proposed calorie & macro calculation:**
    - Computes target daily calories from the updated expenditure: `rawTargetKcal = Math.round(dynamicTdeeKcal + goalPlan.dailyDeltaKcal)`.
    - Applies a per-week guardrail cap of **`±150 kcal`** from `currentTargets.kcal` (and clamps to existing Goal Plan safety bounds, e.g. `>= 1200 kcal`) so single-week water-weight swings never cause abrupt jumps.
    - If `|proposedKcal - currentTargets.kcal| < 25`, reports **"On track — no change needed"** while still celebrating the weekly check-in.
    - Recalculates `protein`, `fat`, and `carbs` preserving the user's existing `macroMode` (`preset`, `percent`, or `custom` — in `custom` mode, keeps protein and fat anchored and adjusts carbs first, falling back to proportional scaling if carbs would drop below a sensible floor).
  - **Worked example:**
    - User has `currentTargets.kcal = 2 100`, `goalPlan.dailyDeltaKcal = -450`, `macroMode = "preset"` (`high-protein`).
    - Dynamic TDEE rises from `2 550` → `2 640 kcal/day` (`+90 kcal`).
    - `rawTargetKcal = 2 640 - 450 = 2 190 kcal` (`+90 kcal`, within the `±150 kcal` weekly cap).
    - Proposed targets update to `2 190 kcal` with recalculated P/F/C, and `goalPlan.estimatedMaintenanceKcal` updates to `2 640` upon acceptance.

- **Dashboard Check-In banner & interactive bottom sheet (`WeeklyCheckInCard` + `WeeklyCheckInSheet`):**
  - When a check-in is due, a compact adherence-neutral card appears near the top of the **Dashboard**:

```text
┌───────────────────────────────────────────────────────────┐
│  Weekly Check-In Ready                      Mon · Week 52 │
│  Your estimated burn rose +90 kcal/day this week.         │
│                                      [ Review Check-In ]  │
└───────────────────────────────────────────────────────────┘
```

  - Tapping **Review Check-In** opens a bottom sheet showing:
    1. **Last 7 Days Snapshot:** Avg daily intake, 7d trend weight change, and Dynamic TDEE shift (`2 550 → 2 640 kcal/day`).
    2. **Target Comparison:** side-by-side `Current` vs `Proposed` calories and P/F/C grams with delta pills (`+90 kcal`, `+18 g C`, `+2 g F`).
    3. **Actions:** **Accept New Targets** (updates `DailyTargets` + `GoalPlan`, records check-in, syncs via existing `daily_targets` / `goal_plan` / `preferences` records), **Keep Current Targets** (marks this week complete without changing numbers), or **Remind Me Tomorrow** (snoozes for 24 h).
  - Users can configure their preferred **Check-In Day** (`Mon`–`Sun`, default `Mon`), **Weekly Check-In Notification** (toggle + reminder time, default `09:00`), or disable weekly check-ins inside **More & Settings → Reminders & Notifications** (shared with `0109`) as well as under **Goal Plan & Macros**.
  - **Weekly Check-In Local Notification:** when enabled and a check-in is due on the configured check-in day, schedules a single on-device local notification at the configured time (e.g., *"Weekly Check-In ready — review your updated burn & calorie target"*). Automatically cancelled if the user already completed this week's check-in before the notification fires, and tapping opens the **Weekly Check-In** sheet on the Dashboard.
  - When insufficient data is logged for a recommendation, both the Dashboard banner and the notification stay unobtrusively quiet rather than nagging.

### What it costs

- **Local notification plumbing shared with `0109`:** Uses `expo-notifications` (from [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md)) for the optional Weekly Check-In reminder; if notifications are disabled or unavailable (e.g., Web), the in-app Dashboard check-in works identically with zero degradation.
- **No backend schema migration:** Reuses existing Dynamic TDEE calculations, `GoalPlan`, `DailyTargets`, and the synced `preferences` record (`lastCheckInWeekKey`, `checkInWeekday`, `checkInEnabled`, `checkInNotifyEnabled`, `checkInNotifyHour`, and a compact last-check-in summary).
- **Minimal local storage footprint:** Stores only the check-in preference fields and a small rolling history of recent check-in decisions (e.g., last 12 weeks) locally and in `preferences`.

## Requirements

- **ISO week key & schedule eligibility:**
  - `getIsoWeekKey(dateKey)` returns canonical `YYYY-Www` ISO-8601 week keys (handling year boundaries like Dec 29–31 / Jan 1–3 accurately).
  - A Weekly Check-In is due (`status: "due"`) only when:
    1. `prefs.enabled === true`.
    2. An active `GoalPlan` exists.
    3. `todayKey` is on or after `prefs.weekday` (`0 = Sun`, `1 = Mon` … `6 = Sat`, default `1 = Mon`) within the current ISO week.
    4. `prefs.lastCheckInWeekKey !== currentWeekKey`.
    5. `!prefs.snoozedUntilDate || todayKey >= prefs.snoozedUntilDate`.
    6. Dynamic TDEE is data-backed (`dynamicTdee.status === "ready"`) with `>= 4` complete tracked food days and `>= 2` weigh-ins within the last 14 days (relative to `todayKey`).
- **Adaptive target calculation & guardrails:**
  - `rawTargetKcal = Math.round(dynamicTdee.estimatedTdeeKcal + goalPlan.dailyDeltaKcal)`.
  - Weekly adjustment is capped to `±150 kcal` from `currentTargets.kcal` and clamped to `[1200, 5000]`.
  - When `|proposedKcal - currentTargets.kcal| < 25`, `noChangeNeeded` is `true` and `proposedTargets` equals `currentTargets`.
  - Otherwise, `proposedTargets` recalculates `protein`, `fat`, and `carbs` preserving `resolveGoalPlanMacroMode(goalPlan, currentTargets)`:
    - `"preset"`: uses Goal Plan preset macro allocation for `proposedKcal`.
    - `"percent"`: uses `goalPlan.macroPercents` via `allocateMacrosFromPercents` (falling back to preset if missing).
    - `"custom"`: keeps `protein` and `fat` anchored and absorbs the calorie delta in `carbs` first; if `carbs` would drop below a sensible floor (`20 g`), scales macros proportionally to fit `proposedKcal`.
- **Snapshot & reminder summary:**
  - Evaluation snapshot includes `weekKey`, `avgIntake7d` (trailing 7 completed days ending yesterday), `weightTrendDelta7dKg`, `previousMaintenanceKcal`, `newMaintenanceKcal`, `maintenanceDeltaKcal`, `currentTargets`, `proposedTargets`, and `noChangeNeeded`.
  - `getWeeklyCheckInNotificationSummary(evaluation, prefs)` returns `{ shouldNotify, title, body, weekKey, notifyHour }` for `0109`'s local reminder scheduler. The on-device notification scheduler and `Reminders & Notifications` settings UI live in [0109-mobile-smart-local-reminders.md](./0109-mobile-smart-local-reminders.md) and consume `getWeeklyCheckInNotificationSummary`.
- **Persistence, target updates, cloud sync & account wipe:**
  - Check-in preferences and rolling history (capped at 12 recent weeks) persist locally in `AsyncStorage` (`diana.weeklyCheckIn.v1`) via `weeklyCheckInStoreCore` / `weeklyCheckInStore`, sync across devices via the existing `preferences` sync record (`syncDiff.ts` / `syncPull.ts`), and are wiped during account deletion alongside `diana.activity.v1`.
  - Accepting a check-in atomically updates `DailyTargets` and `GoalPlan` (`macroMode`, `estimatedMaintenanceKcal`, `plannedTargets`, `updatedAt`) through `foodLogActions.applyGoalPlan`, keeping existing cloud sync and widgets up to date.
- **Dashboard & Goal Plan UI:**
  - `WeeklyCheckInCard` renders near the top of `DashboardScreen` only when a check-in is due, using `@/ui` primitives and `themedStyles`.
  - `WeeklyCheckInSheet` displays the 7-day snapshot, side-by-side `Current` vs `Proposed` targets with deltas, and `Accept New Targets` (or `Done — Stay on Track` when `noChangeNeeded`), `Keep Current Targets`, and `Remind Me Tomorrow` actions. Supports opening via Dashboard route param (`openCheckIn=1`) for notification deep-links.
  - `GoalPlanScreen` exposes a Weekly Check-In enable toggle and Check-In Day (`Mon`–`Sun`) selector.

## Implementation plan

- [x] **Slice 1 — Contracts evaluator, schemas & tests:**
  - Files: `packages/contracts/src/weeklyCheckIn.ts`, `packages/contracts/src/weeklyCheckIn.test.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/goalPlanner.ts` (export preset macro helper if needed).
  - Interfaces: `WeeklyCheckInDecisionSchema`, `WeeklyCheckInRecordSchema`, `WeeklyCheckInPreferencesSchema`, `DEFAULT_WEEKLY_CHECK_IN_PREFERENCES`, `getIsoWeekKey`, `evaluateWeeklyCheckIn`, `buildUpdatedGoalPlanFromCheckIn`, `getWeeklyCheckInNotificationSummary`.
- [x] **Slice 2 — Mobile store, preferences sync & account wipe integration:**
  - Files: `apps/mobile/src/store/weeklyCheckInStoreCore.ts`, `apps/mobile/src/store/weeklyCheckInStoreCore.test.ts`, `apps/mobile/src/store/weeklyCheckInStore.ts`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.test.ts`, `apps/mobile/src/lib/auth/authStore.ts`.
  - Interfaces: `WEEKLY_CHECK_IN_STORAGE_KEY`, `createWeeklyCheckInStore`, `useWeeklyCheckInStore`, `weeklyCheckInStoreActions` (`updatePreferences`, `recordDecision`, `snoozeUntil`, `applySyncedPreferences`, `clear`), `setWeeklyCheckInLocalChangeHandler`, and `preferences` sync payload `weeklyCheckIn` field.
- [x] **Slice 3 — Dashboard card, interactive sheet & Goal Plan settings:**
  - Files: `apps/mobile/src/features/dashboard/WeeklyCheckInCard.tsx`, `apps/mobile/src/features/dashboard/WeeklyCheckInSheet.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/goals/GoalPlanScreen.tsx`.
  - Interfaces: `WeeklyCheckInCard`, `WeeklyCheckInSheet`, `DashboardScreen` deep-link param handling (`openCheckIn`), and Weekly Check-In schedule controls in `GoalPlanScreen`.

## Shipped

- Added pure weekly check-in evaluation, ISO week helpers, `preset`/`percent`/`custom` macro recalculation, ±150 kcal weekly cap with safety bounds, and `getWeeklyCheckInNotificationSummary` in `packages/contracts/src/weeklyCheckIn.ts` with unit and property tests.
- Added `weeklyCheckInStoreCore.ts` / `weeklyCheckInStore.ts` persisted locally and synced via the existing `preferences` sync record (`syncDiff.ts`, `syncPull.ts`, `foodLogStore.ts`), plus account-deletion wipe support.
- Added `WeeklyCheckInCard.tsx` and `WeeklyCheckInSheet.tsx` on `DashboardScreen.tsx` (with deep-link handling and atomic `applyGoalPlan` target updates) and Check-In Day / enable controls on `GoalPlanScreen.tsx`.
