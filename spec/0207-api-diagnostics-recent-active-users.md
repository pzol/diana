---
id: 0207-api-diagnostics-recent-active-users
title: Show last 10 active users' emails on the internal diagnostics dashboard
status: release
build: 49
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
  - For each `owner_id` with a non-empty email in `owner_identities`, compute `lastActiveAt` as the latest timestamp from `auth_sessions.last_used_at` and `sync_devices.last_sync_at` (including both mobile sync and MCP writes).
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

1. **Contracts (`@diana/contracts`):**
   - `packages/contracts/src/telemetry.ts` exports `DiagnosticsRecentActiveUserRowSchema` (`email`, `lastActiveAt`, `provider` reusing `AuthProviderSchema`) and includes `recentActiveUsers` (array of up to 10 rows) in `DiagnosticsSummaryResponseSchema`.
   - `packages/contracts/src/telemetry.test.ts` verifies parsing valid `recentActiveUsers` rows and rejecting > 10 entries or invalid provider/email fields.
2. **Server query (`@diana/api`):**
   - `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` ensures auth and sync schemas exist and queries `owner_identities`, `auth_sessions`, and `sync_devices` for up to 10 active signed-in users with non-empty emails.
   - Each `owner_id` appears at most once (deduplicated across linked providers, choosing the most recently updated non-empty email and its provider), with `lastActiveAt` equal to the latest timestamp across `auth_sessions.last_used_at` and `sync_devices.last_sync_at`, ordered by `lastActiveAt DESC`, `LIMIT 10`.
   - Accounts with no non-empty email or no session/sync activity are excluded; fresh databases with no auth/sync rows return `recentActiveUsers: []`.
   - Telemetry and analytics ingestion endpoints (`POST /api/analytics/events`, `POST /api/diagnostics/telemetry`) remain strictly PII-free and unchanged.
3. **Internal API & Dashboard UI (`@diana/api`):**
   - `GET /api/diagnostics/summary` returns `recentActiveUsers` under the existing internal-only access guard (`isInternalOrAuthorizedRequest`, `403` for external/Funnel requests without token, `Cache-Control: no-store`, no CORS).
   - `GET /diagnostics` renders a **Recent Active Users (Last 10)** table showing email, provider, and last active timestamp (UTC), with an empty state when no active signed-in users exist.

## Implementation plan

- [x] **Slice 1 — Contracts for recent active users (`@diana/contracts`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`.
  - `Interfaces`: `DiagnosticsRecentActiveUserRowSchema`, `DiagnosticsRecentActiveUserRow`, `DiagnosticsSummaryResponseSchema.shape.recentActiveUsers`.
- [x] **Slice 2 — Diagnostics summary query, API tests, and dashboard UI (`@diana/api`)**
  - `Files`: `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`, `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `getDiagnosticsSummary` (`recentActiveUsers`), `GET /api/diagnostics/summary`, `GET /diagnostics`.

## Shipped

- Added `DiagnosticsRecentActiveUserRowSchema` (`email`, `lastActiveAt`, `provider` reusing `AuthProviderSchema`) and `recentActiveUsers` (up to 10 entries) to `DiagnosticsSummaryResponseSchema` in `packages/contracts/src/telemetry.ts`, with unit tests in `packages/contracts/src/telemetry.test.ts`.
- Updated `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` to initialize auth and sync schemas alongside diagnostics and query the 10 most recently active signed-in users across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` joined with non-empty `owner_identities.email` (deduplicated per `owner_id`, ordered by latest activity descending, safely skipping unknown providers), while keeping telemetry/analytics ingestion strictly PII-free.
- Added the **Recent Active Users (Last 10)** table (with UTC timestamps and empty state) to the internal-only `GET /diagnostics` dashboard in `apps/api/src/app/diagnostics/page.tsx`.
- Added unit and route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts` covering ordering, 10-row cap, multi-provider deduplication, blank-email exclusion, fresh DBs, and `403` external/Funnel blocking.
