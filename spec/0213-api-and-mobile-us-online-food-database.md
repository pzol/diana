---
id: 0213-api-and-mobile-us-online-food-database
title: Rename Food Database menu and add opt-in Open Food Facts US online search
status: release
build: 55
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, food-database, openfoodfacts, us, search, barcode, settings, sync]
---

# Rename Food Database menu and add opt-in Open Food Facts US online search

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0211-api-and-mobile-curated-food-sql-overlay.md](./0211-api-and-mobile-curated-food-sql-overlay.md)

## Brief

### Why

- **The Settings label is overly region-specific now that Diana supports multiple food sources.** Calling the hub row, subscreen header, and card **Polish Food Database** implies the app can only ever search Polish catalogs.
- **Users logging US-packaged foods or UPC barcodes hit dead ends.** When eating US supermarket products (e.g., Trader Joe's, Kirkland, Chobani, Fairlife, or US protein bars), the Polish SQLite catalog and Open Food Facts Poland frequently miss items or return sparse results.
- **US results must stay opt-in so Polish search stays fast and uncluttered.** Users who only shop in Poland should not get US branded noise or extra upstream latency by default.

### What

#### 1. Rename Settings Menu, Subscreen & Card (`apps/mobile`)

- Rename **Polish Food Database** to **Food Database** in:
  - `More & Settings` hub row (`MoreHubScreen`, under `FOOD & DATA`).
  - Settings subscreen header (`/settings/food-database`).
  - Main card heading in `FoodDatabaseSettingsCard` (the inner stats box stays explicitly labeled `POLISH CATALOG` / `On-Device SQLite (Offline PL)` so users still see what is stored offline).
  - Entry search/scanner copy where appropriate (e.g., `AddFoodSheet` lookup label and `BarcodeScannerSheet` subtitle).

#### 2. Opt-In Open Food Facts US Toggle (Default Off)

Add a second online database switch directly below **Open Food Facts Poland (online)** in `FoodDatabaseSettingsCard`:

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
│ Recents: 100 · Custom foods: 1                         │
└────────────────────────────────────────────────────────┘
```

- **Default:** `usOnlineFoodDbEnabled: false` (off for both new installs and existing users upgrading).
- **Persistence & Sync:** Stored alongside `onlineFoodDbEnabled` in `FoodLogState` (AsyncStorage + local SQLite core) and synced as an optional boolean preference (`syncDiff` / `syncPull`) so older clients remain backward-compatible.
- **Hub subtitle (`MoreHubScreen`):** Summarizes active online sources concisely (e.g., `OFF PL on`, `OFF PL & US on`, `OFF US on`, or `Offline only`).

#### 3. US Online Search & Barcode Lookup (`packages/contracts`, `apps/api`, `apps/mobile`)

- **Shared source & mapping (`@diana/contracts`):**
  - Extend `FoodSourceSchema` with `"openfoodfacts-us"` (displayed with an `OFF US` badge in food rows and meal forms).
  - Support a US country scope in Open Food Facts Search-a-licious queries (`countries:"en:united-states"`), preferring English `product_name`, ranking US hits first, and tagging mapped items with `source: "openfoodfacts-us"`.
- **Search behavior when `usOnlineFoodDbEnabled` is ON:**
  - Works in both `AddFoodSheet` and `EditMealSheet` (and works even if `Open Food Facts Poland (online)` is turned off).
  - **Ranking & merging:** Preserves ADR-0002's priority order: **Recents → Custom foods → Curated / Polish staples → Polish SQLite / OFF Poland → OFF US**.
  - **No premature SQLite short-circuit:** On native devices, when `usOnlineFoodDbEnabled` is ON, do not skip the US online query just because the on-device Polish SQLite catalog returned a few hits; instead, merge deduplicated OFF US results (by barcode and ID) after Polish hits up to the result limit.
  - **BFF (`apps/api`):** `GET /api/foods/search` accepts an optional `us=1` query parameter (default off) to include Open Food Facts US hits, and `GET /api/foods/barcode/[code]` accepts `us=1` to fall back to `https://us.openfoodfacts.org/api/v2/product/<code>.json` when Polish sources miss.
  - **Direct fallback (`apps/mobile`):** When the BFF is unreachable/skipped and `usOnlineFoodDbEnabled` is ON, mobile queries Search-a-licious (US-scoped) and `https://us.openfoodfacts.org/api/v2/product/<code>.json` directly, using the existing LRU + TTL cache keyed by the US toggle state.
- **Search behavior when `usOnlineFoodDbEnabled` is OFF (default):**
  - Zero extra network requests; behavior is identical to today.

#### Worked Example

- User has `Open Food Facts Poland (online)` **ON** and turns `Open Food Facts US (online)` **ON**.
- User searches `"chobani"`:
  1. Local recents, custom foods, curated staples, and on-device Polish SQLite return 0 hits.
  2. Online search queries OFF Poland and OFF US (scoped to `countries:"en:united-states"`).
  3. Results show Chobani products tagged with `OFF US` and their per-100g macros + US serving sizes.
- User searches `"skyr"`:
  1. Polish staples and on-device Polish SQLite hits appear first (`PL`, `OFF PL`), followed by deduplicated US Skyr products (`OFF US`) up to the search limit.
- User scans a US 12-digit UPC barcode not present in the Polish catalog:
  1. Local SQLite and OFF Poland miss; fallback queries `us.openfoodfacts.org` and returns the product tagged `OFF US`.

### What it costs

- **No infrastructure or credential cost.** Uses the public Open Food Facts Search-a-licious and `us.openfoodfacts.org` APIs with the existing `DianaCalorieTracker/1.0` User-Agent, timeouts, and in-memory TTL caches.
- **Zero cost when off (default):** No extra requests or latency unless the user explicitly enables the US toggle.
- **Minor contract addition:** Adds `"openfoodfacts-us"` to `FoodSourceSchema` and an optional `usOnlineFoodDbEnabled` boolean to synced preferences. **Rollout note:** Update all of a user's devices to this release (and deploy the API) before turning on the US toggle, since older app builds reject `"openfoodfacts-us"` entries during `FoodEntrySchema` validation in `syncPull`.

## Requirements

1. **Menu & screen rename:** `MoreHubScreen` row title, `/settings/food-database` subscreen header, and `FoodDatabaseSettingsCard` heading read **Food Database** instead of *Polish Food Database*, while the offline stats panel remains clearly labeled `POLISH CATALOG`. `AddFoodSheet` lookup action reads **Lookup in Food Database** and `BarcodeScannerSheet` subtitle reflects enabled online sources.
2. **Opt-in US online toggle (default off):** `FoodDatabaseSettingsCard` displays an **Open Food Facts US (online)** toggle (`Searches us.openfoodfacts.org for US supermarket products & UPC barcodes.`) backed by `usOnlineFoodDbEnabled` in `FoodLogState`, defaulting to `false`, persisted locally (AsyncStorage + SQLite core) and synced as an optional preference. `MoreHubScreen` subtitle summarizes active online sources cleanly.
3. **US contract & Open Food Facts helpers:** `FoodSourceSchema` accepts `"openfoodfacts-us"`. `@diana/contracts` exposes US-scoped Open Food Facts query builders (`countries:"en:united-states"`), US hit detection and region classification (`resolveOffProductRegion`), shared deduplication/merge (`mergeUniqueFoods`), and mapping with `source: "openfoodfacts-us"` preferring English `product_name` and English serving labels (`serving (N g)`).
4. **API BFF opt-in US search & barcode fallback:** `GET /api/foods/search` accepts optional `us=1` (default off) to merge deduplicated Open Food Facts US results after Polish hits. `GET /api/foods/barcode/[code]` accepts optional `us=1` (default off) to fall back to `https://us.openfoodfacts.org/api/v2/product/<code>.json` (covering UPC-A / EAN-13 candidates) when Polish sources miss.
5. **Mobile search & barcode integration:** When `usOnlineFoodDbEnabled` is `true`, `AddFoodSheet`, `EditMealSheet`, and `BarcodeScannerSheet` include Open Food Facts US results (via BFF `?us=1` or direct Search-a-licious / `us.openfoodfacts.org` fallback) without premature on-device SQLite short-circuiting, keeping priority order **Recents → Custom → Curated/Polish staples → Polish SQLite/OFF PL → OFF US** and deduplicating by barcode/id. When `false`, zero US network requests are made.
6. **UI source badge:** `sourceBadgeLabel` renders `"OFF US"` for `"openfoodfacts-us"` without breaking exhaustive switch checks.

## Implementation plan

- [x] **Slice 1 — Contracts: `openfoodfacts-us` source & US Open Food Facts helpers**
  - `Files`: `packages/contracts/src/schemas.ts`, `packages/contracts/src/offSearch.ts`, `packages/contracts/src/offSearch.test.ts`
  - `Interfaces`: Extend `FoodSourceSchema` with `"openfoodfacts-us"`; add `OffRegion` (`"pl" | "us"`), `OFF_BARCODE_FIELDS`, region-scoped `buildOffSearchQuery` / `buildOffBroadTokenQuery`, `isUsOffHit`, `resolveOffProductRegion`, `dedupeOffHitsByCode`, `mergeUniqueFoods`, and region-aware `mapOffProductToFoodItem(product, region?)`.
- [x] **Slice 2 — API BFF: opt-in `?us=1` search & barcode fallback**
  - `Files`: `apps/api/src/lib/openFoodFacts.ts`, `apps/api/src/lib/openFoodFacts.test.ts`, `apps/api/src/app/api/foods/search/route.ts`, `apps/api/src/app/api/foods/barcode/[code]/route.ts`
  - `Interfaces`: Add `includeUs?: boolean` to `searchPolishFoods` and `lookupPolishBarcode`, cache PL and US upstream results independently, merge/dedupe US hits after Polish hits, fall back to `us.openfoodfacts.org` on barcode miss, and parse `us=1` in both route handlers.
- [x] **Slice 3 — Mobile state, sync, and food search/barcode client**
  - `Files`: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogStore.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/foodSearch.ts`, `apps/mobile/src/lib/foodSearch.test.ts`, `apps/mobile/src/features/shared/mealFormHelpers.ts`
  - `Interfaces`: Add `usOnlineFoodDbEnabled: boolean` (default `false`) to `FoodLogState`, persistence, and optional sync payload; add `usEnabled?: boolean` to `searchRemotePolishFoods` and `lookupBarcodePolish` with merged non-short-circuiting US search and `us.openfoodfacts.org` barcode fallback; add `"openfoodfacts-us"` case to `sourceBadgeLabel`.
- [x] **Slice 4 — Mobile UI: rename to Food Database, add US toggle, wire sheets**
  - `Files`: `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/settings/food-database.tsx`, `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/plan/EditMealSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - `Interfaces`: Rename menu/header/card to **Food Database**, add **Open Food Facts US (online)** `Switch` (default off), update hub subtitle, and pass `usOnlineFoodDbEnabled` through `AddFoodSheet`, `EditMealSheet`, and `BarcodeScannerSheet`.

## Shipped

- Extended `@diana/contracts` (`FoodSourceSchema`, `offSearch.ts`) with `"openfoodfacts-us"`, shared `OFF_BARCODE_FIELDS`, region-scoped `buildOffSearchQuery` / `buildOffBroadTokenQuery`, `isUsOffHit`, `resolveOffProductRegion`, `dedupeOffHitsByCode`, `mergeUniqueFoods` (with `secondaryReserve`), and English-preferring `mapOffProductToFoodItem(product, "us")`.
- Added opt-in `us=1` and `pl=0` support to `GET /api/foods/search` and `GET /api/foods/barcode/[code]` (`apps/api/src/lib/openFoodFacts.ts`), reclassifying US-only hits from unscoped PL queries, reserving US result slots, falling back to `us.openfoodfacts.org` on barcode miss/degradation, and returning `remoteStatus: "degraded"` on partial region failures.
- Added persisted and synced `usOnlineFoodDbEnabled` (default `false`) in `apps/mobile` (`foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`, `syncDiff`, `syncPull`), wired `pl=0` / `us=1` BFF and direct US search/barcode fallback with a 3.5 s shared direct US timeout budget and source-split native US slot reservation in `foodSearch.ts`, and added the `OFF US` badge in `sourceBadgeLabel`.
- Renamed *Polish Food Database* to **Food Database** across `MoreHubScreen`, `/settings/food-database`, `FoodDatabaseSettingsCard`, and entry lookup/scanner copy, added the **Open Food Facts US (online)** switch (default off), and wired `usOnlineFoodDbEnabled` / `onlineFoodDbEnabled` through `AddFoodSheet`, `BarcodeScannerSheet`, `EditMealSheet`, `PlanScreen`, and `TimelineScreen`.
