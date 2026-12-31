---
id: 0227-api-diagnostics-top-session-patterns
title: Show top 10 user session journey patterns with user counts and per-step time on diagnostics
status: spec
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
