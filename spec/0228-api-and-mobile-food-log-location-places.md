---
id: 0228-api-and-mobile-food-log-location-places
title: Food log location tagging with Google Places lookup
status: release
build: 75
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [api, mobile, contracts, location, google-places, food-log, timeline, privacy, sync, ux]
---

# Food log location tagging with Google Places lookup

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0140-mobile-offline-ux-permissions-and-recipe-cleanup.md](./0140-mobile-offline-ux-permissions-and-recipe-cleanup.md), [0162-mobile-entry-edit-unlocked-macros-and-date-picker.md](./0162-mobile-entry-edit-unlocked-macros-and-date-picker.md), [0224-api-and-mobile-required-api-version-check.md](./0224-api-and-mobile-required-api-version-check.md)

## Brief

### Why

- **Where you eat strongly shapes what and how much you eat.** Remembering whether a meal happened at home, at the office, at a specific restaurant, or at a cafe makes the food log far more useful for spotting dining-out habits, travel days, and recurring meal spots.
- **Manual tagging has too much friction.** Users rarely type a restaurant name after logging lunch; automatic foreground location capture paired with a Google Places lookup makes place tagging effortless while keeping food logging instant.
- **Location is sensitive data.** GPS lookup keys must stay server-side (`apps/api`), location capture must be opt-in with foreground-only OS permission ("When In Use"), and raw coordinates must never leak to friends, public shares, or telemetry.

### What

Add opt-in **automatic location capture and Google Places lookup** when logging food, and display the resolved place in the Food Log timeline and Entry Edit sheet.

```text
  User logs food (today, eaten)         apps/mobile (non-blocking)              apps/api (BFF proxy)
  ─────────────────────────────         ──────────────────────────              ────────────────────
  1. FoodEntry saved immediately   ──▶  2. If opt-in + permission granted:
     (zero added logging latency)          • Read foreground GPS (expo-location)
                                           • Reuse recent meal place if nearby
                                           • Otherwise POST /api/places/nearby ──▶ 3. Spatial TTL cache (~50m, 15m)
                                             (with requiredApiVersion)                • Google Places API (New)
                                        4. Patch entry/batch with `location`   ◀──    • Return top place + candidates
                                        5. Show `📍 Place Name` in Food Log
                                           (edit/change/clear in EntryEditSheet)
```

#### 1. Additive Data Model & Sync Compatibility (`@diana/contracts`)

- Add an optional `location` object (`FoodEntryLocationSchema`) to `FoodEntrySchema`:
  - `placeId?: string` — Google Places ID when resolved via Google Places.
  - `name: string` — human-readable place name (e.g., `"Pizzeria Napoli"`, `"Starbucks"`, `"Home"`, or neighborhood/city fallback).
  - `address?: string` — short formatted address or locality.
  - `category?: string` — primary place type (e.g., `"restaurant"`, `"cafe"`, `"bakery"`, `"grocery_store"`, `"home"`, `"other"`).
  - `lat?: number`, `lng?: number` — optional coordinates (omitted if manually typed without GPS or stripped when clearing).
  - `source: "google-places" | "manual" | "reverse-geocode"` — how the label was obtained.
  - `resolvedAt?: string` — ISO timestamp of resolution.
- Add an opt-in preference flag (`logFoodLocation: boolean`, default `false`) synced alongside existing user preferences.
- **Backwards compatibility:** Strictly additive optional fields on `FoodEntrySchema` and preferences; older mobile clients ignore unknown fields on `GET /api/sync/pull` and continue pushing legacy `food_entry` payloads without error.
- **Forward-safe API version check:** Bump `DIANA_API_VERSION` in `@diana/contracts` to `3` (`PLACES_REQUIRED_API_VERSION = 3`) so mobile calls to `/api/places/*` declare `requiredApiVersion` via `dianaApiFetch` / `requestAuthedJson`. Against an older un-updated server, background lookup degrades silently without errors and manual place search displays the standard "requires a newer server version" message.

#### 2. Google Places BFF Proxy (`apps/api`)

- Keep `GOOGLE_PLACES_API_KEY` strictly on `apps/api` (never bundled in mobile).
- Add authenticated, rate-limited endpoints:
  - `POST /api/places/nearby` — accepts `{ lat, lng, languageCode? }`, queries **Google Places API (New)** (`places.googleapis.com/v1/places:searchNearby`) with a minimal `X-Goog-FieldMask` (`places.id,places.displayName,places.shortFormattedAddress,places.primaryType,places.location`) to minimize billing tier and payload size. Prioritizes nearby dining/food venues (restaurants, cafes, bakeries, bars, supermarkets) within a tight radius (~100 m), returning the best match plus up to a few nearby candidates for quick correction. Falls back cleanly when no venue is within range.
  - `POST /api/places/search` — accepts `{ query, lat?, lng?, languageCode? }` for manual place search/correction from `EntryEditSheet` (using `places:searchText` biased around the entry's coordinates when present).
- **Cost & latency protection:**
  - In-memory spatial grid TTL cache (coordinates rounded to ~50 m grid cells, 15-minute TTL) so logging multiple foods during the same meal hits the cache instead of billing Google Places repeatedly.
  - Short upstream timeout (~4 s) and graceful degradation (`status: "unavailable" | "degraded"`) when `GOOGLE_PLACES_API_KEY` is unconfigured, offline, or rate-limited — food logging is never blocked.
- **Privacy:** Never persist raw GPS lookup requests in analytics, diagnostics, or server logs.

#### 3. Non-Blocking Mobile Capture & Preferences (`apps/mobile`)

- Install `expo-location` (`npx expo install expo-location`) and configure foreground-only ("When In Use") location permissions in `apps/mobile/app.json` (`NSLocationWhenInUseUsageDescription` on iOS; `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` on Android). Never request background location.
- **Opt-in & permissions UX:**
  - Add a **"Log Food Location"** toggle in Settings (`PrivacyDiagnosticsCard` / `PreferencesSettingsCard`) that requests foreground location permission when turned on.
  - Add **Location (When In Use)** status and action row to `SystemPermissionsCard`.
- **Automatic non-blocking capture:**
  - Trigger only when `logFoodLocation` is enabled, foreground permission is granted, and the user logs `status: "eaten"` entries for **today** (via Add Food, AI Food Photo, Barcode, Quick Add, Recipes, or copy-to-today). Skip `planned` entries and backdated/future dates so historical edits are not mis-tagged with the user's current location.
  - Save the `FoodEntry` locally first (instant UX), then asynchronously fetch a balanced-accuracy position (reusing a recent fix within ~2 minutes or an already-resolved place from the same meal/hour if nearby), resolve via `POST /api/places/nearby`, and patch the logged entry/batch with `location`.
  - If offline or the lookup fails, leave the entry cleanly saved without blocking or showing an error toast.

#### 4. Food Log Display, Editing & Sharing Privacy (`apps/mobile`, `apps/api`)

- **Food Log Timeline (`TimelineScreen`):**
  - Display a compact location tag (`📍 <Place Name>`) on the meal/hour group header when entries in that group share the same place, or on individual entry rows when items in the same hour were logged at different places.
- **Entry Edit Sheet (`EntryEditSheet`):**
  - Show the attached place name and short address (when present), with actions to **Change place** (choose from nearby candidates, search Google Places, or enter a custom label like `"Home"` / `"Office"`), **Add location** (for entries without one), or **Remove location**.
- **Friend logs & shared meals privacy:**
  - Strip `location` from friend food log responses and meal share snapshots by default so raw coordinates or home/work visits are never inadvertently shared with other users.

### What it costs

- **Native dependency & prebuild:** Adds `expo-location` and iOS/Android foreground location permission declarations in `apps/mobile/app.json`, requiring one `expo prebuild` pass for iOS and Android before the next native release.
- **External API & operator setup:** Requires enabling **Places API (New)** in Google Cloud and setting `GOOGLE_PLACES_API_KEY` in `apps/api` env. Minimal `X-Goog-FieldMask`, ~50 m server-side TTL caching, and client-side per-meal reuse keep API calls well within low-volume / free-tier usage.
- **Codebase footprint:** Small additive schema additions in `@diana/contracts` (`FoodEntryLocationSchema`, `DIANA_API_VERSION = 3`), two thin authenticated routes + Google Places client in `apps/api`, and a non-blocking location capture service + timeline pill / EntryEditSheet picker in `apps/mobile`.

## Requirements

- **R1 (Contracts, additive schema & API version bump):** `@diana/contracts` bumps `DIANA_API_VERSION` to `3` (`PLACES_REQUIRED_API_VERSION = 3`), exports `DEFAULT_LOG_FOOD_LOCATION = false`, `FoodEntryLocationSourceSchema` (`"google-places" | "manual" | "reverse-geocode"`), `FoodEntryLocationSchema` (`placeId?`, `name`, `address?`, `category?`, `lat?`, `lng?`, `source`, `resolvedAt?`), adds optional `location: FoodEntryLocationSchema.optional()` to `FoodEntrySchema`, and exports Places API request/response schemas (`NearbyPlacesRequestSchema`, `NearbyPlacesResponseSchema`, `SearchPlacesRequestSchema`, `SearchPlacesResponseSchema`, `PlaceCandidateSchema`). Existing legacy `food_entry` payloads without `location` remain valid.
- **R2 (Google Places BFF proxy & privacy):** `apps/api` exposes authenticated, rate-limited (`places` bucket) `POST /api/places/nearby` and `POST /api/places/search` backed by Google Places API (New) (`places.googleapis.com/v1/places:searchNearby` and `places:searchText`) using server-side `GOOGLE_PLACES_API_KEY`, minimal `X-Goog-FieldMask`, an in-memory ~50 m spatial TTL cache (15 min) + inflight coalescing, and non-fatal `status: "unavailable" | "degraded"` degradation when unconfigured or upstream fails. Raw coordinates are never logged or persisted in analytics/diagnostics, and `sanitizeFriendEntry` / meal shares never expose `location`.
- **R3 (Mobile opt-in, permissions & non-blocking capture):** `apps/mobile` installs `expo-location` with foreground-only iOS/Android permissions in `app.json`, persists and syncs `logFoodLocation` (default `false`) in `foodLogEngine` / `foodLogSqliteCore` / `syncDiff` / `syncPull`, exposes the **Log Food Location** toggle in `PrivacyDiagnosticsCard` and **Location (When In Use)** in `SystemPermissionsCard`, and asynchronously attaches a resolved `location` via `POST /api/places/nearby` (with `requiredApiVersion: PLACES_REQUIRED_API_VERSION`) only when `logFoodLocation` is enabled, foreground permission is granted, and `status: "eaten"` entries are logged for today (reusing recent nearby meal places, never delaying save, and silently degrading offline or against older servers).
- **R4 (Food Log timeline display & EntryEditSheet place picker):** `TimelineScreen` renders a compact `📍 <Place Name>` pill on the hour/meal header when entries in that group share a place, or a subtle per-row `📍 <Place Name>` tag when entries in the same hour have different places. `EntryEditSheet` displays the entry's place and lets the user pick from nearby Google Places candidates, search Google Places (showing clean `API_VERSION_UNSUPPORTED_MESSAGE` if server < v3), pick quick custom labels (`Home`, `Office`) or type a custom label, or remove the location.

## Implementation plan

### Task 1: Contracts (`@diana/contracts`) — location schema, Places API contracts & API v3
- [x] Add `FoodEntryLocationSchema`, `DEFAULT_LOG_FOOD_LOCATION`, optional `FoodEntrySchema.location`, Places API Zod schemas (`packages/contracts/src/places.ts`), and bump `DIANA_API_VERSION = 3` (`PLACES_REQUIRED_API_VERSION = 3`) with unit tests.
  - **Files:** `packages/contracts/src/apiVersion.ts`, `packages/contracts/src/apiVersion.test.ts`, `packages/contracts/src/schemas.ts`, `packages/contracts/src/places.ts`, `packages/contracts/src/places.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `FoodEntryLocation`, `FoodEntryLocationSchema`, `DEFAULT_LOG_FOOD_LOCATION`, `PLACES_REQUIRED_API_VERSION`, `PlaceCandidate`, `NearbyPlacesRequest`, `NearbyPlacesResponse`, `SearchPlacesRequest`, `SearchPlacesResponse`

### Task 2: API (`apps/api`) — Google Places BFF proxy, spatial cache & privacy invariants
- [x] Add `places` rate-limit bucket, Google Places API (New) client with ~50 m spatial TTL cache + inflight coalescing (`apps/api/src/lib/googlePlaces.ts`), `POST /api/places/nearby` and `POST /api/places/search` routes, and verify friend-log/share sanitization omits `location` and legacy sync compat tests stay green.
  - **Files:** `apps/api/src/lib/rateLimit.ts`, `apps/api/src/lib/googlePlaces.ts`, `apps/api/src/lib/googlePlaces.test.ts`, `apps/api/src/app/api/places/nearby/route.ts`, `apps/api/src/app/api/places/search/route.ts`, `apps/api/src/lib/friendsDb.test.ts`
  - **Interfaces:** `lookupNearbyPlaces`, `searchPlacesByText`, `POST /api/places/nearby`, `POST /api/places/search`

### Task 3: Mobile core — `expo-location`, store/sync persistence, non-blocking capture & Settings/Permissions
- [x] Install `expo-location` and configure foreground permissions in `apps/mobile/app.json`; wire `logFoodLocation` and `setEntryLocation` / `setEntriesLocation` through `foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`, `foodLogWebPersistence`, `syncDiff`, and `syncPull`; add `placesClient.ts` (using `requestAuthedJson` with `PLACES_REQUIRED_API_VERSION`) and `foodLocationCapture.ts` (non-blocking today-eaten capture + meal reuse); add Settings toggle in `PrivacyDiagnosticsCard`, search entry in `settingsSearchIndex`, and Location row in `SystemPermissionsCard`.
  - **Files:** `apps/mobile/package.json`, `apps/mobile/app.json`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/placesClient.ts`, `apps/mobile/src/lib/placesClient.test.ts`, `apps/mobile/src/lib/foodLocationCapture.ts`, `apps/mobile/src/lib/foodLocationCapture.test.ts`, `apps/mobile/src/features/settings/PrivacyDiagnosticsCard.tsx`, `apps/mobile/src/features/settings/systemPermissionsCore.ts`, `apps/mobile/src/features/settings/systemPermissions.ts`, `apps/mobile/src/features/settings/settingsSearchIndex.ts`
  - **Interfaces:** `fetchNearbyPlaces`, `searchPlaces`, `captureAndAttachFoodLocation`, `foodLogActions.setLogFoodLocation`, `foodLogActions.setEntriesLocation`

### Task 4: Mobile UI — Timeline location display & EntryEditSheet place picker
- [x] Add pure timeline location-grouping helper (`locationDisplayHelpers.ts` + tests) and render compact `📍 <Place Name>` pills on hour headers (shared place) or individual rows (mixed places) in `TimelineScreen`; add Location section + interactive Place Picker (nearby candidates, Google Places search with v3 unsupported fallback, quick `Home`/`Office` & custom label, remove) in `EntryEditSheet`.
  - **Files:** `apps/mobile/src/features/timeline/locationDisplayHelpers.ts`, `apps/mobile/src/features/timeline/locationDisplayHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/timeline/PlacePickerModal.tsx`
  - **Interfaces:** `resolveHourLocationDisplay`, `PlacePickerModal`

## Shipped

- Added additive, tolerant `FoodEntryLocationSchema` (`location` on `FoodEntrySchema`), `DEFAULT_LOG_FOOD_LOCATION = false`, Places API Zod schemas, and bumped `DIANA_API_VERSION = 3` (`PLACES_REQUIRED_API_VERSION = 3`) in `@diana/contracts`.
- Added server-side Google Places API (New) proxy (`POST /api/places/nearby` and `POST /api/places/search`) with `GOOGLE_PLACES_API_KEY`, minimal `X-Goog-FieldMask`, ~50 m / 15-minute in-memory spatial TTL caching, inflight coalescing, rate limiting, legacy `logFoodLocation` sync preference preservation, and verified friend-log/share location stripping in `apps/api`.
- Installed `expo-location` with foreground-only iOS/Android permissions, persisted and synced `logFoodLocation` and `entry.location`, added non-blocking today-eaten location capture with meal reuse and stale-edit guards, added the **Log Food Location** Settings toggle and **Location (When In Use)** permission row, hoisted shared meal locations onto **Food Log** hour headers (or per-row when mixed), and added an inline **Location** place picker (nearby candidates, Google Places search with v3 fallback, `Home`/`Office`/custom labels, and remove) in `EntryEditSheet`.
