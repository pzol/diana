---
id: 0140-mobile-offline-ux-permissions-and-recipe-cleanup
title: Offline connectivity UX, AI credits cache, system permissions diagnostics, food DB update feedback, and recipe CSV cleanup
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, offline, network, ai-credits, sync, privacy, permissions, food-database, recipes, ux]
---

# Offline connectivity UX, AI credits cache, system permissions diagnostics, food DB update feedback, and recipe CSV cleanup

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0117-mobile-android-exact-reminder-delivery.md](./0117-mobile-android-exact-reminder-delivery.md), [0120-mobile-recipes-and-bakers-mode.md](./0120-mobile-recipes-and-bakers-mode.md), [0137-mobile-voice-dictation-ai-and-food-search.md](./0137-mobile-voice-dictation-ai-and-food-search.md), [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md), [0212-api-and-mobile-settings-ai-credits.md](./0212-api-and-mobile-settings-ai-credits.md)

## Brief

### Why

- **Going offline produces raw errors and blank screens instead of graceful offline feedback.** Opening AI Credits offline wipes the view behind a red network error card because the credits snapshot is only cached in memory; Server Sync fires a network call without checking connectivity and surfaces raw Java `UnknownHostException` errors; and Food Database's "Update Food Database" button remains active offline and gives zero feedback on what happened after tapping it.
- **There is no central place to audit or recover denied system permissions.** Diana relies on multiple OS permissions (Camera, Photo Library, Microphone / Speech Recognition, Notifications, Android Exact Alarms, and Health Connect / Apple Health), yet Privacy & Diagnostics only shows analytics/crash toggles, leaving users guessing which permission is missing or blocked.
- **The Recipes screen still exposes CSV download/import controls outside Settings.** Having a `CSV` button in the Plan → Recipes header duplicates the Import/Export hub in Settings and clutters the primary recipe workflow.

### What

Deliver five coordinated mobile UX improvements:

#### 1. Global Offline / Online Connectivity Banner (YouTube-style)

- Add a shared connectivity store (`expo-network` on iOS/Android, `navigator.onLine` + `online`/`offline` listeners on web) that tracks whether the device is online and exposes `isOnline` + transition events.
- Render a global status band at the root app layout (`apps/mobile/src/app/_layout.tsx`):
  - **Offline:** slim red banner (`No internet connection`) pinned cleanly at the top (below the status bar safe area) while offline.
  - **Back online:** when transitioning from offline → online, switch to a slim green banner (`Back online`) for ~3 seconds, then dismiss automatically.

```text
Offline:
┌─────────────────────────────────────────────────────────────┐
│  ●  No internet connection                                  │  (red band)
└─────────────────────────────────────────────────────────────┘

Back online (auto-hides after ~3s):
┌─────────────────────────────────────────────────────────────┐
│  ✓  Back online                                             │  (green band)
└─────────────────────────────────────────────────────────────┘
```

#### 2. AI Credits — Persistent Cache & Calm Offline Warning

- Persist the last fetched `AiCreditsBalanceResponse` snapshot per `ownerId` in `AsyncStorage` and hydrate it before rendering.
- Explicitly check connectivity before fetching:
  - **When offline:** skip the network request and do **not** show a red error card. Render the cached balance, total used/granted tiles, and 7-day usage chart normally, and place a subtle warning banner **below** the cached content (`You're offline — showing last saved credits. We'll check again when you're back online.`). If no cached snapshot exists yet for this account, display a calm offline notice instead of an error card.
  - **When back online:** automatically re-fetch AI credits if the screen is mounted and clear the offline warning.
  - Disable the header Refresh icon button while offline.

#### 3. Account & Server Sync — Online Gate Before Syncing

- Explicitly check connectivity before attempting any sync push, pull, restore, backfill, or account auth network request.
- **When offline:**
  - Do not execute `fetch(...)` and do not record a raw `UnknownHostException` / `fetch failed` error in `status.lastError`.
  - Show an `Offline` status badge (neutral/warning tone) instead of `Error`.
  - Disable `Sync Now`, `Restore`, `Backfill`, and online account actions while offline, with a concise inline note that queued changes are saved locally and will sync automatically once back online.
  - **When back online:** automatically trigger a sync flush + pull so pending changes sync seamlessly.

#### 4. Privacy & Diagnostics — System Permissions Audit & Re-Request

- Add a **System Permissions** card on `Settings → Privacy & Diagnostics` listing every OS permission Diana uses on the active platform:
  - **Camera** (barcodes, nutrition label OCR, AI meal photos)
  - **Photo Library** (picking meal photos from gallery)
  - **Microphone & Speech Recognition** (voice dictation for search and AI notes)
  - **Notifications** (meal, weigh-in, and weekly review reminders)
  - **Exact Alarms** (Android 12+ on-time reminder delivery)
  - **Health Connect** (Android) / **Apple Health** (iOS) — weight, body fat, steps, and active calories (highlighting missing sub-permissions when partially granted)
- Each row shows:
  - Permission name, short purpose subtitle, and live status badge (`Granted`, `Missing` / `Not Asked`, `Denied`, or `Partial`).
  - When **not granted** (or partially granted): an inline action button — `Allow` / `Re-request` when the OS permits prompting, or `Open Settings` (`Linking.openSettings()`) when permanently denied.
- Automatically refresh all permission statuses whenever the app returns to the foreground (`AppState` `"active"`), so granting a permission in OS Settings is reflected immediately.

#### 5. Food Database — Update Feedback & Offline State

- Explicitly check connectivity on the Food Database settings screen:
  - **When offline:** disable the `Update Food Database` button and display a clear inline note (`You're offline — connect to the internet to update the food database.`) alongside the global offline/online banner.
  - **When online:** tapping `Update Food Database` displays explicit inline feedback after the check completes — e.g. a success notice summarizing the refreshed catalog count & timestamp (or confirming it is up to date), or an error notice if the remote catalog/BFF could not be reached.

#### 6. Plan / Recipes Screen — Remove CSV Download/Import

- Remove the `CSV` button from the top-right header of the `Plan → Recipes` tab (leaving `+ New Recipe`).
- Update the Recipes subtitle from `"Multi-serving recipes, Baker's Mode dough formulas & CSV"` to `"Multi-serving recipes & Baker's Mode dough formulas"`.
- Remove the `"Import Recipes CSV"` button from the empty recipes state and remove the `RecipeCsvSheet` mount from `PlanScreen`.
- Recipe CSV import and export remain available exclusively under **Settings → Import, Export & Data**.

### What it costs

- **New Expo dependency (`expo-network`):** Adds `expo-network` to `apps/mobile/package.json` via `npx expo install expo-network` for reliable native network state detection and live listeners across iOS, Android, and Web.
- **Small native module addition (`diana-speech`):** Adds a non-prompting `getPermissions()` method to `apps/mobile/modules/diana-speech` (iOS + Android) so Privacy & Diagnostics can inspect Microphone / Speech Recognition status without triggering a system permission dialog on screen open.
- **Native prebuild / rebuild required at release:** Because `expo-network` and the `diana-speech` method are native code changes, iOS and Android native builds must be refreshed before releasing.
- **Zero API, contract, or sync schema changes:** All changes live in `apps/mobile`.

## Requirements

_To be written in Stage 2 (`build`) after operator approval._

## Implementation plan

_To be written in Stage 2 (`build`) after operator approval._

## Shipped

_To be written in Stage 4 (`built`)._
