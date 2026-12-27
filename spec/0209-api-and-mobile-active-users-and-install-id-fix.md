---
id: 0209-api-and-mobile-active-users-and-install-id-fix
title: Separate active users from installs on diagnostics and fix install_id startup race
status: spec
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
  - Compute `activeUsers` in `getDiagnosticsSummary()` as `COUNT(DISTINCT owner_id)` across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` within the 24h / 30d / 90d windows (deduplicating multiple devices per signed-in account, and keeping telemetry/analytics ingestion strictly PII-free).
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
  - Hydrate `engine.init()` before enabling flushing in `initAnalytics()`, ensuring no batch can ever be transmitted with an unpersisted constructor UUID.

### What it costs

- No new dependencies, no database schema migrations, and no change to telemetry privacy guarantees (`analytics_events` stays anonymous and PII-free).
- Small additive change to `GET /api/diagnostics/summary` (`activeInstalls` field added; `activeUsers` now reflects distinct `owner_id`s rather than `install_id`s).

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
