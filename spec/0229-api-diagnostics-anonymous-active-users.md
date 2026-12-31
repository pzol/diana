---
id: 0229-api-diagnostics-anonymous-active-users
title: Count not-logged-in users in active users and show their user ID in the diagnostics user list
status: release
build: 75
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [api, contracts, diagnostics, analytics, auth, sqlite]
---

# Count not-logged-in users in active users and show their user ID in the diagnostics user list

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0207-api-diagnostics-recent-active-users.md](./0207-api-diagnostics-recent-active-users.md), [0209-api-and-mobile-active-users-and-install-id-fix.md](./0209-api-and-mobile-active-users-and-install-id-fix.md)

## Brief

### Why

- **Not-logged-in users are missing from the `Active Users` KPI counts.** `getDiagnosticsSummary()` currently counts `activeUsers` (24h / 30d / 90d) strictly from signed-in `owner_id`s in `owner_identities`, so people using the app without signing in (who only emit `analytics_events` with `logged_in = 0` or legacy anonymous `sync_devices` rows) are invisible in the headline active-user count.
- **Not-logged-in users are missing from the Recent Active Users list.** `GET /diagnostics` only lists signed-in accounts with non-empty emails (`owner_identities`), so the operator cannot see recent anonymous activity or identify which anonymous user ID (`install_id` / `owner_id`) was active.

### What

- **Include not-logged-in users in `activeUsers` (24h / 30d / 90d) without double-counting signed-in users:**
  - Keep signed-in active user counting as `COUNT(DISTINCT owner_id)` across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` where `owner_id IN (SELECT owner_id FROM owner_identities)`.
  - Count not-logged-in active users per window (`24h`, `30d`, `90d`) from:
    1. Distinct `install_id` values in `analytics_events` active in that window whose events in that window all have `logged_in = 0` (excluding any `install_id` that also recorded `logged_in = 1` in that window so signing in on a device does not double-count the same person).
    2. Distinct anonymous `owner_id` values in `sync_devices` active in that window with no `owner_identities` row (legacy anonymous sync clients).
  - Report `activeUsers.{last24h, last30d, last90d}` as `signedIn + anonymous`, and add an optional additive `anonymousUsers: { last24h, last30d, last90d }` breakdown to `DiagnosticsSummaryResponseSchema` alongside `activeInstalls` so the KPI cards can display both the combined total and the breakdown:

```text
┌──────────────────────────────┐ ┌──────────────────────────────┐ ┌──────────────────────────────┐
│ Active Users (24h)           │ │ Active Users (30d)           │ │ Active Users (90d)           │
│ 5                            │ │ 8                            │ │ 11                           │
│ 2 not logged in · 6 installs │ │ 3 not logged in · 9 installs │ │ 4 not logged in · 12 installs│
└──────────────────────────────┘ └──────────────────────────────┘ └──────────────────────────────┘
```

- **Show not-logged-in users with their user ID in `Recent Active Users (Last 10)`:**
  - Extend `DiagnosticsRecentActiveUserRowSchema` in `@diana/contracts` so each row carries:
    - `email: z.string().min(1).nullable()` (`null` for not-logged-in users or signed-in accounts without an email),
    - `userId: z.string().min(1).optional()` (`owner_id` for signed-in or legacy anonymous sync users, `install_id` for anonymous analytics-only users),
    - `provider: z.union([AuthProviderSchema, z.literal("anonymous")])`,
    - `lastActiveAt: z.string()` (ISO-8601 UTC timestamp).
  - Merge signed-in users (latest `auth_sessions.last_used_at` / `sync_devices.last_sync_at`), legacy anonymous sync owners (`sync_devices` not in `owner_identities`), and anonymous analytics installs (`analytics_events` installs whose events are never `logged_in = 1`, using `MAX(event_ts_ms)` converted to UTC ISO-8601), sorted by `lastActiveAt DESC`, capped at **10** rows.
  - Update the `Recent Active Users (Last 10)` table on internal-only `GET /diagnostics` to rename the first column to **User / ID**, display `email` for signed-in users (with `userId` tooltip) and monospace `userId` (`install_id` / `owner_id`) with provider `not logged in` (`anonymous`) for not-logged-in users:

```text
Recent Active Users (Last 10)
User / ID                             Provider       Last Active (UTC)
alice@example.com                     google         2026-12-31 14:32:10
9f8b2c1a-4d3e-4a7b-9c2d-1e0f3a5b7c8d  not logged in  2026-12-31 14:18:05
bob@privaterelay.appleid.com          apple          2026-12-31 11:05:44
```

- **Keep telemetry ingestion and privacy boundaries unchanged:** `POST /api/analytics/events` and `POST /api/diagnostics/telemetry` remain strictly PII-free; `GET /diagnostics` and `GET /api/diagnostics/summary` remain gated by internal-only access checks (`403 Forbidden` externally, `Cache-Control: no-store`).

### What it costs

- **No mobile changes, no new dependencies, and no database schema migrations.** All required columns (`analytics_events.install_id`, `analytics_events.logged_in`, `analytics_events.event_ts_ms`, `sync_devices.owner_id`, `owner_identities.owner_id`) already exist.
- **Additive internal API change only.** `GET /api/diagnostics/summary` is an internal-only endpoint not consumed by mobile clients; `anonymousUsers` and `userId` are additive fields, and `email` becomes nullable alongside `provider: "anonymous"`.
- **Minor trade-offs:**
  - An anonymous user who clears app storage or reinstalls without signing in gets a new `install_id`, so each distinct anonymous install counts as a separate not-logged-in user (the best available identifier without PII).
  - KPI cards evaluate `MAX(logged_in) = 0` per window (`24h`/`30d`/`90d`), while `recentActiveUsers` evaluates `MAX(logged_in) = 0` across all retained analytics events (so an install that signed in historically and later signed out may appear in a shorter KPI window without appearing in the anonymous recent list).
  - Legacy pre-`requireAuth` anonymous `sync_devices` rows have no link to `analytics_events.install_id` and age out naturally over 90 days since current mobile clients do not sync without authentication.

## Requirements

1. **Contracts (`@diana/contracts`):**
   - `DiagnosticsRecentActiveUserRowSchema` in `packages/contracts/src/telemetry.ts` accepts:
     - `email: z.string().min(1).nullable()`,
     - `userId: z.string().min(1).optional()`,
     - `lastActiveAt: z.string()`,
     - `provider: z.union([AuthProviderSchema, z.literal("anonymous")])`,
     with a refinement ensuring at least one of `email` or `userId` is present (so a row is never blank).
   - `DiagnosticsSummaryResponseSchema` adds optional `anonymousUsers: { last24h, last30d, last90d }` (non-negative integers) alongside `activeUsers` and `activeInstalls`.
   - `packages/contracts/src/telemetry.test.ts` verifies parsing both signed-in and anonymous `recentActiveUsers` rows, optional `anonymousUsers`, and rejecting invalid providers or blank rows (neither `email` nor `userId`).
2. **Server diagnostics query & OTel (`@diana/api`):**
   - `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` computes:
     - Signed-in active users (`24h` / `30d` / `90d`): `COUNT(DISTINCT owner_id)` across `auth_sessions.last_used_at` and `sync_devices.last_sync_at` where `owner_id IN (SELECT owner_id FROM owner_identities)`.
     - Not-logged-in (anonymous) active users (`24h` / `30d` / `90d`): sum of:
       1. Distinct `install_id` in `analytics_events` active in that window whose events in that window all have `logged_in = 0` (`MAX(logged_in) = 0` within the window, so an install that signed in during the window is not double-counted).
       2. Distinct anonymous `owner_id` in `sync_devices` active in that window with no `owner_identities` row.
     - `activeUsers.{last24h, last30d, last90d} = signedIn + anonymous`, and `anonymousUsers.{last24h, last30d, last90d} = anonymous`.
     - `activeInstalls` and `mostUsedFeatures[].pctOfActiveInstalls` remain unchanged.
   - `recentActiveUsers` merges:
     1. Signed-in users (`owner_activity` joined with `owner_identities`, returning `email` or `null`, `userId: owner_id`, `provider`, `lastActiveAt`),
     2. Legacy anonymous sync owners (`sync_devices` owners not in `owner_identities`, returning `email: null`, `userId: owner_id`, `provider: "anonymous"`, `lastActiveAt`),
     3. Anonymous analytics installs (`analytics_events` installs where `MAX(logged_in) = 0` across recorded events, returning `email: null`, `userId: install_id`, `provider: "anonymous"`, `lastActiveAt` as UTC ISO-8601 from `MAX(event_ts_ms)`),
     ordered by `lastActiveAt DESC` (deterministic tie-breaker), capped at **10** rows.
   - Telemetry ingestion (`POST /api/analytics/events`, `POST /api/diagnostics/telemetry`) remains strictly PII-free and unchanged; `GET /api/diagnostics/summary` remains internal-only (`403` externally, `Cache-Control: no-store`) and validates against `DiagnosticsSummaryResponseSchema`.
   - Unit and route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts` cover:
     - Not-logged-in analytics installs (`logged_in = 0`) counted in `activeUsers` and `anonymousUsers`,
     - Installs that have both `logged_in = 0` and `logged_in = 1` in the same window excluded from `anonymousUsers` (no double counting),
     - Legacy anonymous `sync_devices` owners counted in `activeUsers` and `anonymousUsers`,
     - `recentActiveUsers` merging signed-in and anonymous users sorted by `lastActiveAt DESC`, showing `userId` and `provider: "anonymous"`, capped at 10,
     - Fresh empty DBs returning zeros and `recentActiveUsers: []`.
3. **Internal `/diagnostics` Dashboard UI (`@diana/api`):**
   - `GET /diagnostics` (`apps/api/src/app/diagnostics/page.tsx`) displays `summary.activeUsers` as the headline number on the `Active Users (24h / 30d / 90d)` KPI cards, with `{anonymous} not logged in · {installs} installs` as the sub-label (falling back to `{installs} installs` if `anonymousUsers` is absent).
   - The **Recent Active Users (Last 10)** table header changes from `Email` to `User / ID`.
   - Signed-in rows show `user.email` (with `user.userId` as `title` tooltip, or `user.userId` if `email` is `null`); anonymous rows show `user.userId` in monospace font and `not logged in` in the Provider column.
   - Empty state reads `No active users recorded yet.`

## Implementation plan

- [x] **Slice 1 — Contracts for anonymous active users and userId in recent active users (`@diana/contracts`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`.
  - `Interfaces`: `DiagnosticsRecentActiveUserRowSchema` (`email`, `userId`, `provider`, `lastActiveAt`), `DiagnosticsSummaryResponseSchema.shape.anonymousUsers`.
- [x] **Slice 2 — Diagnostics summary queries, route, tests, and `/diagnostics` UI (`@diana/api`)**
  - `Files`: `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`, `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `getDiagnosticsSummary` (`activeUsers`, `anonymousUsers`, `recentActiveUsers`), `GET /api/diagnostics/summary`, `GET /diagnostics`.

## Shipped

- Extended `DiagnosticsRecentActiveUserRowSchema` in `packages/contracts/src/telemetry.ts` with nullable `email`, optional `userId`, `provider: "google" | "apple" | "anonymous"`, and a refinement requiring `email` or `userId`, and added optional `anonymousUsers: { last24h, last30d, last90d }` to `DiagnosticsSummaryResponseSchema` with unit tests in `packages/contracts/src/telemetry.test.ts`.
- Updated `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` to count not-logged-in active users (`24h` / `30d` / `90d`) from window-scoped `analytics_events` installs with `MAX(logged_in) = 0` plus legacy anonymous `sync_devices` owners not in `owner_identities`, returning combined `activeUsers` and the `anonymousUsers` breakdown, and merging signed-in users, legacy anonymous sync owners, and anonymous analytics installs into `recentActiveUsers` (sorted by `lastActiveAt DESC`, capped at 10) with `userId` and `provider: "anonymous"`.
- Added `diagnostics.anonymous_24h` and `diagnostics.anonymous_30d` OTel attributes in `apps/api/src/app/api/diagnostics/summary/route.ts`, updated `GET /diagnostics` in `apps/api/src/app/diagnostics/page.tsx` to show `{anonymous} not logged in · {installs} installs` on the Active Users KPI cards and **User / ID** (monospace `userId` and `not logged in` for anonymous rows) in `Recent Active Users (Last 10)`, and expanded unit/route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts`.
