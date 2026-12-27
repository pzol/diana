---
id: 0208-api-backfill-extended-nutrients-and-resync
title: Server-side extended nutrient backfill and client resync stamping
status: release
build: 50
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, contracts, sync, nutri-score, sqlite, turso, migration]
---

# Server-side extended nutrient backfill and client resync stamping

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Historic food logs and saved meals predate Build 48's extended nutrients.** Entries and saved meals synced before spec `0107` only store `kcal`, `protein`, `fat`, and `carbs`, so they display `~` estimated Nutri-Score badges (capped at `B` in Satiety mode) even when their foods are known Polish staples or Open Food Facts products.
- **Clients only re-pull records whose `server_seq` advances.** Updating records directly on the sync server without bumping `server_seq` and `client_updated_at` would leave mobile devices with stale local SQLite rows indefinitely.

### What

- **Idempotent server-side backfill engine (`apps/api/src/lib/nutrientBackfill.ts`) + CLI runner (`apps/api/scripts/backfill-nutrients.ts` / `npm run db:backfill-nutrients`):**
  - Connects to the configured sync database via `getDefaultSyncDb()` (works identically against local SQLite and Turso).
  - Scans active (`op = 'upsert'`) `sync_records` of types `food_entry`, `saved_meal`, and `custom_food` (optionally scoped by `--owner <ownerId>`).
  - Resolves per-100g `fiber`, `sugars`, `saturatedFat`, and `salt` in priority order:
    1. **Curated Polish staples** (`POLISH_FOOD_STAPLES`, matched by `foodId`),
    2. **Local Open Food Facts SQLite** (`openfoodfacts-pl.sqlite`, matched by EAN barcode from `off-<barcode>` `foodId` or `custom_food.barcode` when extended columns exist),
    3. **Live Open Food Facts barcode API** (when `--remote-off` is enabled, deduplicated per unique barcode in memory with a polite rate limit so repeated entries of the same product trigger at most one upstream request).
  - **Non-destructive merge & scaling:**
    - Never overwrites an extended nutrient field that is already present on a record; only fills missing (`undefined`) fields.
    - For `food_entry` and `saved_meal.items[]`, scales per-100g values by `totalGrams / 100` using `scaleExtendedNutrients` (`roundMacro` for `fiber`/`sugars`/`saturatedFat`, 2-decimal `roundSalt` for `salt`).
    - For `custom_food`, fills missing `per100g` fields directly.
  - **Client resync stamping:**
    - For each actually modified record, allocates the next monotonic `server_seq` (advancing `sync_meta.last_server_seq`), updates `payload_json` guarded by optimistic concurrency (`AND server_seq = ?`, counting any concurrent-write conflicts in `skippedConflict`), bumps `client_updated_at` by `+1ms` over the existing timestamp (so unsynced offline client edits made later still win LWW while pre-backfill retries lose), sets `updated_at = nowIso`, and stamps `device_id = "server-backfill-nutrients"`.
    - Because `server_seq` advances, every connected mobile client automatically pulls the enriched records on its next `GET /api/sync/pull?sinceSeq=...` and updates local SQLite and meal Nutri-Score badges without manual intervention.
  - **Safe CLI ergonomics:**
    - Defaults to `--dry-run` (prints summary counts by entity type, match source, conflicts, remote failures, and affected owners without writing) and writes only when `--apply` is passed.
    - Strictly idempotent: running `--apply` a second time makes `0` updates.

```text
sync_records (food_entry / saved_meal / custom_food)
       │
       ▼  match foodId / barcode
  [1] POLISH_FOOD_STAPLES  ──▶  [2] local OFF SQLite  ──▶  [3] live OFF (--remote-off)
       │
       ▼  fill only missing fiber / sugars / saturatedFat / salt (scaled by totalGrams / 100)
  UPDATE sync_records SET payload_json = ?, client_updated_at = ?, server_seq = nextSeq
       │
       ▼  next client sync
  GET /api/sync/pull?sinceSeq=...  ──▶  mobile updates SQLite & Nutri-Score badges
```

### What it costs

- Purely server-side library + CLI script in `apps/api`; zero mobile app changes, zero sync protocol changes, and zero DB schema migrations.
- Runs dry-run by default and deduplicates barcode lookups; no production write occurs until `--apply` is explicitly invoked.

## Requirements

- **Idempotent server-side backfill engine (`apps/api/src/lib/nutrientBackfill.ts`):**
  - Scans active (`op = 'upsert'`) `sync_records` of `entity_type IN ('food_entry', 'saved_meal', 'custom_food')`, optionally filtered by `ownerId`.
  - Resolves per-100g extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`) in priority order:
    1. Curated `POLISH_FOOD_STAPLES` matched by `foodId`,
    2. Local Open Food Facts SQLite (`lookupSqliteBarcode`) matched by EAN barcode extracted from `off-<barcode>` `foodId` or `custom_food.barcode`,
    3. Optional live Open Food Facts barcode lookup (`lookupPolishBarcode` when `remoteOff: true`, deduplicated per unique barcode in memory so repeated entries trigger at most one upstream call; cascades past partial local matches to fill remaining missing fields and counts degraded/failed lookups in `remoteFailed`).
  - Only populates missing (`undefined`) extended nutrient fields — never overwrites existing numeric values (including `0`).
  - Scales per-100g values by `totalGrams / 100` via `scaleExtendedNutrients` from `@diana/contracts` for `food_entry` and `saved_meal.items[]`, and fills `per100g` directly for `custom_food` (preserving 2-decimal `salt`).
  - Skips malformed JSON payloads safely without crashing the run, counting them in `skippedInvalid`.
- **Client resync stamping:**
  - When `apply: true`, updates each modified row in `sync_records` atomically inside a transaction with optimistic concurrency (`AND server_seq = ?`, counting conflicts in `skippedConflict`): writes the updated `payload_json`, allocates the next monotonic `server_seq` (and updates `sync_meta.last_server_seq`), stamps `client_updated_at = existingClientUpdatedAt + 1ms` (preserving unsynced offline client edits) and `updated_at = nowIso`, and stamps `device_id = "server-backfill-nutrients"`.
  - Subsequent `pullSyncRecords({ ownerId, sinceSeq })` returns every backfilled record with its new `server_seq`, and a second backfill run makes `0` updates.
- **Safe CLI runner (`apps/api/scripts/backfill-nutrients.ts` & `npm run db:backfill-nutrients`):**
  - Defaults to `--dry-run` (reads and prints a clear JSON/text summary without modifying the database); writes only when `--apply` is explicitly passed.
  - Supports `--owner <ownerId>`, `--remote-off`, `--apply`, `--dry-run`, and rejects unknown/conflicting flags with non-zero exit code.

## Implementation plan

- [x] **Slice 1: Core backfill engine, sync resync stamping, and unit tests**
  - **Files:** `apps/api/src/lib/nutrientBackfill.ts`, `apps/api/src/lib/nutrientBackfill.test.ts`
  - **Interfaces:** Export `backfillExtendedNutrients(client, options)` (`apply`, `ownerId`, `remoteOff`, `nowIso`, `lookupLocalBarcode`, `lookupRemoteBarcode`), `extractBarcodeFromFoodRef(foodId, barcode?)`, and `BackfillSummary`; add comprehensive Vitest tests covering Polish staples matching, local SQLite & deduplicated remote OFF matching, non-destructive merge (never overwriting existing `0` or non-zero fields), `food_entry`/`saved_meal`/`custom_food` scaling, `server_seq` + `client_updated_at` stamping verified via `pullSyncRecords`, dry-run non-mutation, and idempotency.
- [x] **Slice 2: CLI runner script, argument parser tests, and npm scripts**
  - **Files:** `apps/api/scripts/backfill-nutrients.ts`, `apps/api/package.json`, `package.json`
  - **Interfaces:** Export `parseBackfillArgs(argv)` (tested in `nutrientBackfill.test.ts`), connect via `getDefaultSyncDb()`, wire `npm run db:backfill-nutrients` in both `apps/api/package.json` and root `package.json`.

## Shipped

- Implemented the idempotent server-side extended nutrient backfill engine (`backfillExtendedNutrients`, `extractBarcodeFromFoodRef`, `parseBackfillArgs`) in `apps/api/src/lib/nutrientBackfill.ts` cascading curated `POLISH_FOOD_STAPLES`, local Open Food Facts SQLite, and optional deduplicated remote Open Food Facts barcode lookups without overwriting existing values.
- Added optimistic concurrency (`AND server_seq = ?` with `skippedConflict` tracking), monotonic `server_seq` / `sync_meta.last_server_seq` advancement, and `existing + 1ms` `client_updated_at` stamping so connected clients automatically pull enriched records on their next sync while preserving unsynced offline edits.
- Added the dry-run-by-default CLI runner (`apps/api/scripts/backfill-nutrients.ts`, wired as `npm run db:backfill-nutrients` with `--apply`, `--owner`, and `--remote-off`), declared `tsx` in `apps/api/package.json`, and added 20 Vitest tests in `apps/api/src/lib/nutrientBackfill.test.ts`.
