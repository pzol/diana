---
id: 0176-mobile-manual-weight-body-fat
title: Optional Body Fat % Entry When Logging Weight
status: release
build: 76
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

- `parseOptionalManualBodyFatPct(raw)` in `apps/mobile/src/lib/bodyCompositionSync.ts` accepts blank/whitespace as `{ ok: true, bodyFatPct: null }`, accepts decimal numbers using `.` or `,` within `[1, 75]` inclusive rounded to 1 decimal place (`roundBodyFatPct`), and rejects invalid/out-of-range strings with `"Enter a valid body fat % between 1 and 75."`.
- `foodLogEngine.logManualBodyFat` and `foodLogActions.logManualBodyFat` persist a manual `BodyFatEntry` (`source: "manual"`) merged via `mergeBodyFatEntries` so same-day re-entry updates that day's reading and syncs via the existing `body_fat_entry` collection.
- `logManualWeightAndSync(weightKg, options?)` accepts an optional `bodyFatPct?: number | null`. When provided, it logs both the weight entry and a manual body fat entry sharing the same `date` and `recordedAt`, and returns `{ entry, bodyFatEntry, syncedToHealthConnect }`. Weight continues syncing to Health Connect / Apple Health when enabled; body fat % remains local + Diana cloud-synced with no new native permission.
- `LogWeightSheet` renders an optional **Body fat (optional)** (`%`) field below **Scale weight** (`kg`) with placeholder showing `latestBodyFatPct` (or `"18.0"`). Leaving it blank logs weight only; entering an invalid value shows an inline error and prevents saving weight; entering a valid value logs both. Pressing Return on **Scale weight** focuses **Body fat (optional)**, and pressing Return on **Body fat (optional)** submits.
- `HealthConnectCard` (Settings → Weight & Health Connect) renders an optional **Body fat (opt.)** (`%`) field alongside **Manual Weight** (`kg`), wraps cleanly on narrow screens, validates both before saving, clears both inputs on success, and reports both values in the feedback banner when body fat % is logged.
- `BodyFatTrendSheet` subtitle reads `N reading(s)` (instead of `N reading(s) synced`) and its empty state informs users they can enter body fat % when logging weight or sync via Health Connect / Apple Health.

## Implementation plan

- [x] **Slice 1 — Optional body fat % parser, manual store action & `logManualWeightAndSync` integration**
  - Files: `apps/mobile/src/lib/bodyCompositionSync.ts`, `apps/mobile/src/lib/bodyCompositionSync.test.ts`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogStore.test.ts`, `apps/mobile/src/lib/healthConnectState.ts`, `apps/mobile/src/lib/healthConnectState.test.ts`, `apps/mobile/src/lib/healthConnectSync.ts`
  - Interfaces: `parseOptionalManualBodyFatPct(raw)`, `logManualBodyFat` (engine + `foodLogActions`), `executeManualWeightAndSync` / `logManualWeightAndSync(weightKg, { bodyFatPct })` returning `{ entry, bodyFatEntry, syncedToHealthConnect }`
- [x] **Slice 2 — `LogWeightSheet`, `HealthConnectCard`, `BodyFatTrendSheet` UI & `TextField` ref forwarding**
  - Files: `apps/mobile/src/ui/TextField.tsx`, `apps/mobile/src/features/entry/LogWeightSheet.tsx`, `apps/mobile/src/features/entry/QuickAddMenuHost.tsx`, `apps/mobile/src/features/settings/HealthConnectCard.tsx`, `apps/mobile/src/app/settings/weight.tsx`, `apps/mobile/src/features/dashboard/BodyFatTrendSheet.tsx`
  - Interfaces: `TextField` optional `inputRef` & `submitBehavior`, `LogWeightSheet` `latestBodyFatPct` prop & Body fat field, `HealthConnectCard` `bodyFatEntries` prop & Body fat input, updated `BodyFatTrendSheet` copy

## Shipped

- Added `parseOptionalManualBodyFatPct` in `apps/mobile/src/lib/bodyCompositionSync.ts` (with unit tests in `apps/mobile/src/lib/bodyCompositionSync.test.ts` covering `.`/`,` decimals, rounding, inclusive `1–75` bounds, rejections, and manual vs. Health Connect `replaceWindow` merging).
- Added `logManualBodyFat` to `apps/mobile/src/store/foodLogEngine.ts` and `foodLogActions.logManualBodyFat` to `apps/mobile/src/store/foodLogStore.ts` (sharing `resolveManualReadingTimestamp` with `logManualWeight` and covered by unit tests in `apps/mobile/src/store/foodLogStore.test.ts`).
- Extracted testable `executeManualWeightAndSync` in `apps/mobile/src/lib/healthConnectState.ts` (with unit tests in `apps/mobile/src/lib/healthConnectState.test.ts`) and updated `logManualWeightAndSync` in `apps/mobile/src/lib/healthConnectSync.ts` to optionally persist a manual `BodyFatEntry` sharing the weight entry's `date` and `recordedAt`.
- Added optional `inputRef` and `submitBehavior` props to `apps/mobile/src/ui/TextField.tsx`, wired an optional **Body fat (optional)** (`%`) field into `apps/mobile/src/features/entry/LogWeightSheet.tsx` (fed from `QuickAddMenuHost.tsx`) and `apps/mobile/src/features/settings/HealthConnectCard.tsx` (fed from `apps/mobile/src/app/settings/weight.tsx`), and updated `apps/mobile/src/features/dashboard/BodyFatTrendSheet.tsx` subtitle and empty-state copy for manual and health-synced readings.
