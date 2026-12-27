---
id: 0211-api-and-mobile-curated-food-sql-overlay
title: Curated Diana food SQL overlay on top of Open Food Facts
status: built
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, food-database, sqlite, turso, search, polish]
---

# Curated Diana food SQL overlay on top of Open Food Facts

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Adding or correcting missing generic or local foods currently requires editing a hardcoded TypeScript array and shipping a new app release.** Bundled `POLISH_FOOD_STAPLES` in `@diana/contracts` is compiled into JS bundles, so missing produce (e.g. `mandarynka`, `pomelo`) or bad Open Food Facts entries cannot be fixed live.
- **Open Food Facts SQLite snapshots are disposable bulk imports.** `openfoodfacts-pl.sqlite` and `foods-pl.db` are overwritten whenever Open Food Facts is re-imported, so Diana-curated rows or overrides cannot live inside the OFF import tables without being wiped.
- **On-device OFF SQLite short-circuits remote search when any packaged item matches.** Searching for a fresh fruit like `pomelo` hits packaged beers in `foods-pl.db` and never reaches the server BFF, so a server-only overlay would remain invisible on mobile unless synced/cached on device.

### What

#### Architecture: Persistent `curated_foods` SQL overlay on top of OFF & bundled staples

```text
apps/api (libSQL / Turso — getDefaultSyncDb())
  └─ curated_foods table (persists across OFF re-imports)
       ├─ Queried FIRST by GET /api/foods/search, GET /api/foods/barcode/[code], and MCP search_foods
       ├─ Exposed via GET /api/foods/curated (ETag / versioned snapshot, public cacheable)
       └─ Managed via CLI (`npm run db:curated-foods -- list|upsert|delete`) or direct SQL

apps/mobile (local-first)
  ├─ Fetches GET /api/foods/curated on startup / foreground / Food Database Settings refresh
  ├─ Caches snapshot locally (AsyncStorage / SQLite) with ETag / version so offline search stays instant
  └─ Unified search & barcode precedence:
       1. Recent logged foods (existing)
       2. User's own Custom Foods (existing)
       3. Diana Curated SQL Overlay (`curated_foods`, cached on device)
       4. Bundled `POLISH_FOOD_STAPLES` (deduped by id so SQL overlay overrides staples)
       5. Open Food Facts (`foods-pl.db` / BFF SQLite / live OFF, deduped by barcode & name+brand)
```

#### SQL Overlay Schema (`apps/api`)

- New table `curated_foods` in the existing libSQL / Turso application database (`getDefaultSyncDb()`), initialized idempotently alongside existing tables:
  - `id TEXT PRIMARY KEY` (e.g. `diana-mandarynka` or an existing `pl-*` staple ID when overriding a bundled staple)
  - `name TEXT NOT NULL`, `brand TEXT`, `category TEXT`, `barcode TEXT` (indexed for exact EAN lookup)
  - `aliases_json TEXT NOT NULL DEFAULT '[]'`
  - `kcal_100g REAL NOT NULL`, `protein_100g REAL NOT NULL`, `fat_100g REAL NOT NULL`, `carbs_100g REAL NOT NULL`
  - Extended nutrients: `fiber_100g REAL`, `sugars_100g REAL`, `saturated_fat_100g REAL`, `salt_100g REAL`
  - `servings_json TEXT NOT NULL` (JSON array of `ServingOption`), `default_serving_id TEXT NOT NULL`, `default_amount REAL NOT NULL`
  - `search_text TEXT NOT NULL` (precomputed via `normalizePolish` over `name`, `brand`, `category`, `aliases` for fast diacritic-insensitive search)
  - `archived INTEGER NOT NULL DEFAULT 0` (soft-delete so removals propagate cleanly)
  - `updated_at TEXT NOT NULL`
- **Backward-compatible `FoodItem` contract:** Overlay items emit `source: "polish-staples"` so `FoodSourceSchema`, sync records, shared meals, and older mobile builds remain 100% compatible without a schema migration.

#### Precedence & Deduplication Rules

- **Search:** `curated_foods` matches rank ahead of `POLISH_FOOD_STAPLES` and Open Food Facts hits. If a `curated_foods` row shares an `id` with a bundled staple (or a `barcode` / normalized `name|brand` with an OFF hit), the curated row wins and the lower-precedence duplicate is suppressed.
- **Barcode lookup:** On both mobile (`lookupBarcodePolish`) and API (`lookupPolishBarcode`), exact barcode lookup checks `customFoods` → `curated_foods` → Open Food Facts, allowing curated rows to fix incorrect OFF barcodes immediately.
- **Offline safety:** If the server is unreachable or `curated_foods` is empty, mobile falls back seamlessly to its last cached overlay snapshot + bundled `POLISH_FOOD_STAPLES` + on-device `foods-pl.db` with zero blocking on the search hot path.

#### Operator Tooling & Visibility

- **CLI (`npm run db:curated-foods`):** Idempotent command to `list`, `upsert` (from a JSON file or flags, validated against `FoodItemSchema` / nutrient bounds), and `archive`/`delete` rows in `curated_foods` against the configured libSQL/Turso DB, automatically computing `search_text` and `updated_at`.
- **Food Database Settings (`apps/mobile`):** `FoodDatabaseSettingsCard` displays the synced overlay count alongside staples/OFF counts and triggers a fresh `GET /api/foods/curated` check when the user taps refresh.

### What it costs

- **Negligible storage and bandwidth:** A curated overlay of tens to hundreds of foods is a few kilobytes of JSON (compressed, `ETag`-cached with `304 Not Modified` on unchanged fetches) and adds one small table to the existing libSQL/Turso DB.
- **No new external dependencies or native builds:** Reuses `@libsql/client`, `@diana/contracts`, and existing mobile storage/caching primitives.

## Requirements

1. **Persistent SQL table (`curated_foods`):** `apps/api` stores Diana-curated foods in a dedicated `curated_foods` table in the application libSQL/Turso database (`getDefaultSyncDb()`), initialized idempotently so it persists across Open Food Facts SQLite re-imports.
2. **Schema validation & backward compatibility:** Every overlay food validates against `FoodItemSchema` (including per-100 g core macros, optional extended nutrients `fiber`, `sugars`, `saturatedFat`, `salt`, servings, and default serving) and emits `source: "polish-staples"` so existing sync records, shared meals, and older clients remain compatible.
3. **Server search & barcode precedence:** `GET /api/foods/search`, `GET /api/foods/barcode/[code]`, and MCP `search_foods` load the active `curated_foods` overlay (with short in-process caching + timeout fallback) ahead of bundled `POLISH_FOOD_STAPLES` and Open Food Facts (SQLite + live HTTP). Overridden staple `id`s and lower-precedence OFF duplicates matching any active curated `id`, equivalent `barcode`, or normalized `name|brand` are suppressed, and merged curated + staple items are ranked identically to mobile via `searchFoodsLocally`.
4. **Versioned overlay catalog endpoint:** `GET /api/foods/curated` returns all non-archived curated foods validated with `CuratedFoodCatalogResponseSchema`, sets a deterministic `ETag` and `Cache-Control`, and returns `304 Not Modified` when `If-None-Match` matches.
5. **Mobile local-first overlay cache:** Mobile hydrates cached curated foods from AsyncStorage on startup, refreshes from `GET /api/foods/curated` in the background on startup, throttled foreground resume, and manual Food Database refresh (sending `If-None-Match`), and never blocks search or fails when offline.
6. **Mobile search & barcode precedence:** Mobile searches `customFoods` → cached `curated_foods` → bundled `POLISH_FOOD_STAPLES` (deduped by `id`) before on-device `foods-pl.db` / BFF / live OFF, and checks `customFoods` → cached `curated_foods` → `foods-pl.db` / BFF / live OFF on barcode lookup.
7. **Settings visibility:** `FoodDatabaseSettingsCard` includes the active curated overlay count (deduped against bundled staples) and triggers a forced overlay refresh when the user taps **Update Food Database**.
8. **Operator CLI:** `npm run db:curated-foods` supports `list`, `upsert` (from `--file` or `--json`), `archive <id>`, and `delete <id>` against the configured libSQL/Turso database, validating inputs and recomputing normalized `search_text` and `updated_at`.

## Implementation plan

- [x] **Slice 1 — Contracts for curated overlay catalog & precedence merging**
  - `Files`: `packages/contracts/src/schemas.ts`, `packages/contracts/src/curatedFoods.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/curatedFoods.test.ts`
  - `Interfaces`: `CuratedFoodCatalogResponseSchema`, `CuratedFoodCatalogResponse`, `CuratedFoodUpsertInputSchema`, `CuratedFoodUpsertInput`, `mergeCuratedWithStaples(curated, staples)`, `dedupeAgainstCurated(items, curated)`
- [x] **Slice 2 — Server SQL overlay table, API endpoints & MCP search integration**
  - `Files`: `apps/api/src/lib/curatedFoodsDb.ts`, `apps/api/src/lib/curatedFoodsDb.test.ts`, `apps/api/src/lib/openFoodFacts.ts`, `apps/api/src/lib/openFoodFacts.test.ts`, `apps/api/src/lib/mcpServer.ts`, `apps/api/src/app/api/foods/curated/route.ts`, `apps/api/src/app/api/foods/curated/route.test.ts`
  - `Interfaces`: `ensureCuratedFoodsSchema`, `listCuratedFoods`, `searchCuratedFoods`, `lookupCuratedFoodBarcode`, `upsertCuratedFood`, `archiveCuratedFood`, `deleteCuratedFood`, `getCuratedFoodsCatalog`, `GET /api/foods/curated`
- [x] **Slice 3 — Mobile local-first overlay cache, search/barcode precedence & Settings UI**
  - `Files`: `apps/mobile/src/lib/curatedFoodsCache.ts`, `apps/mobile/src/lib/curatedFoodsCache.test.ts`, `apps/mobile/src/lib/foodSearch.ts`, `apps/mobile/src/lib/foodSearch.test.ts`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/plan/EditMealSheet.tsx`, `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`
  - `Interfaces`: `hydrateCuratedFoodsCache`, `refreshCuratedFoodsCache`, `getCuratedFoodsSnapshot`, `useCuratedFoodsOverlay`, `findCuratedFoodByBarcode`, `clearCuratedFoodsCacheForTests`
- [x] **Slice 4 — Operator CLI for managing `curated_foods`**
  - `Files`: `apps/api/scripts/curated-foods.ts`, `apps/api/scripts/curated-foods.test.ts`, `apps/api/package.json`, `package.json`
  - `Interfaces`: `runCuratedFoodsCli(argv, client)`, `npm run db:curated-foods`

## Shipped

- Added `@diana/contracts` curated overlay schemas and helpers (`CuratedFoodUpsertInputSchema` with strict keys and nutrient bounds, `CuratedFoodCatalogResponseSchema`, `normalizeCuratedFoodItem`, `buildCuratedFoodSearchText`, `mergeCuratedWithStaples`, and `dedupeAgainstCurated` with UPC-A/EAN-13 equivalence).
- Added the persistent `curated_foods` SQL table in `apps/api` (`curatedFoodsDb.ts`) on `getDefaultSyncDb()` with WeakMap-cached overlay loading (30 s TTL, 400 ms timeout fallback), active barcode uniqueness validation, atomic batch upserts, and deterministic weak `ETag` generation.
- Added `GET /api/foods/curated` (`Cache-Control: public, no-cache`, `ETag`, `304 Not Modified`, CORS `If-None-Match` and `ETag` support) and wired the full active curated overlay ahead of bundled staples and Open Food Facts in `GET /api/foods/search`, `GET /api/foods/barcode/[code]`, and MCP `search_foods` (while excluding curated data from `nutrientBackfill.ts` remote OFF lookups).
- Added the mobile local-first curated overlay cache (`curatedFoodsCache.ts`, `useCuratedFoodsOverlay()`) backed by AsyncStorage with startup, throttled foreground, and forced manual refresh (`cache: "no-store"`), wired into `foodSearch.ts`, `_layout.tsx`, `AddFoodSheet.tsx`, `EditMealSheet.tsx`, and `FoodDatabaseSettingsCard.tsx`.
- Added the `npm run db:curated-foods` operator CLI (`apps/api/scripts/curated-foods.ts`) supporting `list`, atomic `upsert` (`--file`/`--json`), `archive`, and `delete`.
