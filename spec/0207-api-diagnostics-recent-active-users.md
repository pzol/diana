---
id: 0207-api-diagnostics-recent-active-users
title: Show last 10 active users' emails on the internal diagnostics dashboard
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, contracts, diagnostics, auth, privacy, sqlite]
---

# Show last 10 active users' emails on the internal diagnostics dashboard

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md)

## Brief

### Why

- **The internal diagnostics dashboard shows active counts, not who was recently active.** `GET /diagnostics` and `GET /api/diagnostics/summary` report anonymous `install_id` totals (24h / 30d / 90d), so the operator cannot quickly tell which signed-in accounts were most recently using the app without querying SQLite manually.
- **Account activity already lives on the same local server database.** `owner_identities`, `auth_sessions`, and `sync_devices` already record signed-in users' emails and recent activity timestamps (`last_used_at`, `last_sync_at`), so no new client tracking or PII in telemetry is needed.

### What

- **Keep analytics and telemetry ingestion strictly PII-free.** `POST /api/analytics/events` and `POST /api/diagnostics/telemetry` remain unchanged and anonymous; emails are never collected in or joined into `analytics_events`, `diagnostics_spans`, or `diagnostics_logs`.
- **Compute the last 10 active signed-in users from server auth/sync tables (`apps/api`):**
  - Query the shared SQLite/Turso database (`getDefaultSyncDb()`) across `owner_identities`, `auth_sessions`, and `sync_devices`.
  - For each `owner_id` with a non-empty email in `owner_identities`, compute `lastActiveAt` as the latest timestamp from `auth_sessions.last_used_at` and `sync_devices.last_sync_at`.
  - Deduplicate by `owner_id` (so an account linked to both Google and Apple appears once, using its most recently updated non-empty email), sort by `lastActiveAt DESC`, and return up to **10** rows.
  - Ensure auth and sync schemas are initialized before querying so fresh databases return an empty list instead of failing.
- **Extend the diagnostics summary contract (`@diana/contracts`):**
  - Add `DiagnosticsRecentActiveUserRowSchema` (`email`, `lastActiveAt`, `provider`) and `recentActiveUsers` (max 10 entries) to `DiagnosticsSummaryResponseSchema`, returned by `GET /api/diagnostics/summary` under the existing internal-only access guard (`isInternalOrAuthorizedRequest`, `Cache-Control: no-store`).
- **Display on the internal `/diagnostics` dashboard (`apps/api`):**
  - Add a **Recent Active Users (Last 10)** section to `GET /diagnostics` (still strictly gated by `isInternalHeaders` / `403 Forbidden` for external requests):

```text
Recent Active Users (Last 10)
Email                        Provider   Last Active (UTC)
alice@example.com            google     2026-12-27 14:32:10
bob@privaterelay.appleid.com apple      2026-12-27 11:05:44
```

  - Show a concise empty state (`No active signed-in users recorded yet.`) when the list is empty.

### What it costs

- **No mobile changes, no new dependencies, and no schema migrations.** Uses existing `owner_identities`, `auth_sessions`, and `sync_devices` tables in the same database.
- **Privacy boundary note:** Emails are exposed only on the internal-only diagnostics endpoints (`GET /diagnostics` and `GET /api/diagnostics/summary`), which already reject public/external requests with `403 Forbidden` and emit `Cache-Control: no-store`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
