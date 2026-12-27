---
id: 0214-api-diagnostics-unrecognised-barcodes
title: Collect and display unrecognised barcodes on the internal diagnostics dashboard
status: release
build: 55
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, contracts, diagnostics, barcode, food-database, sqlite]
---

# Collect and display unrecognised barcodes on the internal diagnostics dashboard

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md), [0207-api-diagnostics-recent-active-users.md](./0207-api-diagnostics-recent-active-users.md), [0211-api-and-mobile-curated-food-sql-overlay.md](./0211-api-and-mobile-curated-food-sql-overlay.md)

## Brief

### Why

- **Missed barcode scans are currently invisible to the operator.** When `GET /api/foods/barcode/[code]` finds no match across Diana's curated overlay, local Open Food Facts SQLite catalog, and remote Open Food Facts, it returns `{ item: null, remoteStatus: "ok" }` and discards the barcode — so the operator has no visibility into how many barcodes go unrecognised or which products are missing.
- **Progressively expanding the curated food database requires a ranked backlog of missing barcodes.** Without counts and recency for unrecognised barcodes, the operator cannot prioritise adding the most frequently scanned missing products to `curated_foods`.

### What

- **Collect unrecognised barcodes server-side (`apps/api`):**
  - Add an `unrecognised_barcodes` table in the shared diagnostics/sync SQLite/Turso database (`ensureDiagnosticsSchema`):
    - `barcode TEXT PRIMARY KEY` (normalized digits-only code, 4–32 digits; 12-digit UPC-A codes are canonicalized to 0-prefixed 13-digit EAN-13 so equivalent scans share one row)
    - `miss_count INTEGER NOT NULL` (counts uncached BFF lookup misses)
    - `first_seen_at TEXT NOT NULL` (ISO-8601 UTC)
    - `last_seen_at TEXT NOT NULL` (ISO-8601 UTC)
  - In `GET /api/foods/barcode/[code]` (not inside internal background helpers like nutrient backfill, so server jobs never pollute user scan counts):
    - When `validated.item === null` and `validated.remoteStatus === "ok"` (a genuine miss — excluding `< 4`-digit codes where `remoteStatus === "skipped"` and upstream outages where `remoteStatus === "degraded"`), schedule a post-response (`after()`) upsert into `unrecognised_barcodes` incrementing `miss_count` and updating `last_seen_at`.
    - When `validated.item !== null` (the barcode is now recognised), schedule a post-response (`after()`) read-before-delete check against `unrecognised_barcodes` using `getBarcodeLookupCandidates(canonical)` so normal hits avoid write locks and EAN-13 / UPC-A leading-zero equivalents clear automatically.
    - All recording/cleanup writes are post-response and best-effort so they never block, slow down, or fail a barcode lookup response.
  - When building the diagnostics summary, exclude any barcode that already exists as an active (`archived = 0`) entry in `curated_foods` (matching across `getBarcodeLookupCandidates` equivalents), so newly added curated products disappear from the unrecognised table immediately without waiting for a rescan.
  - Keep `unrecognised_barcodes` exempt from the 30-day diagnostics TTL prune so the backlog persists until products are added, bounded by a safety cap of 10,000 unique barcodes (checking `COUNT(*)` and evicting lowest `miss_count`, oldest `last_seen_at` rows while protecting the just-written barcode when the cap is exceeded).

- **Extend the diagnostics summary contract (`@diana/contracts`):**
  - Add `DiagnosticsUnrecognisedBarcodeRowSchema` (`barcode`, `missCount`, `firstSeenAt`, `lastSeenAt`) and an `unrecognisedBarcodes` summary block to `DiagnosticsSummaryResponseSchema`:
    - `uniqueCount`: total distinct unresolved unrecognised barcodes
    - `totalMisses`: sum of `miss_count` across all unresolved barcodes
    - `seenInWindowCount`: distinct unresolved barcodes with `last_seen_at` within the selected diagnostics window (`24h` / `30d` / `90d`)
    - `items`: top 100 unresolved barcodes ordered by `miss_count DESC, last_seen_at DESC`
  - Returned by `GET /api/diagnostics/summary` under the existing internal-only access guard (`isInternalOrAuthorizedRequest`, `Cache-Control: no-store`).

- **Display on the internal `/diagnostics` dashboard (`apps/api`):**
  - Add an **Unrecognised Barcodes** KPI card in the top KPI grid showing `uniqueCount` with subtitle `{totalMisses} misses · {seenInWindowCount} in {window}`.
  - Add an **Unrecognised Barcodes** table section (showing top 100 unresolved barcodes ordered by most missed first):

```text
┌───────────────────────────┐
│ Unrecognised Barcodes     │
│ 42                        │
│ 137 misses · 18 in 30d    │
└───────────────────────────┘

Unrecognised Barcodes (42 unique · 137 misses)
Barcode          Misses   First Seen (UTC)      Last Seen (UTC)
5900123456789        14   2026-12-10 08:14:22   2026-12-27 16:40:05
5909876543210         9   2026-12-15 12:03:11   2026-12-26 19:21:44
```

  - Show a concise empty state (`No unrecognised barcodes recorded yet.`) when no unresolved unrecognised barcodes exist.

### What it costs

- **No mobile changes and no new dependencies.** Mobile already sends every locally unresolved barcode scan to `GET /api/foods/barcode/[code]`.
- **Minimal storage and write overhead:** One small indexed table (`unrecognised_barcodes`, capped at 10,000 unique codes); writes occur only on genuine barcode misses (and cleanup deletes on hits), wrapped in best-effort error handling so barcode lookup latency and availability are unaffected.
- **Privacy:** Barcodes are commercial product identifiers (EAN/UPC), not PII; no user, install, or session identifier is stored alongside them.

## Requirements

1. **Contracts (`@diana/contracts`):**
   - `packages/contracts/src/telemetry.ts` exports `DiagnosticsUnrecognisedBarcodeRowSchema` (`barcode`, `missCount`, `firstSeenAt`, `lastSeenAt`), `DiagnosticsUnrecognisedBarcodesSummarySchema` (`uniqueCount`, `totalMisses`, `seenInWindowCount`, `items` max 100), and includes `unrecognisedBarcodes` in `DiagnosticsSummaryResponseSchema`.
   - `packages/contracts/src/telemetry.test.ts` verifies valid `unrecognisedBarcodes` payloads and rejects negative counts, invalid barcodes, or `items` > 100 entries.
2. **Collection, resolution, and persistence (`@diana/api`):**
   - `ensureDiagnosticsSchema()` creates `unrecognised_barcodes (barcode TEXT PRIMARY KEY, miss_count INTEGER NOT NULL, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL)` with an index on `(miss_count DESC, last_seen_at DESC)` and `(last_seen_at DESC)`.
   - `recordUnrecognisedBarcode(client, barcode, nowMs?, maxRows?)` normalizes digits (canonicalizing 12-digit UPC-A to 0-prefixed 13-digit EAN-13), ignores codes shorter than 4 or longer than 32 digits, upserts `miss_count = miss_count + 1` and `last_seen_at`, and when `COUNT(*)` exceeds the 10,000-row safety cap evicts lowest `miss_count`, oldest `last_seen_at` rows (excluding the just-written barcode).
   - `resolveUnrecognisedBarcode(client, barcode)` checks read-only first (avoiding write locks on normal hits) and deletes any rows matching `getBarcodeLookupCandidates(canonical)`.
   - `pruneDiagnosticsTables()` leaves `unrecognised_barcodes` intact (exempt from the 30-day diagnostics TTL prune).
   - `GET /api/foods/barcode/[code]` schedules `recordUnrecognisedBarcode` post-response (`after()`) when `item === null && remoteStatus === "ok"`, schedules `resolveUnrecognisedBarcode` post-response when `item !== null`, and records nothing on `remoteStatus === "skipped"` or `"degraded"`. Slow or failing DB writes never block or fail the HTTP response.
3. **Diagnostics summary query & internal API (`@diana/api`):**
   - `getDiagnosticsSummary()` ensures curated foods schema exists, filters out any `unrecognised_barcodes` row whose barcode (or any `getBarcodeLookupCandidates` equivalent) matches an active (`archived = 0`) `curated_foods.barcode`, and returns `unrecognisedBarcodes` with `uniqueCount`, `totalMisses`, `seenInWindowCount` (for the selected `24h` / `30d` / `90d` window), and top 100 `items` ordered by `miss_count DESC, last_seen_at DESC`.
   - Fresh databases return `{ uniqueCount: 0, totalMisses: 0, seenInWindowCount: 0, items: [] }`.
   - `GET /api/diagnostics/summary` returns `unrecognisedBarcodes` under the existing internal-only access guard (`403` for external requests, `Cache-Control: no-store`).
4. **Diagnostics dashboard UI (`@diana/api`):**
   - `GET /diagnostics` renders an **Unrecognised Barcodes** KPI card showing `uniqueCount` and `{totalMisses} misses · {seenInWindowCount} in {window}`.
   - `GET /diagnostics` renders an **Unrecognised Barcodes** table section showing `Barcode`, `Misses`, `First Seen (UTC)`, and `Last Seen (UTC)`, with a concise empty state (`No unrecognised barcodes recorded yet.`) when empty.

## Implementation plan

- [x] **Slice 1 — Contracts for unrecognised barcodes (`@diana/contracts`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`.
  - `Interfaces`: `DiagnosticsUnrecognisedBarcodeRowSchema`, `DiagnosticsUnrecognisedBarcodeRow`, `DiagnosticsUnrecognisedBarcodesSummarySchema`, `DiagnosticsUnrecognisedBarcodesSummary`, `DiagnosticsSummaryResponseSchema.shape.unrecognisedBarcodes`.
- [x] **Slice 2 — Barcode miss collection, resolution, and diagnostics summary (`@diana/api`)**
  - `Files`: `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/foods/barcode/[code]/route.ts`, `apps/api/src/app/api/foods/cacheControl.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`.
  - `Interfaces`: `ensureDiagnosticsSchema` (`unrecognised_barcodes`), `recordUnrecognisedBarcode`, `resolveUnrecognisedBarcode`, `getDiagnosticsSummary` (`unrecognisedBarcodes`), `GET /api/foods/barcode/[code]`, `GET /api/diagnostics/summary`.
- [x] **Slice 3 — Diagnostics dashboard UI (`@diana/api`)**
  - `Files`: `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `GET /diagnostics` KPI card and Unrecognised Barcodes table.

## Shipped

- Added `DiagnosticsUnrecognisedBarcodeRowSchema`, `DiagnosticsUnrecognisedBarcodesSummarySchema`, and `unrecognisedBarcodes` on `DiagnosticsSummaryResponseSchema` in `packages/contracts/src/telemetry.ts`, with unit tests in `packages/contracts/src/telemetry.test.ts` and updated fixtures in `packages/contracts/src/aiFoodRecognition.test.ts`.
- Added the `unrecognised_barcodes` table (exempt from 30-day TTL pruning, capped at 10,000 unique codes with `miss_count ASC, last_seen_at ASC` eviction protecting the just-written row), `recordUnrecognisedBarcode` (canonicalizing 12-digit UPC-A to 0-prefixed 13-digit EAN-13), `resolveUnrecognisedBarcode` (read-before-delete to avoid write locks on normal hits), and `unrecognisedBarcodes` summary aggregation (excluding active `curated_foods` barcodes) in `apps/api/src/lib/diagnosticsDb.ts`.
- Wired `GET /api/foods/barcode/[code]` in `apps/api/src/app/api/foods/barcode/[code]/route.ts` to schedule post-response (`after()`) miss recording on genuine misses (`item === null && remoteStatus === "ok"`) and resolution on hits (`item !== null`), with unit tests in `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/foods/cacheControl.test.ts`, and `apps/api/src/app/api/diagnostics/summary/route.test.ts`.
- Added the **Unrecognised Barcodes** KPI card (`uniqueCount`, total misses, and window count) and ranked **Unrecognised Barcodes** table (`Barcode`, `Misses`, `First Seen (UTC)`, `Last Seen (UTC)`) to the internal `/diagnostics` dashboard in `apps/api/src/app/diagnostics/page.tsx`.
