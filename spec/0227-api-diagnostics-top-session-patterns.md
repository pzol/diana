---
id: 0227-api-diagnostics-top-session-patterns
title: Show top 10 user session journey patterns with user counts and per-step time on diagnostics
status: release
build: 73
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [api, contracts, diagnostics, analytics, sessions, sqlite]
---

# Show top 10 user session journey patterns with user counts and per-step time on diagnostics

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0205-api-and-mobile-analytics-and-diagnostics.md](./0205-api-and-mobile-analytics-and-diagnostics.md), [0209-api-and-mobile-active-users-and-install-id-fix.md](./0209-api-and-mobile-active-users-and-install-id-fix.md)

## Brief

### Why

- **Individual feature counts hide how users actually move through the app.** The `/diagnostics` dashboard currently shows isolated feature totals (`Most Used Features`) and aggregate session counts, so the operator cannot tell what multi-step workflows users repeat most often (for example, whether people open Dashboard then log from Recents, or go straight to Barcode Scan).
- **Drop-offs and friction are invisible without per-step timing.** Knowing that a flow occurs frequently does not reveal which step takes users the longest (such as food search vs. barcode scan vs. editing an entry).
- **Ordered session data is already collected on the server.** `analytics_events` already stores `install_id`, `session_id`, `sequence_index`, `event_name`, `feature_key`, `screen`, `params_json`, and `event_ts_ms`, so session journeys can be derived without adding mobile tracking or PII.

### What

- **Reconstruct user session journeys on the server (`apps/api`) for the selected diagnostics window (`24h` / `30d` / `90d`):**
  - Group rows in `analytics_events` (where `event_ts_ms >= windowCutoffMs`) by session `(install_id, session_id)` and sort events within each session by `sequence_index ASC` (with nulls last), then `event_ts_ms ASC`, then `rowid ASC`.
  - Exclude background/lifecycle noise events (`app_open`, `sync_complete`, `sync_error`) so patterns reflect user-visible screens and actions.
  - Map each remaining event to a canonical step key and human-readable label:
    - `screen_view` → `screen:<screen_id>` (reading `params_json.screen_id`, falling back to `screen`, then `"unknown"`), formatted as a readable screen name (e.g. `Dashboard`, `Timeline`, `Add Food`, `Plan`, `Calendar`, `More`, `Goal Plan`, `Settings: Sync`).
    - All other events → `feature_key` (e.g. `food_entry_add:recents`, `food_search`, `barcode_scan`, `ai_photo_scan`), using the label from `APP_ANALYTICS_FEATURE_CATALOGUE` with a readable fallback for uncatalogued events (`auth_sign_out`, `error_shown`).
  - Collapse consecutive identical step keys within a session into a single step so repeated actions (such as multiple keystroke searches or adding three recent items in a row) do not fragment identical journeys.
  - Cap each session journey at the first **8** collapsed steps so long sessions still cluster into recognizable patterns. Skip sessions with zero user-facing steps.
- **Measure per-step duration and aggregate Top 10 patterns:**
  - For each collapsed step `i` spanning `[t_start[i], t_end[i]]` in a session:
    - If there is a next step `i + 1`: `step_duration_ms = clamp(0, 1_800_000, t_start[i + 1] - t_start[i])` (capped at 30 minutes to prevent overnight/clock-jump outliers from distorting averages).
    - If step `i` is the final step in the session: if the collapsed run has multiple events (`t_end[i] > t_start[i]`), `step_duration_ms = clamp(0, 1_800_000, t_end[i] - t_start[i])`; otherwise `null` (unknown exit dwell time).
  - Total session duration for the pattern is `clamp(0, 1_800_000, last_event_ts - first_event_ts)` across the session's kept steps.
  - Group sessions by exact step-key sequence (`step_1 > step_2 > ...`), compute:
    - `uniqueUsers` (distinct `install_id` count, keeping analytics strictly PII-free),
    - `sessionCount` (distinct `(install_id, session_id)` count),
    - `pctOfSessions` (percentage of analyzed non-empty sessions in the window, rounded to 1 decimal),
    - `medianTotalDurationMs` (median total session duration across matching sessions),
    - per-step `medianDurationMs` and `avgDurationMs` (`null` when no matching session recorded a measurable duration for that terminal step).
  - Rank patterns by `uniqueUsers DESC, sessionCount DESC, patternKey ASC` and return the **top 10**.

**Worked example:**

Suppose Install A has one session with timestamps (in seconds):
`0s app_open` → `1s screen_view(dashboard)` → `6s screen_view(timeline)` → `10s food_search` → `14s food_search` → `22s food_entry_add(search)`.
1. Drop `app_open`.
2. Collapse consecutive `food_search` (`[10s, 14s]`) into one step.
3. Steps and durations:
   - `Dashboard` (`screen:dashboard`): `6s - 1s = 5s`
   - `Timeline` (`screen:timeline`): `10s - 6s = 4s`
   - `Polish Food Search` (`food_search`): `22s - 10s = 12s`
   - `Add Food (Search)` (`food_entry_add:search`): `null` (single terminal event)
4. Total duration: `22s - 1s = 21s`. Pattern: `Dashboard → Timeline → Polish Food Search → Add Food (Search)`.

- **Extend the diagnostics summary contract (`@diana/contracts`):**
  - Add additive schemas `DiagnosticsSessionPatternStepSchema` and `DiagnosticsSessionPatternRowSchema`, and include `topSessionPatterns` (max 10 items) in `DiagnosticsSummaryResponseSchema` returned by `GET /api/diagnostics/summary`.
- **Render on the internal `/diagnostics` dashboard (`apps/api`):**
  - Add a **Top 10 User Session Patterns ({window})** section showing each ranked journey as a visual step chain (`Step [median time] → Step [median time] → ...`) alongside user count, session count (% of sessions), and median total duration:

```text
Top 10 User Session Patterns (30d)
#   Users (Sessions)       Total   User Journey (median time per step)
1   18 users · 64 sess     38s     [Dashboard · 5s] → [Timeline · 6s] → [Polish Food Search · 18s] → [Add Food (Search) · —]
    (24.6% of sessions)
2   12 users · 41 sess     19s     [Dashboard · 4s] → [Timeline · 8s] → [Add Food (Recents) · 7s]
    (15.8% of sessions)
```

  - Show a concise empty state (`No user session patterns recorded in this window.`) when no qualifying sessions exist.

### What it costs

- **No mobile changes, no new dependencies, and no schema migrations.** Uses existing `analytics_events` columns and indexes (`idx_analytics_events_ts`, `idx_analytics_events_install_ts`).
- **Query cost:** Reads `analytics_events` within the selected window (`<= 100,000` retained rows total per retention cap) on an internal-only, uncached diagnostics route (`GET /diagnostics`, `GET /api/diagnostics/summary`). Aggregating in JS from a single indexed scan over the window keeps SQL portable across SQLite and Turso with negligible latency.
- **Privacy boundary:** Remains strictly anonymous (`install_id` counts only; no emails or `owner_id` joined).

## Requirements

1. **Contracts (`@diana/contracts`):**
   - `packages/contracts/src/telemetry.ts` exports `DiagnosticsSessionPatternStepSchema` (`key`, `label`, `kind: "screen" | "action"`, `medianDurationMs: number | null`, `avgDurationMs: number | null`) and `DiagnosticsSessionPatternRowSchema` (`patternKey`, `uniqueUsers`, `sessionCount`, `pctOfSessions`, `medianTotalDurationMs`, `steps` with 1..8 entries).
   - `DiagnosticsSummaryResponseSchema` adds `topSessionPatterns` as an additive optional array of up to 10 `DiagnosticsSessionPatternRowSchema` rows.
   - `packages/contracts/src/telemetry.test.ts` covers valid `topSessionPatterns` parsing (including nullable terminal step durations and omitted field for backwards compatibility) and rejects > 10 patterns, > 8 steps, empty steps, or negative durations.
2. **Server aggregation (`@diana/api`):**
   - `getDiagnosticsSummary()` in `apps/api/src/lib/diagnosticsDb.ts` queries `analytics_events` within the selected window (`24h` / `30d` / `90d`), groups by `(install_id, session_id)`, and orders events by `sequence_index ASC NULLS LAST, event_ts_ms ASC, rowid ASC`.
   - Excludes background/lifecycle noise (`app_open`, `sync_complete`, `sync_error`), maps `screen_view` to `screen:<screen_id>` (`kind: "screen"`) and user events to `feature_key` (`kind: "action"`), collapses consecutive identical step keys, caps journeys at 8 collapsed steps, and skips sessions with zero user-facing steps.
   - Computes per-step duration (`t_start[i+1] - t_start[i]` whenever a following step exists in the session — including from step 8 to step 9 on truncated journeys; `t_end[i] - t_start[i]` for multi-event terminal runs; `null` for single-event terminal steps), clamps individual step and total session durations to `[0, 1_800_000]` ms (30 minutes), and computes `medianDurationMs`, `avgDurationMs`, `medianTotalDurationMs`, `uniqueUsers`, `sessionCount`, and `pctOfSessions` (share of analyzed non-empty sessions in the window, rounded to 1 decimal, clamped to `[0, 100]`).
   - Uses a collision-free `patternKey` (`JSON.stringify(stepKeys)`) and `Map`-based screen label lookup so arbitrary client `screen_id` values cannot collide or trigger prototype lookups.
   - Ranks patterns by `uniqueUsers DESC, sessionCount DESC, patternKey ASC`, returns at most 10 rows, and returns `[]` on empty databases or windows with no qualifying sessions.
   - Remains strictly PII-free (only `analytics_events` columns; no emails or `owner_id` joined).
3. **Internal API & Dashboard UI (`@diana/api`):**
   - `GET /api/diagnostics/summary` returns `topSessionPatterns` under the existing internal-only access guard (`isInternalOrAuthorizedRequest`, `403` for external requests, `Cache-Control: no-store`).
   - `GET /diagnostics` renders a **Top 10 User Session Patterns ({window})** section showing rank, distinct user count, session count, `% of sessions` bar, median total duration, and a visual step-by-step journey chain (`Screen` / `Action` indicator, step label, formatted median duration with average tooltip, proportional step time bar, and slowest-step highlight), plus an empty state when none exist.

## Implementation plan

- [x] **Slice 1 — Contracts for top user session patterns (`@diana/contracts`)**
  - `Files`: `packages/contracts/src/telemetry.ts`, `packages/contracts/src/telemetry.test.ts`.
  - `Interfaces`: `DiagnosticsSessionPatternStepSchema`, `DiagnosticsSessionPatternStep`, `DiagnosticsSessionPatternRowSchema`, `DiagnosticsSessionPatternRow`, `DiagnosticsSummaryResponseSchema.shape.topSessionPatterns`.
- [x] **Slice 2 — Session journey aggregation, API tests, and `/diagnostics` dashboard UI (`@diana/api`)**
  - `Files`: `apps/api/src/lib/diagnosticsDb.ts`, `apps/api/src/lib/diagnosticsDb.test.ts`, `apps/api/src/app/api/diagnostics/summary/route.test.ts`, `apps/api/src/app/diagnostics/page.tsx`.
  - `Interfaces`: `getDiagnosticsSummary` (`topSessionPatterns`), `GET /api/diagnostics/summary`, `GET /diagnostics`.

## Shipped

- Added `DiagnosticsSessionPatternStepSchema`, `DiagnosticsSessionPatternRowSchema`, and additive optional `topSessionPatterns` (up to 10 patterns, up to 8 steps each) to `DiagnosticsSummaryResponseSchema` in `packages/contracts/src/telemetry.ts`, with unit tests in `packages/contracts/src/telemetry.test.ts`.
- Implemented `aggregateTopSessionPatterns()` in `apps/api/src/lib/diagnosticsDb.ts` to query `analytics_events` for the selected diagnostics window (`24h` / `30d` / `90d`), filter out background noise (`app_open`, `sync_complete`, `sync_error`) in SQL, order by `sequence_index ASC NULLS LAST, event_ts_ms ASC, rowid ASC`, map screens via a `Map`-based label table and actions via `APP_ANALYTICS_FEATURE_CATALOGUE`, collapse consecutive identical steps, cap journeys at 8 steps while preserving step 8's duration to step 9 on truncated sessions, clamp durations to 30 minutes, group by collision-free JSON `patternKey`, rank top 10 by `uniqueUsers DESC, sessionCount DESC, patternKey ASC`, and stay strictly PII-free.
- Added the **Top 10 User Session Patterns ({window})** section to `apps/api/src/app/diagnostics/page.tsx` displaying rank, distinct user count, session count, relative share bar, median total duration, and step-by-step journey chips with Screen/Action indicators, formatted median durations (with average tooltips), proportional step time bars, slowest-step amber highlight, overflow wrapping, and empty state.
- Added unit and route tests in `apps/api/src/lib/diagnosticsDb.test.ts` and `apps/api/src/app/api/diagnostics/summary/route.test.ts` covering the worked example, ranking & caps, 8th-step duration preservation, 30-minute clamping, window filtering, legacy `sequence_index` ordering, multi-session median vs. mean, prototype-property and delimiter-collision regression cases, and `403` external access blocking.
