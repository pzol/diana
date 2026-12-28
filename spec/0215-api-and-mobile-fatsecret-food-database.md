---
id: 0215-api-and-mobile-fatsecret-food-database
title: Add opt-in FatSecret Platform API food database
status: release
build: 58
created: 2026-12-27
updated: 2026-12-28
owner: pzol
tags: [api, mobile, contracts, food-database, fatsecret, oauth2, search, barcode, settings, sync]
---

# Add opt-in FatSecret Platform API food database

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0213-api-and-mobile-us-online-food-database.md](./0213-api-and-mobile-us-online-food-database.md), [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md)

## Brief

### Why

- **Open Food Facts leaves noticeable gaps for generic restaurant meals, branded snacks, and international packaged foods.** Crowd-sourced OFF entries can have missing servings, incomplete extended nutrients, or sparse coverage for non-PL branded and chain foods.
- **Users who already have FatSecret Platform API credentials want to opt in to FatSecret's structured food catalog without slowing down or cluttering default Polish search.** FatSecret provides rich household serving sizes and standardized nutrition data, but it must remain opt-in so default offline-first Polish search stays fast and quota-safe.
- **FatSecret OAuth 2.0 credentials cannot ship in the mobile binary.** FatSecret's `client_credentials` flow requires a confidential `client_secret` (and server IP allowlisting), so all FatSecret requests must be proxied through the Diana API BFF.

### What

#### 1. Opt-In FatSecret Toggle in Food Database Settings (`apps/mobile`)

Add a third online database switch directly below **Open Food Facts US (online)** in `FoodDatabaseSettingsCard`:

```text
← Food Database

┌────────────────────────────────────────────────────────┐
│ Food Database                           37 568 foods   │
│ ┌────────────────────────────────────────────────────┐ │
│ │ POLISH CATALOG            LAST UPDATED             │ │
│ │ 37 447 products           20 Dec 2026, 14:23       │ │
│ │ On-Device SQLite (PL)     +120 PL staples · 1 cust │ │
│ │ [ ↻ Update Food Database ]                         │ │
│ └────────────────────────────────────────────────────┘ │
│                                                        │
│ Open Food Facts Poland (online)                  [ON]  │
│ Searches pl.openfoodfacts.org for Polish supermarket   │
│ products & EAN barcodes.                               │
│                                                        │
│ Open Food Facts US (online)                     [OFF]  │
│ Searches us.openfoodfacts.org for US supermarket       │
│ products & UPC barcodes.                               │
│                                                        │
│ FatSecret (online)                              [OFF]  │
│ Searches FatSecret via Diana API for branded,          │
│ generic, and restaurant foods.                         │
│                                                        │
│ Recents: 100 · Custom foods: 1                         │
└────────────────────────────────────────────────────────┘
```

- **Default:** `fatSecretOnlineFoodDbEnabled: false` (off for both new installs and existing users upgrading).
- **Persistence & Sync:** Stored alongside `onlineFoodDbEnabled` and `usOnlineFoodDbEnabled` in `FoodLogState` (AsyncStorage + local SQLite core) and synced as an optional boolean preference (`syncDiff` / `syncPull`) for backward compatibility.
- **Hub subtitle (`MoreHubScreen`):** Summarizes all active online sources concisely (e.g., `OFF PL on`, `OFF PL & FatSecret on`, `OFF PL, US & FatSecret on`, `FatSecret on`, or `Offline only`).
- **Attribution:** When FatSecret is enabled (or FatSecret results are shown), include lightweight FatSecret attribution copy as required by FatSecret's free/Basic terms.

#### 2. Server-Side FatSecret OAuth 2.0 Client & BFF Integration (`apps/api`)

- **Configuration (server-only env vars, never exposed to mobile):**
  - `FATSECRET_CLIENT_ID` and `FATSECRET_CLIENT_SECRET` (required to activate FatSecret on the BFF).
  - Optional `FATSECRET_SCOPE` (defaults to `"basic"`; can be expanded to e.g. `"basic premier barcode localization"` when provisioned on the FatSecret account).
  - Optional `FATSECRET_REGION` / `FATSECRET_LANGUAGE` (only sent when `localization` scope is configured).
  - When credentials are not configured on the server, FatSecret queries gracefully return zero items without breaking Polish/US search (reporting `remoteStatus: "degraded"` only if FatSecret was the sole requested online source or an active upstream call failed).
- **OAuth 2.0 Token Cache:**
  - Server exchanges `FATSECRET_CLIENT_ID` + `FATSECRET_CLIENT_SECRET` via `POST https://oauth.fatsecret.com/connect/token` (`grant_type=client_credentials`, HTTP Basic auth) and caches the bearer token in memory until shortly before `expires_in` (e.g., 60 s safety margin), coalescing concurrent token refreshes.
- **Search (`GET /api/foods/search?fs=1`):**
  - Accepts an optional `fs=1` query parameter (default off).
  - On `basic` scope, calls `foods.search` (v1) to retrieve candidate `food_id`s and hydrates top hits via cached parallel `food.get.v4` calls (falling back to parsing `Per Ng` / `Per Nml` `food_description` summaries when needed) so every result gets accurate `per100g` macros, extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`), and household servings. When `premier` is configured in `FATSECRET_SCOPE`, uses `foods.search.v3` directly in a single call.
  - Caches search responses and per-`food_id` detail lookups in memory with TTL + in-flight request coalescing, and maps responses into Diana `FoodItem` records tagged `source: "fatsecret"`.
- **Barcode Lookup (`GET /api/foods/barcode/[code]?fs=1`):**
  - Accepts an optional `fs=1` query parameter (default off).
  - Only attempts FatSecret barcode lookup (`food.find_id_for_barcode` / GTIN-13 padded) when `barcode` is included in `FATSECRET_SCOPE` and Polish/US sources missed; otherwise skips cleanly so Basic-tier keys never trigger authorization errors on barcode scans.

#### 3. Shared Contract, Normalization & Mobile Search (`packages/contracts`, `apps/mobile`)

- **Shared source & badge (`@diana/contracts` + `apps/mobile`):**
  - Extend `FoodSourceSchema` with `"fatsecret"`.
  - Display a `"FatSecret"` badge in food rows and meal forms (`sourceBadgeLabel`).
- **Macro & serving normalization (worked example):**
  - FatSecret servings report `metric_serving_amount` + `metric_serving_unit` (`g` or `ml`, treated as `1 g/ml` for liquid density fallback) alongside `calories`, `protein`, `fat`, `carbohydrate`, `fiber`, `sugar`, `saturated_fat`, and `sodium` (mg → `salt = sodium_mg * 2.5 / 1000` g).
  - Example: a FatSecret item has a serving `"1 cup"` with `metric_serving_amount: 240`, `metric_serving_unit: "g"`, `calories: 140`, `protein: 14`, `fat: 4`, `carbohydrate: 12`, `fiber: 0`, `sugar: 10`, `saturated_fat: 2.5`, `sodium: 120` (mg).
    - `per100g`: `kcal = 140 * 100 / 240 = 58.3`, `protein = 5.8`, `fat = 1.7`, `carbs = 5.0`, `sugars = 4.2`, `saturatedFat = 1.0`, `salt = (120 * 2.5 / 1000) * 100 / 240 = 0.13`.
    - `servings`: `[{ id: "g", label: "g", grams: 1 }, { id: "g100", label: "100 g", grams: 100 }, { id: "fs-<serving_id>", label: "1 cup (240 g)", grams: 240 }]`.
  - Items with no gram/ml metric serving and no parseable per-100g summary are skipped rather than inventing bogus gram weights.
- **Ranking, merging & no direct mobile fallback:**
  - Priority order preserves ADR-0002: **Recents → Custom foods → Curated / Polish staples → Polish SQLite / OFF Poland → OFF US → FatSecret**.
  - On native devices, when `fatSecretOnlineFoodDbEnabled` is ON, mobile sends `fs=1` to the Diana BFF without premature SQLite short-circuiting, merging deduplicated FatSecret results (by barcode and ID) after Polish/US hits up to the result limit.
  - FatSecret is **BFF-only**: if the BFF is unreachable/skipped, mobile does not attempt a direct FatSecret call (since credentials live exclusively on the server).
  - When `fatSecretOnlineFoodDbEnabled` is OFF (default), zero FatSecret requests are made and behavior is unchanged.

### What it costs

- **Server credentials & IP allowlist:** Requires `FATSECRET_CLIENT_ID` and `FATSECRET_CLIENT_SECRET` in `apps/api` server environment (never committed to git, never bundled in mobile) and registering the API server's outbound IP(s) in the FatSecret Platform developer portal.
- **Upstream quota & tier limits:** FatSecret Basic tier is capped at 5,000 calls/day (US English dataset, no barcode scope); barcode lookup and non-US localization require FatSecret Premier/Premier Free provisioning. Server-side TTL caching + in-flight coalescing + default-off toggle keep daily call volume minimal.
- **Attribution requirement:** Basic and Premier Free tiers require displaying FatSecret attribution ("Powered by FatSecret").
- **Contract rollout note:** Adds `"fatsecret"` to `FoodSourceSchema` and an optional `fatSecretOnlineFoodDbEnabled` boolean to synced preferences. Update all of a user's devices to this release (and deploy the API) before enabling FatSecret, as older app builds reject `"fatsecret"` entries during `FoodEntrySchema` validation in `syncPull`.

## Requirements

1. **Contracts (`@diana/contracts`):**
   - `FoodSourceSchema` accepts `"fatsecret"`.
   - `computeAvailableCarbs` treats `"fatsecret"` as US-style total carbs (subtracting dietary fiber to compute available carbs, matching `"openfoodfacts-us"`).
   - Pure FatSecret mapping helpers normalize FatSecret food objects (both structured `servings.serving` from `food.get.v4` / `foods.search.v3` and `Per Ng`/`Per Nml` `food_description` fallbacks from `foods.search`) into valid `FoodItem` records with `id: "fs-<food_id>"`, `source: "fatsecret"`, accurate `per100g` macros + extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt` from `sodium` mg × 2.5 / 1000), and gram-based `servings` (always including `g` and `100 g`), skipping items with no valid gram/ml weight.
2. **API BFF FatSecret client & routes (`apps/api`):**
   - Server-only env vars `FATSECRET_CLIENT_ID`, `FATSECRET_CLIENT_SECRET`, optional `FATSECRET_SCOPE` (default `"basic"`), `FATSECRET_REGION`, and `FATSECRET_LANGUAGE` drive OAuth 2.0 `client_credentials` token acquisition (`POST https://oauth.fatsecret.com/connect/token`) with in-memory TTL caching (60 s safety margin) and in-flight coalescing.
   - `GET /api/foods/search` accepts optional `fs=1` (default off) to include FatSecret results merged and deduplicated after Polish and US hits (with reserved secondary slots when combined with PL/US). On `basic` scope, uses `foods.search` + cached parallel `food.get.v4` hydration; on `premier` scope, uses `foods.search.v3`.
   - `GET /api/foods/barcode/[code]` accepts optional `fs=1` (default off) and only queries FatSecret barcode lookup (`food.find_id_for_barcode.v3` with GTIN-13 padding) when `barcode` is present in `FATSECRET_SCOPE` and Polish/US sources missed.
   - Missing credentials or upstream failures never crash or break Polish/US search; `remoteStatus` accurately reports `"degraded"` when an enabled FatSecret upstream call fails or FatSecret is the only enabled online source and unconfigured/failing.
   - Unit tests cover OAuth token caching/coalescing, `foods.search` + `food.get.v4` hydration, `foods.search.v3` when `premier` scope is set, barcode gating by `barcode` scope, error/degraded handling, and zero FatSecret calls when `fs` is omitted.
3. **Mobile state, sync & search client (`apps/mobile`):**
   - `FoodLogState` adds `fatSecretOnlineFoodDbEnabled: boolean` (default `false`), persisted locally (AsyncStorage + SQLite core), defensively hydrated on legacy payloads, and synced as an optional boolean preference (`syncDiff` / `syncPull`).
   - `searchRemotePolishFoods` and `lookupBarcodePolish` accept `fatSecretEnabled?: boolean`, key caches by all three source flags (`onlineEnabled`, `usEnabled`, `fatSecretEnabled`), pass `&fs=1` to the BFF without premature on-device SQLite short-circuiting when `fatSecretEnabled` is `true`, reserve FatSecret slots when merging with native SQLite results, and never attempt direct mobile-to-FatSecret calls if the BFF is unreachable/skipped.
   - `sourceBadgeLabel` renders `"FatSecret"` for `"fatsecret"` without breaking exhaustive switch checks.
4. **Mobile UI (`apps/mobile`):**
   - `FoodDatabaseSettingsCard` adds the **FatSecret (online)** `Switch` directly below **Open Food Facts US (online)**, plus lightweight FatSecret attribution when enabled.
   - `MoreHubScreen` summarizes all active online sources cleanly (`OFF PL`, `OFF US`, `FatSecret`, or `Offline only`).
   - `AddFoodSheet`, `EditMealSheet`, `BarcodeScannerSheet`, `PlanScreen`, and `TimelineScreen` pass `fatSecretOnlineFoodDbEnabled` through search, barcode lookup, and active-source copy.

## Implementation plan

- [x] **Slice 1 — Contracts: `fatsecret` source, GI available-carbs rule & FatSecret food mapper**
  - `Files`: `packages/contracts/src/schemas.ts`, `packages/contracts/src/glycemicIndex.ts`, `packages/contracts/src/glycemicIndex.test.ts`, `packages/contracts/src/glycemicIndex.property.test.ts`, `packages/contracts/src/fatSecret.ts`, `packages/contracts/src/fatSecret.test.ts`, `packages/contracts/src/index.ts`
  - `Interfaces`: Extend `FoodSourceSchema` with `"fatsecret"`; update `computeAvailableCarbs` in `glycemicIndex.ts` for `"fatsecret"`; add `FatSecretFoodSummary`, `FatSecretServing`, `FatSecretFoodDetail`, `parseFatSecretDescription`, and `mapFatSecretFoodToFoodItem` in `fatSecret.ts`.
- [x] **Slice 2 — API BFF: FatSecret OAuth 2.0 client, search hydration, barcode fallback & route wiring**
  - `Files`: `apps/api/src/lib/fatSecret.ts`, `apps/api/src/lib/fatSecret.test.ts`, `apps/api/src/lib/openFoodFacts.ts`, `apps/api/src/lib/openFoodFacts.test.ts`, `apps/api/src/app/api/foods/search/route.ts`, `apps/api/src/app/api/foods/barcode/[code]/route.ts`
  - `Interfaces`: Implement `isFatSecretConfigured`, `searchFatSecretFoods`, `lookupFatSecretBarcode`, `clearFatSecretCaches` in `fatSecret.ts`; extend `searchPolishFoods` and `lookupPolishBarcode` with `includeFatSecret?: boolean`; parse `fs=1` in both route handlers.
- [x] **Slice 3 — Mobile state, sync, search client & source badge**
  - `Files`: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogStore.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/lib/foodSearch.ts`, `apps/mobile/src/lib/foodSearch.test.ts`, `apps/mobile/src/features/shared/mealFormHelpers.ts`
  - `Interfaces`: Add `fatSecretOnlineFoodDbEnabled: boolean` (default `false`) to `FoodLogState`, persistence, and optional sync payload; extend `searchRemotePolishFoods` and `lookupBarcodePolish` with `fatSecretEnabled?: boolean`; add `"fatsecret"` case to `sourceBadgeLabel`.
- [x] **Slice 4 — Mobile UI: FatSecret toggle, attribution, hub subtitle & sheet wiring**
  - `Files`: `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/plan/EditMealSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - `Interfaces`: Add **FatSecret (online)** `Switch` + attribution in `FoodDatabaseSettingsCard`, update `MoreHubScreen` food DB subtitle helper, and wire `fatSecretOnlineFoodDbEnabled` through `AddFoodSheet`, `BarcodeScannerSheet`, `EditMealSheet`, `PlanScreen`, and `TimelineScreen`.

## Shipped

- Extended `@diana/contracts` (`FoodSourceSchema`, `glycemicIndex.ts`, `offSearch.ts`, `fatSecret.ts`) with `"fatsecret"`, US-style available-carb fiber subtraction for FatSecret foods, shared `toNonNegativeNumber`, and defensive FatSecret mappers (`parseFatSecretDescription`, `mapFatSecretFoodToFoodItem`) producing `g`, `100 g`, and deduplicated household servings plus extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`).
- Added server-only FatSecret OAuth 2.0 `client_credentials` integration in `apps/api` (`fatSecret.ts`, shared `ttlCache.ts`) with token/search/detail TTL caching, request coalescing, per-UTC-day upstream call budgeting, `foods.search` + cached parallel `food.get.v4` hydration on `basic` scope (and `foods/search/v3` / `barcode/find-by-id/v3` when `premier`/`barcode` scopes are configured), a stricter `foods-fatsecret` rate-limit bucket (15 req/min), and opt-in `?fs=1` support in `GET /api/foods/search` and `GET /api/foods/barcode/[code]`.
- Added persisted and backward-compatibly synced `fatSecretOnlineFoodDbEnabled` (default `false`) in `apps/mobile` (`foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`, `syncDiff`, `syncPull`), wired BFF-only `&fs=1` search/barcode lookup and non-short-circuiting native SQLite merging with unique-item slot reservation in `foodSearch.ts`, and added the `FatSecret` badge in `sourceBadgeLabel`.
- Added the **FatSecret (online)** toggle and attribution in `FoodDatabaseSettingsCard`, updated `MoreHubScreen` active-source summary, and wired `fatSecretOnlineFoodDbEnabled` and conditional FatSecret attribution through `AddFoodSheet`, `EditMealSheet`, `BarcodeScannerSheet`, `PlanScreen`, and `TimelineScreen` while preserving pre-0215 copy when FatSecret is off.
