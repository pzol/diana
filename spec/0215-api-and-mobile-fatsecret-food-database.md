---
id: 0215-api-and-mobile-fatsecret-food-database
title: Add opt-in FatSecret Platform API food database
status: spec
created: 2026-12-27
updated: 2026-12-27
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
  - Calls FatSecret food search (`foods.search.v3` / `foods.search` with `format=json`), caches results in memory with TTL + request coalescing, and maps responses into Diana `FoodItem` records tagged `source: "fatsecret"`.
  - When `foods.search` (Basic tier) returns only `food_description` summary strings without full structured servings, parses per-serving/per-100g macros cleanly (or enriches with structured serving data when `foods.search.v3` servings are present).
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
    - `servings`: `[{ id: "g100", label: "100 g", grams: 100 }, { id: "fs-<serving_id>", label: "1 cup (240 g)", grams: 240 }]`.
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

<!-- Filled in during Stage 2 (build). -->

## Implementation plan

<!-- Filled in during Stage 2 (build). -->

## Shipped

<!-- Filled in during Stage 4 (built). -->
