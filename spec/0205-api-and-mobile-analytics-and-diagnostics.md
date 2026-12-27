---
id: 0205-api-and-mobile-analytics-and-diagnostics
title: Xenia-style mobile analytics & diagnostics stored on the local server API with Settings opt-out
status: release
build: 45
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, analytics, diagnostics, telemetry, privacy, settings, sqlite]
---

# Xenia-style mobile analytics & diagnostics stored on the local server API with Settings opt-out

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md)

## Brief

### Why

- **App usage, slow screens, and client errors are invisible today.** `apps/api` emits structured server-side OpenTelemetry JSON lines (`otel.ts`), but `apps/mobile` records neither usage analytics nor client-side errors, screen navigation timings, or API call latencies.
- **No third-party SDKs or external clouds are needed.** Diana already runs a first-party local server (`apps/api` on `mini2` with `@libsql/client` SQLite / Turso). Following Xenia's first-party collector pattern (`0115`, `0221`, `0222`), Diana can capture typed events, spans, and error logs with zero third-party SDK bloat and persist them directly in the local server database.
- **Users must be able to opt out cleanly.** Analytics and error/diagnostics reporting need independent opt-out switches in Settings that immediately stop collection and wipe any unsent local buffers when disabled.

### What

#### Two independent signals, one first-party local server

```text
apps/mobile (opt-out switches in Settings: both ON by default)
  ├─ Usage Analytics (on/off) ──▶ track(id, params) ──▶ chunked AsyncStorage queue (≤ 500, 72h TTL)
  │     POST /api/analytics/events (≤ 25 events, ≤ 64 KB, no auth/deviceId)
  │                                  │
  ├─ Error & Diagnostics (on/off) ──▶ screen spans, API spans (+ traceparent), JS error logs
  │     POST /api/diagnostics/telemetry (OTLP/JSON, ≤ 64 KB, no auth/deviceId)
  │                                  │
  ▼                                  ▼
apps/api (local SQLite / Turso via @libsql/client, same DB as syncDb)
  ├─ guard: 64 KB cap, per-IP rate limit, CORS, strict Zod validation + PII scrubbing
  ├─ store: analytics_events (100d retention), diagnostics_spans & diagnostics_logs (30d retention)
  ├─ emit:  optional stdout JSON lines via existing otel.ts
  ├─ API:   GET /api/diagnostics/summary?window=24h|30d|90d (DAU/MAU/90d, feature ranking, unused features, errors, spans)
  └─ UI:    GET /diagnostics (internal-only server usage & diagnostics dashboard)
```

- **Shared contracts (`packages/contracts`):**
  - New `telemetry.ts` module (kept separate from existing nutrition `analytics.ts`) defining:
    - **App Analytics catalogue (`APP_ANALYTICS_EVENT_SCHEMAS`)**: append-only typed event map covering Diana's core flows (`app_open`, `screen_view`, `food_entry_add`, `food_entry_edit`, `food_entry_delete`, `food_entry_copy_move`, `food_search`, `barcode_scan`, `nutrition_label_ocr`, `weight_log`, `goal_plan_save`, `targets_update`, `csv_export`, `csv_import`, `sync_complete`, `sync_error`, `auth_sign_in`, `auth_sign_out`, `error_shown`).
    - Batch envelope (`AppAnalyticsBatchRequest` / `AppAnalyticsBatchResponse`, `ANALYTICS_MAX_BATCH_EVENTS = 25`, `ANALYTICS_MAX_EVENT_AGE_MS = 72h`, `ANALYTICS_MAX_BODY_BYTES = 64 KB`).
    - **OTLP/JSON Diagnostics contract (`OtlpTelemetryRequest` / `TelemetryIntakeResponse`)** modeled directly on Xenia's `packages/contracts/src/telemetry.ts`: bounded `resourceSpans` and `resourceLogs`, `TELEMETRY_ATTR_ALLOWLIST`, and shared `looksLikePii()` detector (redacting emails, IPv4/IPv6, phone-like digit sequences, query strings, and tokens while exempting UUIDs/hex IDs/ISO dates).
  - **Privacy by construction:** No food names, meal titles, free-text notes, body weights, calorie values, emails, `ownerId`, or auth tokens are ever accepted in analytics or diagnostics payloads.

- **Local server storage API (`apps/api`):**
  - Dedicated `diagnosticsDb.ts` sharing `@libsql/client` (`getDefaultSyncDb()`) with idempotent `CREATE TABLE IF NOT EXISTS` tables:
    - `analytics_events (event_id PRIMARY KEY, install_id, session_id, event_name, screen, engagement_time_msec, event_ts_ms, platform, app_version, build_number, logged_in, params_json, received_at)`
    - `diagnostics_spans (id PRIMARY KEY, trace_id, span_id, parent_span_id, name, kind, start_time_ns, end_time_ns, duration_ms, status_code, service_name, platform, app_version, build_number, attrs_json, received_at)`
    - `diagnostics_logs (id PRIMARY KEY, trace_id, span_id, severity_number, severity_text, body, error_type, screen_id, service_name, platform, app_version, build_number, attrs_json, time_ns, received_at)`
  - **`POST /api/analytics/events`**: 64 KB cap (`413`), rate limit (`429`), CORS, rejects batches where `consent.analytics !== true` (`400`), drops unknown event IDs and events older than 72 hours, strips unknown parameters, deduplicates by `event_id` (`INSERT OR IGNORE`), and returns `202 Accepted` with `{ ok: true, accepted, dropped }`.
  - **`POST /api/diagnostics/telemetry`**: 64 KB cap (`413`), rate limit (`429`), CORS, validates OTLP/JSON spans and logs, strips non-allowlisted attributes and PII via `looksLikePii()`, forces `service.name = "diana-mobile"` and `diana.origin = "app"`, stores accepted spans/logs in SQLite, and returns `202 Accepted` with `{ ok: true, accepted: { spans, logs }, dropped: { spans, logs } }`.
  - **`GET /api/diagnostics/summary`**: Internal-only (private/Tailscale/loopback IP or valid `DIANA_SYNC_TOKEN`). Supports `?window=24h|30d|90d` (default `30d`) and returns:
    - **Active users (`COUNT(DISTINCT install_id)`)**: 24h, 30d, and 90d active installs, plus event & session totals and a 30-day daily active installs series.
    - **Most-used features**: ranked list of canonical Diana features (and `food_entry_add` sources) with event count, unique installs, and `% of active installs` in the selected window.
    - **Unused features**: every catalogued Diana feature / entry source with **0 events** in the selected window (24h, 30d, or 90d) so dead or undiscovered features stand out immediately.
    - **Errors & performance**: recent error logs (grouped + latest), error count, and slowest spans (`p50`, `p95`, `max`, error rate).
  - **Internal Usage & Diagnostics Dashboard (`GET /diagnostics`)**:
    - Next.js App Router page served by `apps/api` (no extra UI/chart libraries — clean HTML/CSS + inline SVG bars).
    - **Internal-only access guard:** Allowed from loopback (`127.0.0.1` / `::1`), Tailscale CGNAT (`100.64.0.0/10`), and RFC1918 LAN (`10/8`, `172.16/12`, `192.168/16`), or with a valid `DIANA_SYNC_TOKEN` header; returns `403 Forbidden` for public/external proxy requests (e.g. Tailscale Funnel without token).
    - Displays KPI cards (**Active Users 24h / 30d / 90d**, total events, errors 24h), a `24h | 30d | 90d` window switcher, a 30-day daily active users bar chart, **Most Used Features** ranked bar table, **Unused Features** callout list, **Recent Errors**, and **Slowest Spans**:

```text
Diana Usage & Diagnostics (Internal)            [24h] [30d*] [90d]
┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ Active 24h   │ │ Active 30d   │ │ Active 90d   │ │ Errors 24h   │
│     12       │ │     48       │ │     91       │ │      3       │
└──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘
Most Used Features (30d)              Unused Features (0 events in 30d)
  food_entry_add (recents)   412 · 92%  • nutrition_label_ocr
  food_search                205 · 78%  • csv_import
  weight_log (health_conn)   144 · 65%  • shared_meal
Recent Errors & Slow Spans ...
```

  - **Automatic retention pruning:** Opportunistically deletes `analytics_events` older than `DIANA_ANALYTICS_RETENTION_DAYS` (default `100` days so the 90-day window stays complete) and `diagnostics_spans` / `diagnostics_logs` older than `DIANA_DIAGNOSTICS_RETENTION_DAYS` (default `30` days), with a per-table row cap (default `100_000` rows) so local SQLite stays bounded.

- **Mobile analytics & diagnostics engines (`apps/mobile`):**
  - **Privacy preferences store (`privacyStore.ts`):** Pure, Node-testable store backed by `AsyncStorage` (`diana.privacy.v1`) with two independent booleans:
    - `analyticsEnabled: boolean` (default `true`)
    - `errorReportingEnabled: boolean` (default `true`)
  - **Analytics engine (`features/analytics/`):** Pure, Node-testable `AnalyticsEngine` + chunked `AnalyticsQueue` (Xenia `0115` pattern):
    - Synchronous `track(id, params)` reading a cached opt-out snapshot; drops immediately when `analyticsEnabled === false`.
    - Random analytics-only `install_id` (separate from `deviceId` / `ownerId`), integer `session_id` (renewed after 30 min in background), `engagement_time_msec`.
    - Bounded chunked AsyncStorage queue (max 500 events, 72h TTL, ack-by-`event_id`), flushed on idle (`5 s`) / max wait (`30 s`), background, and web `visibilitychange` (`keepalive: true`), with exponential backoff on 5xx/429/network errors.
    - Opting out immediately aborts in-flight sends, wipes in-memory + AsyncStorage chunks, and rotates `install_id`.
    - `__DEV__` builds run strict Zod + PII checks and warn/throw loudly.
  - **Diagnostics / telemetry engine (`features/telemetry/`):** Pure, Node-testable `TelemetryEngine` (Xenia `0222` pattern):
    - Respects `errorReportingEnabled` independently of `analyticsEnabled`; opting out immediately aborts in-flight sends, wipes buffered spans/logs, and stops attaching `traceparent` headers.
    - Captures:
      1. **Screen navigation timings** (`screen.navigation.<screen>`) on Expo Router pathname changes.
      2. **API client spans** (`startApiSpan`) with W3C `traceparent` propagation so mobile calls link to `apps/api`'s `withOtelRoute()` traces.
      3. **JS errors & crashes** via a root React `ErrorBoundary`, global `ErrorUtils` handler (preserving the default handler), and `unhandledrejection` listener, with `sanitizeErrorForLog()` stripping PII and query strings.
    - Bounded in-memory buffer (max 200 spans, 200 logs), 64 KB batch fitting, idle (`5 s`) / max wait (`30 s`) flush, immediate flush on background / fatal error, and exponential backoff.
  - **No `Authorization` or `ownerId` / `deviceId` headers** on `/api/analytics/events` or `/api/diagnostics/telemetry` requests.

- **Settings UI — Privacy & Diagnostics (`apps/mobile`):**
  - Add a **Privacy & Diagnostics** card in Settings (in `SettingsScreen.tsx`, and structured as a standalone `PrivacyDiagnosticsCard.tsx` component so it plugs cleanly into the `0105` More subscreens hub):

```text
┌────────────────────────────────────────────────────────┐
│ Privacy & Diagnostics                                  │
│                                                        │
│ Usage Analytics                              [  ON  ]  │
│ Send anonymous feature & screen events to your         │
│ Diana server. Turning off clears queued events.        │
│ ────────────────────────────────────────────────────── │
│ Error & Crash Reporting                      [  ON  ]  │
│ Send sanitized crash logs & performance timings to     │
│ your Diana server. Turning off clears buffered logs.   │
└────────────────────────────────────────────────────────┘
```

  - In `__DEV__` builds, include a compact expandable diagnostics footer showing `install_id`, queued event/span/log counts, last send status, and a **Flush Now** test button.

### What it costs

- **No new npm or native mobile dependencies.** Uses existing `@libsql/client` on the API and `AsyncStorage`, `fetch`, `AppState`, and `expo-crypto` on mobile.
- **Modest local SQLite storage on `mini2`:** ~300–500 bytes per event/span/log; with 100-day analytics retention, 30-day span/log retention, and a 100k row cap per table, disk overhead stays under ~50 MB even with heavy daily use.
- **Small request volume on the local server:** Batched every 5–30 s during active use and on backgrounding, adding negligible load to `apps/api` and zero blocking on local-first food logging.

## Requirements

1. **Shared contracts & PII safety (`@diana/contracts`):**
   - `packages/contracts/src/telemetry.ts` exports `APP_ANALYTICS_EVENT_SCHEMAS`, `APP_ANALYTICS_ALLOWED_PARAMS`, `APP_ANALYTICS_FEATURE_CATALOGUE`, `AppAnalyticsBatchRequestSchema`, `AppAnalyticsBatchResponseSchema`, `OtlpTelemetryRequestSchema`, `TelemetryIntakeResponseSchema`, `DiagnosticsSummaryResponseSchema`, `TELEMETRY_ATTR_ALLOWLIST`, and `looksLikePii()`.
   - No event schema accepts food names, meal titles, free text, weights, calorie numbers, emails, or account IDs.
2. **Local server persistence & ingestion (`apps/api`):**
   - `POST /api/analytics/events` enforces 64 KB cap (`413`), ≤ 25 events (`400`), per-IP rate limit (`429`), CORS, `consent.analytics === true` (`400`), drops unknown event IDs and events > 72h old, strips unknown params, deduplicates by `event_id`, persists to `analytics_events`, and returns `202`.
   - `POST /api/diagnostics/telemetry` enforces 64 KB cap (`413`), per-IP rate limit (`429`), CORS, strips non-allowlisted attributes and PII (`looksLikePii()`), forces `service.name = "diana-mobile"` and `diana.origin = "app"`, persists to `diagnostics_spans` and `diagnostics_logs`, and returns `202`.
   - Opportunistic retention pruning enforces `DIANA_ANALYTICS_RETENTION_DAYS` (default `100`), `DIANA_DIAGNOSTICS_RETENTION_DAYS` (default `30`), and a per-table row cap (default `100_000`).
3. **Internal server usage dashboard (`apps/api`):**
   - `GET /api/diagnostics/summary?window=24h|30d|90d` and `GET /diagnostics` are restricted to loopback, Tailscale CGNAT (`100.64.0.0/10`), and RFC1918 LAN IPs (or valid `DIANA_SYNC_TOKEN`), returning `403` for external/public proxy requests without token.
   - Reports active users (`COUNT(DISTINCT install_id)`) for 24h, 30d, and 90d, a 30-day daily active users series, ranked most-used features (with event counts, unique installs, and `% of active installs`), an explicit list of unused catalogued features (`0` events in window), recent error logs, and slowest spans.
4. **Mobile analytics & diagnostics engines with Settings opt-out (`apps/mobile`):**
   - `privacyStore.ts` persists `analyticsEnabled` and `errorReportingEnabled` (both `true` by default) in `AsyncStorage` (`diana.privacy.v1`).
   - Disabling `analyticsEnabled` immediately drops new `track()` calls, aborts in-flight flushes, wipes in-memory + AsyncStorage analytics chunks, and rotates `install_id`.
   - Disabling `errorReportingEnabled` immediately drops new spans/error logs, aborts in-flight flushes, wipes buffered spans/logs, and stops attaching `traceparent`.
   - `PrivacyDiagnosticsCard` in Settings renders both independent switches (plus a dev/preview diagnostics footer).
   - Root layout wires lifecycle flushes (`AppState` background + web `visibilitychange` keepalive), `screen_view` + `screen.navigation.<screen>` spans, `AppErrorBoundary`, global JS error / unhandled rejection capture, `traceparent` header propagation on API calls, and core feature `track()` calls.

## Implementation plan

- [x] **Slice 1 — Shared telemetry & analytics contracts (`@diana/contracts`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`, `packages/contracts/src/index.ts`.
  - `Interfaces`: `APP_ANALYTICS_EVENT_SCHEMAS`, `APP_ANALYTICS_FEATURE_CATALOGUE`, `AppAnalyticsBatchRequestSchema`, `OtlpTelemetryRequestSchema`, `DiagnosticsSummaryResponseSchema`, `TELEMETRY_ATTR_ALLOWLIST`, `looksLikePii`.
- [x] **Slice 2 — Local server storage, ingestion APIs, and internal usage dashboard (`@diana/api`)**
  - `Files`: `apps/api/src/lib/internalAccess.ts`, `apps/api/src/proxy.ts`, `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/lib/rateLimit.ts`, `apps/api/src/lib/cors.ts`, `apps/api/src/app/api/analytics/events/route.ts`, `apps/api/src/app/api/analytics/events/route.test.ts`, `apps/api/src/app/api/diagnostics/telemetry/route.ts`, `apps/api/src/app/api/diagnostics/telemetry/route.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`, `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `isInternalHeaders`, `isInternalOrAuthorizedRequest`, `ingestAnalyticsBatch`, `ingestTelemetryBatch`, `getDiagnosticsSummary`, `pruneDiagnosticsTables`, `POST /api/analytics/events`, `POST /api/diagnostics/telemetry`, `GET /api/diagnostics/summary`, `GET /diagnostics`.
- [x] **Slice 3 — Mobile privacy store, analytics & telemetry engines, and Settings opt-out card (`@diana/mobile`)**
  - `Files`: `apps/mobile/src/lib/privacyStore.ts`, `apps/mobile/src/lib/privacyStore.test.ts`, `apps/mobile/src/lib/runtimeInfo.ts`, `apps/mobile/src/features/analytics/{queue,core,client,index}.ts`, `apps/mobile/src/features/analytics/analytics.test.ts`, `apps/mobile/src/features/telemetry/{trace,privacy,core,client,index}.ts`, `apps/mobile/src/features/telemetry/telemetry.test.ts`, `apps/mobile/src/features/settings/PrivacyDiagnosticsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/settings/privacy.tsx`.
  - `Interfaces`: `createPrivacyStore`, `usePrivacyPrefs`, `setAnalyticsEnabled`, `setErrorReportingEnabled`, `AnalyticsQueue`, `AnalyticsEngine`, `track`, `TelemetryEngine`, `startApiSpan`, `startScreenNavigation`, `recordErrorLog`, `PrivacyDiagnosticsCard`.
- [x] **Slice 4 — Root lifecycle, error boundary, `traceparent`, and feature event instrumentation (`@diana/mobile`)**
  - `Files`: `apps/mobile/src/features/telemetry/ErrorBoundary.tsx`, `apps/mobile/src/features/telemetry/globalErrors.ts`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/lib/foodSearch.ts`, `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/healthConnectSync.ts`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/entry/NutritionLabelScannerSheet.tsx`, `apps/mobile/src/features/settings/HealthConnectCard.tsx`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/features/settings/ImportExportCsvCard.tsx`, `apps/mobile/src/features/goals/GoalPlanScreen.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`.
  - `Interfaces`: `AppErrorBoundary`, `installGlobalErrorHandlers`, screen navigation + `screen_view` tracking, `traceparent` API spans, and core feature `track()` events.

## Shipped

- Delivered `@diana/contracts` telemetry & app-analytics contracts (`packages/contracts/src/telemetry.ts`) with an append-only Diana event catalogue, canonical feature catalogue for usage/unused tracking, OTLP/JSON span and log schemas (with per-request 50-span / 50-log caps), `TELEMETRY_ATTR_ALLOWLIST`, shared `looksLikePii()`, and `sanitizeTelemetryText()`.
- Delivered `@diana/api` local SQLite/Turso telemetry storage (`diagnosticsDb.ts`: `analytics_events`, `diagnostics_spans`, `diagnostics_logs` with 100d/30d/100k-row retention pruning, `event_id` deduplication, deterministic severity derivation, and grouped error counts), `POST /api/analytics/events`, `POST /api/diagnostics/telemetry`, `traceparent` CORS support, internal-only `GET /api/diagnostics/summary` (no CORS), and the internal `GET /diagnostics` usage dashboard (24h/30d/90d active users, 30d DAU chart, most-used & unused features, recent errors, slowest spans) guarded by `internalAccess.ts` and `src/proxy.ts` (HTTP 403 for external/Funnel requests without `DIANA_SYNC_TOKEN`).
- Delivered `@diana/mobile` `privacyStore` (`diana.privacy.v1`, fail-closed on read error, hydration-gated), Xenia-style `AnalyticsEngine` + chunked `AnalyticsQueue` (500-event cap, 72h TTL, separate `install_id` rotated on opt-out, immediate wipe on opt-out), `TelemetryEngine` (screen navigation spans, API spans with W3C `traceparent`, identity-based ack + follow-up flush for fatal errors, `AppErrorBoundary`, and Hermes/web global error handlers), dedicated **Privacy & Diagnostics** Settings subscreen (`/settings/privacy`) linked from `MoreHubScreen`, and privacy-safe feature instrumentation across core screens.
