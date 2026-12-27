---
id: 0105-mobile-more-subscreens
title: Organize More & Settings into a hub with dedicated subscreens
status: release
build: 44
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, settings, navigation, ux]
---

# Organize More & Settings into a hub with dedicated subscreens

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md)

## Brief

### Why

- **The More tab has grown into a single 1,400-line vertical scroll.** Eight unrelated cards (Health Connect, Server Sync, Goal Planner, Daily Macro Targets, Appearance, Polish Food Database, Import/Export CSV, and destructive Data controls) are stacked on one screen, forcing users to scroll through several screenfuls to reach Appearance, Food Database, or CSV tools.
- **Goal planning belongs with the Dashboard, not Settings & Maintenance.** The Dashboard already displays the active Calorie & Weight Goal Plan card with an `Edit` / `Plan` button, yet tapping it dumps the user at the top of the giant `More` scroll instead of opening a dedicated Goal Plan & Targets screen.
- **High-risk and frequent controls sit side-by-side.** Everyday preferences (theme, timeline hours, Live Activity) are mixed with account/sync diagnostics and destructive actions (`Clear All Logs`, and soon `Delete Account` from [0204](./0204-api-and-mobile-account-deletion.md)).

### What

- **Move a unified Goal Plan & Macro Targets screen behind the Dashboard (`Edit` / `Plan`):**
  - Add a dedicated stack route **`/goal-plan` — Goal Plan & Macros** that integrates macro targets directly inside the Goal Plan (no separate `Daily Macro Targets` card).
  - Keeps all existing Goal Planner inputs: `Current Weight`, `Target Weight`, `Use latest weight (Health Connect / Latest log)` chip, `Target Date (YYYY-MM-DD)` with **week horizon presets** (`+4 wks`, `+8 wks`, `+12 wks`, `+16 wks`, `+6 mo`), and `Activity Level` (`Sedentary`, `Light`, `Moderate`, `Active`).
  - Integrates a **Macro Targets** segmented mode selector directly inside the plan:
    - **Presets** (existing behavior): `High Protein`, `Balanced`, `Low Carb`, `High Carb` — computed automatically from weight & planned daily calories.
    - **By %**: user enters `Protein %`, `Fat %`, `Carbs %` (validated to sum to `100%`, with live sum indicator) and grams are derived from the planned daily calories:
      - `protein = round((kcal × proteinPct / 100) / 4)`
      - `fat = round((kcal × fatPct / 100) / 9)`
      - `carbs = max(0, round((kcal - protein × 4 - fat × 9) / 4))`
      - Worked example (`2 160 kcal` at `35% P / 25% F / 40% C`): `Protein 189g`, `Fat 60g`, `Carbs 216g` (`189×4 + 60×9 + 216×4 = 2 160 kcal`).
    - **Custom (g)**: direct manual inputs for `Daily Calories (kcal)`, `Protein (g)`, `Fat (g)`, and `Carbs (g)` with the `Macros = X kcal (sync)` shortcut.
  - A single unified **Planned Daily Goal** summary box and **Apply Goal & Macro Targets** button persists both `goalPlan` (with optional backward-compatible `macroMode` and `macroPercents` on `GoalPlanSchema`) and `targets`.
  - Tapping **Edit** (or **Plan** when no goal plan exists) on the Dashboard's `Calorie & Weight Goal Plan` card pushes `/goal-plan` directly, with a back button returning to the Dashboard.
  - **Dashboard plan progress indicator:** Upgrade the Dashboard's `Calorie & Weight Goal Plan` card so it clearly shows how the user is doing against their active plan at a glance:
    - **Status pill (`On Track` / `Ahead` / `Slightly Behind` / `Off Pace` / `Goal Reached` / `Need Weigh-ins`):** evaluated from actual trend weight (`latestTrendKg ?? latestScaleKg`) and actual weekly weight rate vs planned weekly rate (falling back to 7d calorie EMA vs target when fewer than 2 weigh-ins exist).
    - **Visual progress bar (`startKg → targetKg`)** showing current trend weight, remaining kg, `% complete`, and an **expected-by-today** schedule tick mark on the bar so ahead/behind schedule is immediately visible.
    - **Actual vs Target pace & projected finish date:** e.g. `Actual -0.26 kg/wk vs -0.22 plan · Est. 14 Feb (6d early)` (or calorie-EMA status when weight rate isn't available yet).
    - **Macro target mode badge:** displays the active preset (`High Protein`, etc.), `% split` (`35/25/40%`), or `Custom` alongside the P/F/C gram badges.
  - Remove `GoalPlannerCard` and `TargetsCard` from the `More` tab so `More` stays focused on settings and maintenance.
- **Replace the monolithic `More & Settings` scroll with a compact Settings & Maintenance hub (`/(tabs)/more`)** that fits on one viewport and links to five dedicated stack subscreens, each showing a live status summary and chevron:

```text
More & Settings                       [v1.0.0 · Build 40]

ACCOUNT & SYNC
┌────────────────────────────────────────────────────────┐
│ ☁ Account & Server Sync                             › │
│    Synced · pzolnierek@gmail.com                       │
├────────────────────────────────────────────────────────┤
│ ⚖ Weight & Health Connect                            › │
│    85.8 kg · Health Connect synced                     │
└────────────────────────────────────────────────────────┘

PREFERENCES
┌────────────────────────────────────────────────────────┐
│ ☀ Appearance & Display                              › │
│    Light · 06:00–23:00 · Live Activity on              │
└────────────────────────────────────────────────────────┘

FOOD & DATA
┌────────────────────────────────────────────────────────┐
│ ⌕ Polish Food Database                               › │
│    37 566 foods · Open Food Facts online               │
├────────────────────────────────────────────────────────┤
│ ⇅ Import, Export & Data                              › │
│    MacroFactor CSV · local log tools                   │
└────────────────────────────────────────────────────────┘
```

- **Five Settings & Maintenance stack subscreens (`apps/mobile/src/app/settings/*`)**, each with a consistent back-navigation header (back button + screen title + native swipe-back):
  1. **`/settings/sync` — Account & Server Sync:** `SyncStatusCard` (Google/Apple sign-in, sync queue/status, server details, Sync Now / Restore / Backfill) plus a **Danger Zone / Delete Account** card implementing [0204](./0204-api-and-mobile-account-deletion.md):
     - **Signed in:** displays a destructive **Delete Account** button that opens the typed-`DELETE` confirmation `Sheet` and calls `DELETE /api/auth/account` (erasing server account/sync/session/OAuth/shared-meal data and resetting local state + rotating `ownerId`).
     - **Signed out:** displays a clear note that no cloud account is signed in (sign in to delete a cloud account, or use **Clear All Logs** in **Import, Export & Data** to wipe local-only data).
  2. **`/settings/weight` — Weight & Health Connect:** `HealthConnectCard` (Android Health Connect permissions/auto-sync, weight trend summary, and manual weigh-in entry).
  3. **`/settings/appearance` — Appearance & Display:** Theme selector (`System` / `Light` / `Dark`), `Show all 24 timeline hours`, and `Lock Screen Live Activity` (native only).
  4. **`/settings/food-database` — Polish Food Database:** Catalog count, last updated timestamp, `Update Food Database`, `Open Food Facts Poland (online)` toggle, and recents/custom food counts.
  5. **`/settings/data` — Import, Export & Data:** `ImportExportCsvCard` (Export 7d/30d/All Time, Import CSV File, Paste CSV, and its sheets) + `Data` card (`Clear All Logs` only).
- **Remove sample data seeding (`Seed Sample PL Days`):**
  - Remove the `Seed Sample PL Days` button from the `Data` card and delete `foodLogActions.seedSampleDays()` from `foodLogStore.ts` and `seedSamplePolishDays()` from `foodLogEngine.ts` (replacing its usage in `foodLogEngine.test.ts` with a test-local helper).
- **Direct deep-links from existing entry points:**
  - Dashboard Goal Plan card (`Edit` / `Plan`) pushes `/goal-plan`.
  - Dashboard `WeightTrendCard` ("Manage") and `DynamicTdeeCard` ("Sync weight") push `/settings/weight`.
  - `oauthredirect.tsx` redirects to `/settings/sync` so OAuth sign-in returns straight to Account & Server Sync.
- **No behavioral loss:** Every existing control, sheet, permission prompt, and validation rule works identically inside its subscreen; only layout, navigation, and file organization change.

### What it costs

- **No new dependencies, schemas, or backend changes.** Uses existing Expo Router stack navigation, `@/ui` primitives, and stores.
- **One extra tap from the `More` tab** for maintenance/settings items, traded for a single-viewport hub, zero long scrolling, and direct one-tap access to Goal Plan & Targets from the Dashboard.
- **Modularized `features/settings/` files:** Splitting `SettingsScreen.tsx` (1,432 lines) into focused section components and a shared `SettingsSubscreen` header wrapper keeps each file small and easy to maintain.

## Requirements

- **Unified Goal Plan & Macros (`/goal-plan`):**
  - `GoalPlanSchema` supports optional backward-compatible `macroMode` (`"preset" | "percent" | "custom"`) and `macroPercents` (`{ protein, fat, carbs }` integers 0–100 summing to 100).
  - `allocateMacrosFromPercents(kcal, percents)` computes `protein = round((kcal * protein / 100) / 4)`, `fat = round((kcal * fat / 100) / 9)`, `carbs = max(0, round((kcal - protein * 4 - fat * 9) / 4))`.
  - `/goal-plan` renders a single unified card containing Current/Target Weight, Health Connect / Latest log weight chip, Target Date with week presets (`+4 wks`, `+8 wks`, `+12 wks`, `+16 wks`, `+6 mo`), Activity Level, and a 3-mode Macro Targets selector (`Presets`, `By %`, `Custom (g)`), plus one unified Planned Daily Goal preview & Apply button that persists both `goalPlan` and `targets`.
  - Tapping **Edit** or **Plan** on the Dashboard's Goal Plan card navigates to `/goal-plan`; back returns to Dashboard.
- **Dashboard Plan Progress Indicator:**
  - `computeGoalPlanProgress` returns a status (`Goal Reached`, `Ahead`, `On Track`, `Slightly Behind`, `Off Pace`, or `Need Weigh-ins`), visual progress percentage (`0–100%`), expected-by-today percentage (`0–100%`), remaining kg, actual vs planned pace summary, projected finish date when moving toward goal, and active macro mode badge (`High Protein`, `35/25/40%`, or `Custom`).
  - Dashboard's `Calorie & Weight Goal Plan` card displays the status pill, progress track with expected-by-today tick mark, pace/projection summary, 3 stat tiles, and macro badges.
- **Compact `More & Settings` Hub & 5 Stack Subscreens:**
  - `/(tabs)/more` renders a single-viewport hub with 5 grouped rows (`Account & Server Sync`, `Weight & Health Connect`, `Appearance & Display`, `Polish Food Database`, `Import, Export & Data`), each with a live status summary and chevron navigating to `/settings/<slug>`.
  - Each subscreen uses a consistent back-header wrapper (`SettingsSubscreen`) and preserves all existing controls, sheets, Sign in with Apple (0203), and Delete Account (0204).
  - Dashboard `WeightTrendCard.onPressManage` and `DynamicTdeeCard.onPressSyncWeight` navigate to `/settings/weight`; `oauthredirect.tsx` redirects to `/settings/sync`.
  - Monolithic `SettingsScreen.tsx` is removed with no dead exports or unused files left behind.
- **Remove Sample Data Seeding:**
  - `Seed Sample PL Days` button is removed from the Data subscreen; `foodLogActions.seedSampleDays()` and `seedSamplePolishDays()` are deleted from production code.

## Implementation plan

- [x] **Slice 1: Contracts & Dashboard Goal Plan progress math**
  - **Files:** `packages/contracts/src/schemas.ts`, `packages/contracts/src/goalPlanner.ts`, `packages/contracts/src/goalPlanner.test.ts`, `apps/mobile/src/features/dashboard/goalPlanProgress.ts`, `apps/mobile/src/features/dashboard/goalPlanProgress.test.ts`
  - **Interfaces:** Add `GoalMacroModeSchema`, `MacroPercentsSchema`, optional `macroMode` / `macroPercents` on `GoalPlanSchema`, `allocateMacrosFromPercents`, extended `computeGoalPlan` options (`macroMode`, `macroPercents`, `customTargets`), and `computeGoalPlanProgress` with unit tests.
- [x] **Slice 2: Remove `seedSampleDays` / `seedSamplePolishDays` dev seeding**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`
  - **Interfaces:** Remove `seedSamplePolishDays` and `foodLogActions.seedSampleDays()`, replacing test usage in `foodLogEngine.test.ts` with a test-local fixture helper.
- [x] **Slice 3: Split `More & Settings` into hub and 5 stack subscreens**
  - **Files:** `apps/mobile/src/features/settings/SettingsSubscreen.tsx`, `MoreHubScreen.tsx`, `AppearanceSettingsCard.tsx`, `FoodDatabaseSettingsCard.tsx`, `ImportExportCsvCard.tsx`, `LocalDataCard.tsx`, `SyncStatusCard.tsx`, `apps/mobile/src/app/(tabs)/more.tsx`, `apps/mobile/src/app/settings/{sync,weight,appearance,food-database,data}.tsx`, `apps/mobile/src/app/oauthredirect.tsx`, `apps/mobile/src/app/_layout.tsx`, delete `SettingsScreen.tsx`
  - **Interfaces:** Extract each settings section into its own component, wire stack routes in `_layout.tsx`, and replace `more.tsx` with `MoreHubScreen`.
- [x] **Slice 4: Unified `/goal-plan` screen and Dashboard progress indicator**
  - **Files:** `apps/mobile/src/features/goals/GoalPlanScreen.tsx`, `apps/mobile/src/app/goal-plan.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - **Interfaces:** Build `GoalPlanScreen` with integrated `Presets` / `By %` / `Custom (g)` macro modes and week presets; update `DashboardScreen` with `computeGoalPlanProgress` UI and direct links to `/goal-plan` and `/settings/weight`.

## Shipped

- Replaced the monolithic `SettingsScreen.tsx` with a compact single-viewport `MoreHubScreen` (`/(tabs)/more`) and five dedicated Expo Router stack subscreens (`apps/mobile/src/app/settings/{sync,weight,appearance,food-database,data}.tsx`) sharing `SettingsSubscreen`, preserving Sign in with Apple (`0203`) and Delete Account (`0204`) in `/settings/sync` and updating `oauthredirect.tsx` to pop back cleanly without stacking duplicates.
- Built the unified `/goal-plan` screen (`GoalPlanScreen.tsx`) behind Dashboard `Edit` / `Plan`, keeping week horizon presets (`+4 wks`–`+6 mo`), Health Connect weight chip, and Activity Level while integrating **Presets**, **By %**, and **Custom (g)** macro targets in one card.
- Extended `@diana/contracts` (`GoalPlanSchema`, `goalPlanner.ts`) with backward-compatible `startDate`, `macroMode`, `macroPercents`, `allocateMacrosFromPercents`, `resolveGoalPlanMacroMode`, and `resolveGoalPlanStartDateKey`, and updated `syncWeightToGoalPlan` to preserve `By %`, `Custom`, and legacy customized macro targets.
- Added pure `computeGoalPlanProgress` (`apps/mobile/src/features/dashboard/goalPlanProgress.ts`) and upgraded the Dashboard `Calorie & Weight Goal Plan` card with a live status pill, progress bar with expected-by-today marker, pace/projection summary, stale-weight guard, and direct links to `/goal-plan` and `/settings/weight`.
- Removed `Seed Sample PL Days`, `foodLogActions.seedSampleDays()`, and `seedSamplePolishDays()` from production code.
