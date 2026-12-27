---
id: 0208-api-backfill-extended-nutrients-and-resync
title: Server-side extended nutrient backfill and client resync stamping
status: spec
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

- **Idempotent server-side backfill engine (`apps/api/src/lib/nutrientBackfill.ts`) + CLI runner (`apps/api/scripts/backfill-nutrients.mjs` / `npm run db:backfill-nutrients`):**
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
    - For each actually modified record, allocates the next monotonic `server_seq` (advancing `sync_meta.last_server_seq`), updates `payload_json`, sets `client_updated_at = nowIso` and `updated_at = nowIso` (preserving LWW dominance over pre-backfill client timestamps), and stamps `device_id = "server-backfill-nutrients"`.
    - Because `server_seq` advances, every connected mobile client automatically pulls the enriched records on its next `GET /api/sync/pull?sinceSeq=...` and updates local SQLite and meal Nutri-Score badges without manual intervention.
  - **Safe CLI ergonomics:**
    - Defaults to `--dry-run` (prints summary counts by entity type, match source, and owner without writing) and writes only when `--apply` is passed.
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
