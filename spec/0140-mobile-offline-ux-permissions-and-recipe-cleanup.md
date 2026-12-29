---
id: 0140-mobile-offline-ux-permissions-and-recipe-cleanup
title: Offline connectivity UX, AI credits cache, system permissions diagnostics, food DB update feedback, and recipe CSV cleanup
status: release
build: 64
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

- **Global connectivity monitor & YouTube-style banner (`apps/mobile`):**
  - Installs `expo-network` in `apps/mobile` (`npx expo install expo-network`).
  - Pure state-machine helpers in `apps/mobile/src/lib/networkStateCore.ts` (Node-testable, zero React Native imports) map raw connectivity flags (`isConnected`, `isInternetReachable`) to `isOnline: boolean` (treating `isConnected === false || isInternetReachable === false` as offline, and `null`/`undefined` reachability when connected as online) and transition banner state across `"hidden" | "offline" | "back-online"` (only entering `"back-online"` after having been `"offline"`).
  - Runtime monitor in `apps/mobile/src/lib/networkState.ts` uses `expo-network` on native (`getNetworkStateAsync` + `addNetworkStateListener`) and `navigator.onLine` + `online`/`offline` listeners on web, exposing `initNetworkMonitor`, `getIsOnline`, `checkIsOnlineNow`, `subscribeNetworkState`, and `useNetworkState`.
  - `ConnectivityBanner` (`apps/mobile/src/ui/ConnectivityBanner.tsx`) renders at the root layout (`apps/mobile/src/app/_layout.tsx`): red band (`No internet connection`) while offline; green band (`Back online`) for 3 seconds when transitioning offline → online, then hidden. Uses semantic `@/ui` tokens (no hard-coded hex colors) and respects top safe-area insets cleanly without overlapping the status bar.
  - Transitioning offline → online triggers `handleSyncOnline()` so queued sync mutations flush and pull resumes automatically.
- **Persistent AI Credits cache & offline UX (`apps/mobile`):**
  - `apps/mobile/src/lib/aiFoodClient.ts` persists the last `CachedAiCreditsState` snapshot per `ownerId` in `AsyncStorage` (`diana.aiCreditsCache.v1.<ownerId>`) with pure serialize/deserialize helpers covered by unit tests, and exposes `hydrateCachedAiCredits(ownerId)`.
  - `AiCreditsSettingsCard` hydrates the cached snapshot for `ownerId`, explicitly checks `isOnline` before fetching, and skips network requests when offline.
  - When offline, `AiCreditsSettingsCard` never renders a red error box: it renders the cached balance, total used/granted tiles, and 7-day usage chart normally, with a calm warning banner **below** the cached cards (`You're offline — showing cached credits. We'll check again when you're back online.`), or a calm offline placeholder if no cache exists yet.
  - The header Refresh button in `apps/mobile/src/app/settings/ai-credits.tsx` is disabled while offline. When connectivity returns online, `AiCreditsSettingsCard` automatically re-fetches and clears the offline warning.
- **Online-gated Server Sync (`apps/mobile`):**
  - `SyncEngine` (`apps/mobile/src/lib/sync/syncEngine.ts`) accepts an optional `isOnline?: () => boolean` guard (wired to `getIsOnline` in `syncClient.ts`). When offline, push and pull calls return early without invoking `fetch`, without recording `lastError`, and without tripping failure backoff; pull sets `pullNeedsRetry` so reconnecting pulls fresh state.
  - `syncClient.ts` exposes `handleSyncOnline()` to flush queued records and pull when connectivity returns.
  - `SyncStatusCard` displays an `Offline` badge (`tone="warning"`) instead of `Error` while offline, suppresses stale network error boxes while offline, shows an inline offline notice, and disables `Sync Now`, `Restore`, `Backfill`, and online account actions while offline.
- **Food Database update feedback & offline state (`apps/mobile`):**
  - `FoodDatabaseSettingsCard` reads `useNetworkState()`. While offline, `Update Food Database` is disabled and a concise inline offline note is shown beneath it.
  - While online, tapping `Update Food Database` explicitly checks `checkIsOnlineNow()`, executes the refresh, and displays an explicit inline feedback banner (success with refreshed product count and timestamp, or error/warning if remote sources were unreachable).
- **Plan / Recipes screen CSV cleanup (`apps/mobile`):**
  - `PlanScreen` removes the top-right `CSV` button on the Recipes tab, updates the Recipes subtitle to `"Multi-serving recipes & Baker's Mode dough formulas"`, removes the `"Import Recipes CSV"` button from the empty recipes state, and removes the unused `RecipeCsvSheet` import/mount.
  - Recipe CSV import/export remains accessible in `Settings → Import, Export & Data` (`ImportExportCsvCard`).
- **System Permissions audit & re-request in Privacy & Diagnostics (`apps/mobile`):**
  - `apps/mobile/modules/diana-speech` adds a non-prompting `getPermissions()` method on Android (`DianaSpeechModule.kt`), iOS (`DianaSpeechModule.swift`), and JS (`index.ts`, `index.web.ts`) returning `{ granted: boolean; canAskAgain: boolean }` without triggering an OS permission dialog.
  - Pure permission-mapping helpers in `apps/mobile/src/features/settings/systemPermissionsCore.ts` (with unit tests in `systemPermissionsCore.test.ts`) normalize OS permission states to `"granted" | "missing" | "denied" | "partial" | "unavailable"` and compute action CTA labels (`Allow`, `Re-request`, `Open Settings`).
  - `SystemPermissionsCard` rendered in `apps/mobile/src/app/settings/privacy.tsx` lists all platform-relevant system permissions (Camera, Photo Library, Microphone & Speech Recognition, Notifications, Android Exact Alarms, and Health Connect / Apple Health with missing sub-permission labels), shows live status badges, provides an inline action button to request or open OS Settings for any non-granted permission, and refreshes automatically when `AppState` becomes `"active"`.

## Implementation plan

- [x] **Slice 1 — Connectivity monitor (`expo-network`) + pure state machine + YouTube-style global offline/online banner.**
  - **Files:** `apps/mobile/package.json`, `apps/mobile/src/lib/networkStateCore.ts`, `apps/mobile/src/lib/networkStateCore.test.ts`, `apps/mobile/src/lib/networkState.ts`, `apps/mobile/src/ui/ConnectivityBanner.tsx`, `apps/mobile/src/ui/index.ts`, `apps/mobile/src/app/_layout.tsx`
  - **Interfaces:** `NetworkBannerPhase`, `NetworkStateSnapshot`, `resolveIsOnline`, `nextBannerPhase`, `initNetworkMonitor`, `getIsOnline`, `checkIsOnlineNow`, `subscribeNetworkState`, `useNetworkState`, `ConnectivityBanner`
- [x] **Slice 2 — System Permissions audit & re-request in Privacy & Diagnostics (including `diana-speech` `getPermissions`).**
  - **Files:** `apps/mobile/modules/diana-speech/index.ts`, `apps/mobile/modules/diana-speech/index.web.ts`, `apps/mobile/modules/diana-speech/android/src/main/java/app/diana/calories/speech/DianaSpeechModule.kt`, `apps/mobile/modules/diana-speech/ios/DianaSpeechModule.swift`, `apps/mobile/src/features/settings/systemPermissionsCore.ts`, `apps/mobile/src/features/settings/systemPermissionsCore.test.ts`, `apps/mobile/src/features/settings/systemPermissions.ts`, `apps/mobile/src/features/settings/SystemPermissionsCard.tsx`, `apps/mobile/src/app/settings/privacy.tsx`
  - **Interfaces:** `getSpeechPermissions`, `SystemPermissionId`, `SystemPermissionStatus`, `SystemPermissionItem`, `resolvePermissionAction`, `loadAllSystemPermissions`, `requestSystemPermission`, `SystemPermissionsCard`
- [x] **Slice 3 — Persistent AI Credits cache + offline-aware AI Credits screen.**
  - **Files:** `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/aiFoodClient.test.ts`, `apps/mobile/src/features/settings/AiCreditsSettingsCard.tsx`, `apps/mobile/src/app/settings/ai-credits.tsx`
  - **Interfaces:** `serializeCachedAiCredits`, `parseCachedAiCredits`, `hydrateCachedAiCredits`, offline-gated `AiCreditsSettingsCard` with bottom offline warning and auto-refresh on reconnect
- [x] **Slice 4 — Online-gated Server Sync + Food Database update feedback + Recipe screen CSV cleanup.**
  - **Files:** `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - **Interfaces:** `SyncEngineOptions.isOnline`, `handleSyncOnline`, offline-gated `SyncStatusCard`, feedback-enabled & offline-gated `FoodDatabaseSettingsCard`, `PlanScreen` without recipe CSV button/sheet

## Shipped

- Added a shared connectivity monitor (`expo-network` + web `navigator.onLine` with sequence-guarded checks and reconnect listeners) in `apps/mobile/src/lib/networkStateCore.ts` and `networkState.ts` (8 unit tests) and a YouTube-style global `ConnectivityBanner` (`No internet connection` red band while offline, 3-second `Back online` green band on reconnect, status-bar contrast aware, and top-inset coordinated in `Screen.tsx` without affecting full-screen `Sheet` modals).
- Persisted AI Credits snapshots per `ownerId` in `AsyncStorage` (`aiFoodClient.ts`), kept cached `balance`, `totalSpent`, and 7-day usage consistent after scans, wired cache clearing (`resetAiCreditsCache`) into account deletion (`deleteAccountCore.ts` / `authStore.ts`), and updated `AiCreditsSettingsCard` and `ai-credits.tsx` to skip offline fetches, render cached credits with a calm offline warning below, disable refresh while offline, and auto-refresh on reconnect.
- Gated `SyncEngine` push and pull (including mid-request offline drops and reconnect-during-pull handling) on connectivity (`syncEngine.ts`, `syncClient.ts`, `_layout.tsx`), and updated `SyncStatusCard` to display an `Offline` badge instead of raw network errors and disable network actions while offline.
- Propagated `curatedRefreshStatus` through `getPolishFoodDatabaseStats` (`foodSearch.ts`) and updated `FoodDatabaseSettingsCard` to disable `Update Food Database` offline and display explicit inline success/warning/error feedback when updating online.
- Added non-prompting `getPermissions()` to `diana-speech` (Android, iOS, and Web via `navigator.permissions`) and added `SystemPermissionsCard` to **Settings → Privacy & Diagnostics** listing Camera, Photo Library (including iOS limited access), Microphone & Speech Recognition, Notifications, Android Exact Alarms, and Health Connect / Apple Health with live status badges, inline `Allow` / `Re-request` / `Open Settings` actions, and automatic foreground refresh.
- Removed the header `CSV` button, `"& CSV"` subtitle text, empty-state `"Import Recipes CSV"` button, and `RecipeCsvSheet` mount from `PlanScreen` (plus unused single-recipe CSV props from `RecipeDetailSheet` and `RecipeCsvSheet`), keeping Recipe CSV exclusively under **Settings → Import, Export & Data**.
