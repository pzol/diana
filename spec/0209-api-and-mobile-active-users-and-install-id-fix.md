---
id: 0209-api-and-mobile-active-users-and-install-id-fix
title: Separate active users from installs on diagnostics and fix install_id startup race
status: release
build: 53
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, diagnostics, analytics, auth, sqlite]
---

# Separate active users from installs on diagnostics and fix install_id startup race

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md), [0207-api-diagnostics-recent-active-users.md](./0207-api-diagnostics-recent-active-users.md)

## Brief

### Why

- **The diagnostics dashboard overcounts active users.** The `Active Users (24h / 30d / 90d)` KPI cards currently query `COUNT(DISTINCT install_id)` from `analytics_events`, so every extra device, reinstall, browser profile, simulator, or privacy toggle counts as a separate "user" (e.g. showing 9 active users when only 3–4 people used the app).
- **`AnalyticsEngine` can flush events with a throwaway `install_id` on cold start.** The constructor generates a fresh random UUID before `init()` asynchronously loads `diana.analytics.install_id.v1` from `AsyncStorage`, while `initAnalytics()` enables flushing (`setPrivacyReady(true)`) before `init()` completes—allowing an early flush to record an ephemeral `install_id` in `analytics_events`.

### What

- **Separate `activeUsers` (accounts) from `activeInstalls` (anonymous installs) in `@diana/contracts` and `@diana/api`:**
  - Extend `DiagnosticsSummaryResponseSchema` with `activeInstalls: { last24h, last30d, last90d }` alongside `activeUsers: { last24h, last30d, last90d }`.
  - Compute `activeUsers` in `getDiagnosticsSummary()` as `COUNT(DISTINCT owner_id)` for signed-in accounts (`owner_id IN (SELECT owner_id FROM owner_identities)`) across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` within the 24h / 30d / 90d windows (deduplicating multiple devices per signed-in account, excluding anonymous sync-only owners, and keeping telemetry/analytics ingestion strictly PII-free).
  - Compute `activeInstalls` as `COUNT(DISTINCT install_id)` from `analytics_events` within the 24h / 30d / 90d windows, and use `activeInstalls` as the denominator for `mostUsedFeatures[].pctOfActiveInstalls`.
  - Update the `GET /diagnostics` KPI cards to show **Active Users (24h / 30d / 90d)** as the primary metric with the corresponding anonymous install count as a sub-label (matching the existing `Events / sessions` and `Errors / spans` card pattern):

```text
┌──────────────────────┐ ┌──────────────────────┐ ┌──────────────────────┐
│ Active Users (24h)   │ │ Active Users (30d)   │ │ Active Users (90d)   │
│ 3                    │ │ 3                    │ │ 3                    │
│ 9 installs           │ │ 9 installs           │ │ 9 installs           │
└──────────────────────┘ └──────────────────────┘ └──────────────────────┘
```

- **Eliminate the `install_id` cold-start flush race in `@diana/mobile`:**
  - Track `installIdReady` in `AnalyticsEngine` (true once `init()` finishes hydrating/persisting `ANALYTICS_INSTALL_ID_KEY`, or immediately if `onEnabledChange(false)` rotates the ID).
  - Gate `scheduleFlush()` and `flush()` on `installIdReady` (in addition to `privacyReady`), and trigger a flush once `init()` completes if queued events exist and analytics is enabled.
  - Hydrate `engine.init()` before enabling flushing in `initAnalytics()`, ensuring batches wait for persisted `install_id` hydration (falling back to the in-memory UUID only if storage fails).

### What it costs

- No new dependencies, no database schema migrations, and no change to telemetry privacy guarantees (`analytics_events` stays anonymous and PII-free).
- Small additive change to `GET /api/diagnostics/summary` (`activeInstalls` field added; `activeUsers` now reflects distinct `owner_id`s rather than `install_id`s).

## Requirements

1. **Contracts (`@diana/contracts`):**
   - `DiagnosticsSummaryResponseSchema` in `packages/contracts/src/telemetry.ts` includes `activeInstalls: { last24h, last30d, last90d }` (non-negative integers) alongside `activeUsers: { last24h, last30d, last90d }`.
   - `packages/contracts/src/telemetry.test.ts` verifies parsing valid `activeUsers` and `activeInstalls` fields and rejecting negative or missing values.
2. **Server diagnostics query & UI (`@diana/api`):**
   - `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` computes `activeUsers` (`last24h`, `last30d`, `last90d`) as `COUNT(DISTINCT owner_id)` across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` filtered to `owner_id IN (SELECT owner_id FROM owner_identities)` within each window, so one signed-in account active on multiple devices counts once while anonymous sync-only owners are excluded.
   - `getDiagnosticsSummary()` computes `activeInstalls` (`last24h`, `last30d`, `last90d`) as `COUNT(DISTINCT install_id)` from `analytics_events` within each window, and uses `activeInstalls` in the selected window as the denominator for `mostUsedFeatures[].pctOfActiveInstalls`.
   - Telemetry and analytics ingestion endpoints (`POST /api/analytics/events`, `POST /api/diagnostics/telemetry`) remain strictly PII-free and unchanged.
   - `GET /diagnostics` (`apps/api/src/app/diagnostics/page.tsx`) renders `summary.activeUsers` as the primary number on the `Active Users (24h / 30d / 90d)` KPI cards, with `{summary.activeInstalls.*} installs` as a sub-label on each card.
   - `GET /api/diagnostics/summary` records `diagnostics.active_installs_24h` / `diagnostics.active_installs_30d` (or keeps existing OTel attributes accurate) and returns both `activeUsers` and `activeInstalls`.
   - Unit and route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts` verify distinct `owner_id` window counting (deduplicating multiple devices/sessions per owner), distinct `install_id` window counting, `pctOfActiveInstalls` using `activeInstalls`, and fresh empty databases returning zeros.
3. **Mobile `install_id` startup race fix (`@diana/mobile`):**
   - `AnalyticsEngine` in `apps/mobile/src/features/analytics/core.ts` tracks `installIdReady` (false until `init()` finishes hydrating/persisting `ANALYTICS_INSTALL_ID_KEY`, or immediately true if `onEnabledChange(false)` rotates `install_id`).
   - `scheduleFlush()` and `flush()` do not transmit any batch while `installIdReady` is false; once `init()` completes and sets `installIdReady = true`, a flush is scheduled if `enabled && privacyReady && queue.size > 0`.
   - `initAnalytics()` in `apps/mobile/src/features/analytics/client.ts` completes `engine.init()` before enabling flushing via `engine.setPrivacyReady(...)` (while still hydrating privacy prefs before allowing any send).
   - Unit tests in `apps/mobile/src/features/analytics/analytics.test.ts` verify that events tracked or `flush()` called before `init()` resolves (even when `privacyReady` is already true) wait for `init()` and transmit using the persisted `install_id` rather than the constructor's temporary UUID.

## Implementation plan

- [x] **Slice 1 — Contracts, API diagnostics query, and `/diagnostics` UI (`@diana/contracts`, `@diana/api`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`, `packages/contracts/src/aiFoodRecognition.test.ts`, `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`, `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `DiagnosticsSummaryResponseSchema.shape.activeInstalls`, `getDiagnosticsSummary` (`activeUsers`, `activeInstalls`, `pctOfActiveInstalls`), `GET /api/diagnostics/summary`, `GET /diagnostics`.
- [x] **Slice 2 — Mobile `AnalyticsEngine` `install_id` hydration gate (`@diana/mobile`)**
  - `Files`: `apps/mobile/src/features/analytics/core.ts`, `apps/mobile/src/features/analytics/client.ts`, `apps/mobile/src/features/analytics/analytics.test.ts`.
  - `Interfaces`: `AnalyticsEngine` (`init`, `flush`, `scheduleFlush`, `setPrivacyReady`, `onEnabledChange`), `initAnalytics`.

## Shipped

- Added `activeInstalls: { last24h, last30d, last90d }` to `DiagnosticsSummaryResponseSchema` in `packages/contracts/src/telemetry.ts`, with unit test coverage in `packages/contracts/src/telemetry.test.ts` and `packages/contracts/src/aiFoodRecognition.test.ts`.
- Updated `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` to compute `activeUsers` (`24h` / `30d` / `90d`) as `COUNT(DISTINCT owner_id)` for signed-in accounts (`owner_id IN (SELECT owner_id FROM owner_identities)`) across `auth_sessions.last_used_at` and `sync_devices.last_sync_at`, while tracking anonymous `COUNT(DISTINCT install_id)` from `analytics_events` in `activeInstalls` (and using `activeInstalls` as the denominator for `mostUsedFeatures[].pctOfActiveInstalls`).
- Added `diagnostics.active_installs_24h` and `diagnostics.active_installs_30d` OTel attributes in `apps/api/src/app/api/diagnostics/summary/route.ts`, displayed `{summary.activeInstalls.*} installs` sub-labels on the `Active Users (24h / 30d / 90d)` KPI cards and updated the chart `aria-label` in `apps/api/src/app/diagnostics/page.tsx`, and added unit/route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts`.
- Gated `AnalyticsEngine.scheduleFlush()` and `flush()` on `installIdReady` in `apps/mobile/src/features/analytics/core.ts`, hydrated `engine.init()` before enabling flushing in `apps/mobile/src/features/analytics/client.ts`, and added cold-start race and storage-fallback tests in `apps/mobile/src/features/analytics/analytics.test.ts`.
