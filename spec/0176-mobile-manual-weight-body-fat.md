---
id: 0176-mobile-manual-weight-body-fat
title: Optional Body Fat % Entry When Logging Weight
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, weight, body-fat, entry, settings, dashboard, ux]
---

# Optional Body Fat % Entry When Logging Weight

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0154-mobile-plus-hold-add-menu.md](./0154-mobile-plus-hold-add-menu.md), [0121-mobile-scale-weight-detail-sheet.md](./0121-mobile-scale-weight-detail-sheet.md)

## Brief

### Why

- **Manual weigh-ins cannot record body fat %.** Users who measure body fat with calipers, a gym bioimpedance / DEXA scan, or a scale that does not sync to Health Connect / Apple Health have no way to enter body fat % in Diana.
- **The storage, sync, and trend UI already exist for body fat %, but only accept health-sync input.** `BodyFatEntry` already supports `source: "manual"` and syncs across devices, and the Dashboard already plots body fat % trends, yet both manual weight entry surfaces (`LogWeightSheet` and Settings → `HealthConnectCard`) only accept weight in kg.

### What

#### 1. Optional Body Fat % Field in `LogWeightSheet` (Quick Add → Log weight)

Add an optional **Body fat** field directly below **Scale weight** inside `LogWeightSheet`:

```text
┌──────────────────────────────────────────────────────────┐
│  Log weight                                          ✕   │
│  Today · 2026-12-31                                      │
│                                                          │
│  Scale weight                                            │
│  [ 78.4                                             kg ] │
│                                                          │
│  Body fat (optional)                                     │
│  [ 18.2                                              % ] │
│                                                          │
│  [ ✓ Save weight ]                                       │
└──────────────────────────────────────────────────────────┘
```

- **Placeholder:** Displays the latest recorded body fat % (e.g. `18.2`) when available, or `18.0` otherwise.
- **Optional by default:** Leaving **Body fat (optional)** blank saves only the weight entry (existing behavior unchanged).
- **Paired save:** When a valid body fat % is entered, saving records both the `WeightEntry` and a `BodyFatEntry` (`source: "manual"`) sharing the same `date` and `recordedAt` timestamp.
- **Keyboard flow:** Submitting **Scale weight** moves focus to **Body fat (optional)**; submitting **Body fat (optional)** triggers save.

#### 2. Optional Body Fat % Field in Settings (`HealthConnectCard`)

Add a matching optional **Body fat** (`%`) input next to **Log Manual Weight** (`kg`) in `HealthConnectCard`:

- Accepts the same optional decimal input and validation rules as `LogWeightSheet`.
- Clears both inputs on save and confirms both values in the feedback banner when body fat % is provided (e.g. `Logged 78.4 kg & 18.2% body fat.` or `Logged 78.4 kg & 18.2% body fat (weight saved to Health Connect).`).

#### 3. Validation & Persistence

- **Pure parser (`parseOptionalManualBodyFatPct`):**
  - Blank or whitespace-only → `{ ok: true, bodyFatPct: null }`.
  - Accepts both `.` and `,` decimal separators (matching `parseManualWeightKg`).
  - Valid range: `1` to `75` inclusive (matching `BodyFatEntrySchema`), rounded to 1 decimal place via `roundBodyFatPct`.
  - Invalid or out-of-range input blocks saving with an inline error (`"Enter a valid body fat % between 1 and 75."`) so a weight entry is never partially saved when the body fat field is invalid.
- **Store & sync:**
  - Manual body fat entries are persisted locally via `mergeBodyFatEntries` (`source: "manual"`, same-day re-entry updates today's reading) and synced automatically across devices through the existing `body_fat_entry` sync collection.
  - Weight continues to write to Health Connect / Apple Health when enabled; manual body fat % stays local + Diana cloud-synced with no new native health write permission required.
- **Dashboard copy alignment:**
  - Update `BodyFatTrendSheet` subtitle and empty-state text so it reflects both manual entries and Health Connect / Apple Health sync (e.g. `N readings` instead of `N readings synced`).

### What it costs

No material cost. Reuses existing `BodyFatEntrySchema`, local SQLite/AsyncStorage persistence, `body_fat_entry` cloud sync, and `BodyFatTrendSheet` with zero API, contract, or native permission changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
