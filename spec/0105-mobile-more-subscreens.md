---
id: 0105-mobile-more-subscreens
title: Organize More & Settings into a hub with dedicated subscreens
status: spec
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

- **Move Goal Planner & Daily Macro Targets behind the Dashboard (`Edit` / `Plan`):**
  - Add a dedicated stack route **`/goal-plan` — Goal Plan & Targets** containing `GoalPlannerCard` (Weight & Calorie Goal Planner) and `TargetsCard` (Daily Macro Targets).
  - Tapping **Edit** (or **Plan** when no goal plan exists) on the Dashboard's `Calorie & Weight Goal Plan` card pushes `/goal-plan` directly, with a back button returning to the Dashboard.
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
