---
id: 0213-api-and-mobile-us-online-food-database
title: Rename Food Database menu and add opt-in Open Food Facts US online search
status: spec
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
- **Minor contract addition:** Adds `"openfoodfacts-us"` to `FoodSourceSchema` and an optional `usOnlineFoodDbEnabled` boolean to synced preferences.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
