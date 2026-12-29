---
id: 0136-mobile-dashboard-cards-settings
title: Dashboard card visibility toggles and drag-to-reorder settings
status: release
build: 62
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, contracts, dashboard, settings, ux, sync]
---

# Dashboard card visibility toggles and drag-to-reorder settings

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0135-mobile-settings-pull-to-search.md](./0135-mobile-settings-pull-to-search.md)

## Brief

### Why

- **The Dashboard now renders up to 10 distinct analytics and summary cards.** As Diana has grown to include Today's Macros, Weekly Review & Focus, Weight Trend, Activity, Dynamic TDEE, Calorie & Weight Goal Plan, Calorie EMA Chart, Weekly Macros & Compliance, Alcohol Trend, and Bowel Trend, the vertical scroll has become long and one-size-fits-all.
- **Different users prioritize different signals.** Someone focused on weight loss and TDEE may want Weight Trend and Dynamic TDEE at the top while hiding Weekly Review or Goal Plan; someone tracking only macros and calories may want a compact 3-card Dashboard without scrolling past charts they don't use.

### What

Add a **Dashboard** settings subscreen (`/settings/dashboard`) under **Preferences** in `More & Settings` where users can **toggle individual Dashboard cards on or off** and **drag-to-reorder** their vertical order, with layout preferences persisted locally and synced across devices via the existing `preferences` sync entity.

```text
←  Dashboard                                  [Reset]

Show, hide, and reorder cards on your Dashboard.
Drag the handle to change order.

┌────────────────────────────────────────────────────┐
│ ⠿  Today's Macros                          [ ●  ] │
│    Daily calories, protein, fat, carbs & fiber     │
├────────────────────────────────────────────────────┤
│ ⠿  Weekly Review & Focus                   [ ●  ] │
│    Weekly recap banner and active focus goal       │
├────────────────────────────────────────────────────┤
│ ⠿  Weight Trend                            [ ●  ] │
│    Scale & trend weight chart with body comp       │
├────────────────────────────────────────────────────┤
│ ⠿  Activity                                [ ●  ] │
│    Steps & active calories (when data exists)      │
├────────────────────────────────────────────────────┤
│ ⠿  Dynamic TDEE                            [  ○ ] │
│    Adaptive expenditure and suggested target       │
└────────────────────────────────────────────────────┘
```

#### 1. Customizable Card Registry & Default Order (`packages/contracts`)

- Define a typed `DashboardCardId` union, default order (`DEFAULT_DASHBOARD_CARD_ORDER`), and Zod schema (`DashboardLayoutSchema`) in `packages/contracts`:
  1. `today_macros` — **Today's Macros** (`MacroSummaryCard`)
  2. `weekly_review` — **Weekly Review & Focus** (`WeeklyReviewCard` / `WeeklyFocusCard` / `WeeklyReviewReentryCard`)
  3. `weight_trend` — **Weight Trend** (`WeightTrendCard`)
  4. `activity` — **Activity** (`ActivityCard`; still only renders on Dashboard when recent activity data exists)
  5. `dynamic_tdee` — **Dynamic TDEE** (`DynamicTdeeCard`)
  6. `goal_plan` — **Calorie & Weight Goal Plan** (goal progress / setup card)
  7. `calorie_ema` — **Calorie EMA Chart** (`CalorieEmaChart`)
  8. `weekly_macros` — **Weekly Macros & Compliance** (`WeeklyMacrosChart`)
  9. `alcohol_trend` — **Alcohol Trend** (`AlcoholTrendCard`; still gated by Preferences → Show alcohol)
  10. `bowel_trend` — **Bowel Trend** (`BowelTrendCard`; still gated by Preferences → Enable bowel tracking)
- **Pinned prompt:** `WeeklyCheckInCard` remains pinned at the top of the Dashboard whenever a weekly check-in is due so users do not accidentally hide actionable adaptive-target check-ins.
- **Forward-compatible normalization:** A pure helper (`normalizeDashboardLayout`) deduplicates IDs, ignores unknown IDs, and appends any future card IDs missing from a saved `order` array (visible by default) so app updates surface new cards without resetting user customizations.

#### 2. Dashboard Settings Subscreen (`/settings/dashboard`)

- Add a **Dashboard** row in `More & Settings` under **PREFERENCES** (with a concise dynamic subtitle such as `Default layout` or `7 of 10 cards · Custom order`) and register `/settings/dashboard` in `apps/mobile/src/app/_layout.tsx` (plus `RouteTelemetryTracker`).
- **Drag-to-reorder list:** Built with the already-installed `react-native-gesture-handler` and `react-native-reanimated` — no new native dependencies required:
  - Each row shows a left drag handle, card title + concise 1-line description, and a right-aligned `Switch` toggle.
  - Dragging a row via its handle elevates it visually, fires subtle haptics (`expo-haptics`) on pickup and slot swaps, smoothly shifts neighboring rows, and commits the new order on release.
  - Dim hidden rows subtly while keeping them reorderable and easy to re-enable.
  - Feature-gated cards (`alcohol_trend`, `bowel_trend`) show a small helper hint when their parent feature is turned off in Preferences (toggling them still saves their Dashboard visibility preference).
  - Include accessible move-up / move-down fallback actions (for screen readers and web mouse/keyboard users).
- **Reset to default:** A **Reset** action restores the default order and makes all cards visible (hidden or disabled when the layout is already at default).

#### 3. Dashboard Rendering & Persistence

- Update `DashboardScreen.tsx` to render cards dynamically according to `state.dashboardLayout.order`, skipping any card in `state.dashboardLayout.hidden` (while preserving existing conditional guards for `activity`, `alcohol_trend`, and `bowel_trend`).
- **All-hidden safeguard:** If no cards are visible on the Dashboard, display a compact empty-state card with a **Customize Dashboard** button linking to `/settings/dashboard`.
- **Persistence & Sync:** Store `dashboardLayout` on `FoodLogState`, persist it in local SQLite/AsyncStorage preferences, and include it in the existing `preferences` sync payload so layout customizations follow the user across devices.

### What it costs

- **No new packages, API endpoints, or native rebuilds.** Uses `react-native-gesture-handler`, `react-native-reanimated`, and `expo-haptics` already in `apps/mobile`, and reuses the existing `preferences` sync entity.
- **Small cross-package surface:** Pure schema and layout helpers in `packages/contracts` (with unit tests), preference persistence/sync wiring in `apps/mobile/src/store/`, a new `/settings/dashboard` subscreen, and an ordered card renderer in `DashboardScreen.tsx`.
- **Maintenance note:** When future specs add a new Dashboard card, adding its ID to `DEFAULT_DASHBOARD_CARD_ORDER` and the Dashboard card renderer automatically exposes it in `/settings/dashboard` and appends it for existing users.

## Requirements

- **Card registry & layout normalization (`packages/contracts`):**
  - `DASHBOARD_CARD_IDS` / `DEFAULT_DASHBOARD_CARD_ORDER` defines all 10 customizable Dashboard cards in default order: `today_macros`, `weekly_review`, `weight_trend`, `activity`, `dynamic_tdee`, `goal_plan`, `calorie_ema`, `weekly_macros`, `alcohol_trend`, `bowel_trend`.
  - `DashboardLayoutSchema` validates `{ order: DashboardCardId[], hidden: DashboardCardId[] }`; `normalizeDashboardLayout(raw)` deduplicates IDs, ignores unknown IDs, and appends any missing default card IDs at the end so future cards appear automatically without resetting customizations.
  - Pure helpers (`setDashboardCardVisible`, `reorderDashboardCards`, `moveDashboardCard`, `isDefaultDashboardLayout`, `formatDashboardLayoutSubtitle`) maintain invariants across all inputs.
- **Persistence & cross-device sync (`apps/mobile/src/store/` & `apps/mobile/src/lib/sync/`):**
  - `FoodLogState` includes `dashboardLayout: DashboardLayout`, initialized to `DEFAULT_DASHBOARD_LAYOUT`.
  - `foodLogActions` exposes `setDashboardLayout`, `setDashboardCardVisible`, `reorderDashboardCards`, and `resetDashboardLayout`.
  - Local hydration normalizes stored `dashboardLayout` safely (falling back to defaults if absent or malformed), and `syncDiff.ts` / `syncPull.ts` include `dashboardLayout` in the `preferences` sync entity.
- **Dashboard settings subscreen (`/settings/dashboard`):**
  - Registered in `apps/mobile/src/app/_layout.tsx` (stack screen + `RouteTelemetryTracker` `"settings_dashboard"`), linked from `MoreHubScreen.tsx` under **PREFERENCES** with a dynamic summary subtitle (`Default layout · All 10 cards`, `N of 10 cards shown`, or `N of 10 cards · Custom order`).
  - Renders all 10 cards with a left drag handle (`react-native-gesture-handler` + `react-native-reanimated` vertical drag-to-reorder with elevation and `expo-haptics` feedback), title + concise description + subtle feature-gate badge (`When data exists`, `Off in Preferences`), accessible move-up / move-down buttons, and a right-aligned `Switch` toggle.
  - Header **Reset** button restores the default order and turns all cards on (disabled when already at default).
  - Includes a concise note that `WeeklyCheckInCard` stays pinned at the top whenever a check-in is due.
- **Dashboard rendering (`DashboardScreen.tsx`):**
  - `WeeklyCheckInCard` stays pinned at the top when due.
  - Remaining cards render in `state.dashboardLayout.order`, omitting cards in `state.dashboardLayout.hidden` while preserving existing conditional guards (`hasRecentActivity`, `state.showAlcohol`, `state.showBowelTracking`).
  - When zero cards are visible, renders a compact empty-state card with a **Customize Dashboard** button navigating to `/settings/dashboard`.

## Implementation plan

- [x] **Slice 1 — Contracts schema, normalization, and layout helpers.**
  - **Files:** `packages/contracts/src/dashboardLayout.ts`, `packages/contracts/src/dashboardLayout.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `DASHBOARD_CARD_IDS`, `DEFAULT_DASHBOARD_CARD_ORDER`, `DashboardCardId`, `DashboardCardIdSchema`, `DashboardLayout`, `DashboardLayoutSchema`, `DEFAULT_DASHBOARD_LAYOUT`, `normalizeDashboardLayout`, `setDashboardCardVisible`, `reorderDashboardCards`, `moveDashboardCard`, `isDefaultDashboardLayout`, `formatDashboardLayoutSubtitle`.

- [x] **Slice 2 — Food log store persistence and preferences sync.**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
  - **Interfaces:** `FoodLogState.dashboardLayout`, `setDashboardLayout`, `setDashboardCardVisible`, `reorderDashboardCards`, `resetDashboardLayout` on `foodLogEngine` and `foodLogActions`; `preferences` sync payload `dashboardLayout` field in `syncDiff` and `syncPull`.

- [x] **Slice 3 — Dashboard settings subscreen, More hub wiring, and dynamic Dashboard renderer.**
  - **Files:** `apps/mobile/src/ui/Icon.tsx`, `apps/mobile/src/features/settings/SettingsSubscreen.tsx`, `apps/mobile/src/features/dashboard/dashboardCardMeta.ts`, `apps/mobile/src/features/settings/DashboardSettingsCard.tsx`, `apps/mobile/src/app/settings/dashboard.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`
  - **Interfaces:** `DASHBOARD_CARD_META` metadata table, `DashboardSettingsCard` drag-to-reorder & toggle list, `/settings/dashboard` route, `IconName` drag-handle/chevron-up glyphs, and ordered card rendering + empty-state fallback in `DashboardScreen`.

## Shipped

- Added `DASHBOARD_CARD_IDS`, `DEFAULT_DASHBOARD_CARD_ORDER`, `DashboardLayoutSchema`, forward-compatible `normalizeDashboardLayout`, `setDashboardCardVisible`, `reorderDashboardCards`, `moveDashboardCard`, `isDefaultDashboardLayout`, and `formatDashboardLayoutSubtitle` (plus unit tests) in `packages/contracts/src/dashboardLayout.ts`.
- Wired `dashboardLayout` into `FoodLogState`, `foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`, and the `preferences` sync payload (`syncDiff.ts` / `syncPull.ts` with reference stability on identical pulls), covered by engine, AsyncStorage hydration, SQLite round-trip, and sync tests.
- Added the `/settings/dashboard` subscreen (`apps/mobile/src/app/settings/dashboard.tsx` and `DashboardSettingsCard.tsx`) with `react-native-gesture-handler` + `react-native-reanimated` + `react-native-worklets` (`scheduleOnRN`) vertical drag-to-reorder, `expo-haptics` feedback, accessible move-up/down buttons, visibility switches, feature-gate badges (`When data exists`, `Off in Preferences`), scroll-locking during drag, and a header **Reset** action.
- Registered `/settings/dashboard` in `_layout.tsx` (stack + telemetry) and linked it from `MoreHubScreen.tsx` under **PREFERENCES** with a dynamic layout summary subtitle.
- Updated `DashboardScreen.tsx` to keep `WeeklyCheckInCard` pinned when due, render all other cards in `state.dashboardLayout.order` while respecting hidden toggles and existing conditional guards (`hasRecentActivity`, `showAlcohol`, `showBowelTracking`), and display a **Customize Dashboard** empty-state card when no cards are shown.
