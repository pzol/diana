---
id: ADR-0002-polish-food-database
title: Polish food database strategy (curated staples + Open Food Facts SQLite FTS5)
status: accepted
scope: packages/contracts, apps/api, apps/mobile
decided: 2026-12-20
---

# ADR-0002: Polish food database strategy

## Decision

- Combine three layers behind one unified `FoodItem` contract:
  1. **Bundled curated Polish generic staples catalog** in `@diana/contracts` (90+ common Polish raw foods, dairy, breads, meats, fruits, vegetables, traditional dishes, and snacks with Polish household servings like *kromka*, *sztuka*, *łyżka*, *opakowanie*, *szklanka* and diacritic-insensitive search).
  2. **Local SQLite FTS5 mirror of Open Food Facts Poland** (`apps/api/data/openfoodfacts-pl.sqlite`), built by `apps/api/scripts/import-off-sqlite.py` (`npm run db:import-off`) from Open Food Facts bulk data (`https://world.openfoodfacts.org/data` CSV.gz or Hugging Face Parquet `openfoodfacts/product-database`). Queried directly by `apps/api` via Node's built-in `node:sqlite` (`DatabaseSync`) with Polish diacritic-normalized FTS5 prefix indexing and exact EAN barcode indexing.
  3. **Live Open Food Facts Poland HTTP fallback** (`https://pl.openfoodfacts.org`) when the local SQLite mirror has not been imported yet or a barcode is newer than the snapshot.
- Always rank **recently logged foods** first before database hits, followed by custom foods, curated Polish staples, and Open Food Facts Poland branded items.

## Why

- Official Polish IŻŻ / Kunachowicz (NIZP-PZH) tables have no public REST API and require a paid commercial license.
- Querying a local SQLite FTS5 mirror built from the official Open Food Facts bulk dump delivers sub-millisecond search across tens of thousands of Polish supermarket products (Biedronka, Lidl, Piątnica, Mlekovita, Bakoma, Sokołów, etc.) with zero upstream rate limits or latency.
- Bundling generic Polish staples in `@diana/contracts` keeps everyday raw food logging instant even when the mobile app runs offline without the BFF.

## Consequences

- `apps/api/data/openfoodfacts-pl.sqlite` is gitignored and generated via `npm run db:import-off`.
- Both `apps/api` (SQLite FTS5) and `apps/mobile` (offline staples + recents + BFF) share the exact same Polish normalization (`normalizePolish`) and `FoodItem` schema.
