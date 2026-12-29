---
id: 0134-mobile-bowel-tracking
title: Opt-in bowel movement tracking (Bristol Stool Scale) with timeline, trends, and CSV export
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, api, contracts, bowel, gut-health, bristol-scale, timeline, dashboard, settings, csv, sync]
---

# Opt-in bowel movement tracking (Bristol Stool Scale) with timeline, trends, and CSV export

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Users who want to connect their diet to digestion currently have to maintain two separate apps.** Nutrition trackers (MacroFactor, Cronometer, Diana today) omit bowel tracking, while dedicated IBS/gut diaries (Bowelle, Cara Care, mySymptoms) force users to re-log every meal in a second, slower food diary — causing rapid drop-off.
- **Most bowel-tracking apps over-complicate daily logging or intrude on users who do not need it.** Multi-screen forms create friction during urgent moments, while always-on bathroom UI feels out of place for users who only want calorie and macro tracking.
- **OS health hubs cannot bridge the gap.** Neither Apple HealthKit nor Android Health Connect provides a native bowel-movement or Bristol Stool Scale data type, so gut logs cannot be imported from another app into Diana's nutrition timeline.

### What

Add an **opt-in, local-first Bowel Tracking feature** controlled by a **Settings toggle (off by default)** in `More → Preferences`. When disabled, zero bowel-tracking UI appears anywhere in the app. When enabled, users get **1-tap Bristol Stool Scale (1–7) quick check-in** and an **Alcohol-style daily trend graph** on the Dashboard, 2-tap logging on the hourly Timeline, preceding 24h fiber/calorie context, cross-device sync, and a doctor-ready CSV export.

#### 1. Preferences Toggle — Opt-In & Discreet (`apps/mobile`, `@diana/contracts`)

- Add `showBowelTracking: boolean` (default **`false`**) to persisted user preferences in `foodLogStore` and the synced `preferences` payload.
- Add a **Bowel tracking** section to `More → Preferences` (`PreferencesSettingsCard.tsx`):
  ```text
  More ──▶ Preferences
  ┌──────────────────────────────────────────┐
  │ Bowel tracking                           │
  │ Enable bowel tracking               [○ ] │
  │ Log Bristol Stool Scale entries on your  │
  │ timeline and view gut trends on the      │
  │ Dashboard. Turning this off hides the UI │
  │ without deleting stored entries.         │
  │                                          │
  │ (Shown when enabled)                     │
  │ [ Export bowel log (CSV)               ] │
  └──────────────────────────────────────────┘
  ```
- When **disabled**: hides all bowel UI across `TimelineScreen`, `DashboardScreen`, and quick-add affordances. Stored entries remain intact locally and in sync so re-enabling restores full history.
- Update the `Preferences` row subtitle on `MoreHubScreen` to reflect active preference toggles concisely.

#### 2. Data Model, Bristol Scale & Analytics (`@diana/contracts`, `apps/api`)

- Define `BowelEntrySchema` in `@diana/contracts`:
  - `id: string`
  - `date: DateKey` (`YYYY-MM-DD`)
  - `hour: number` (`0..23`), optional `minute?: number` (`0..59`)
  - `bristolType: 1 | 2 | 3 | 4 | 5 | 6 | 7`
  - Optional secondary fields (never required):
    - `volume?: "small" | "medium" | "large"`
    - `urgency?: "normal" | "urgent" | "straining"`
    - `symptoms?: ("bloating" | "cramps" | "gas" | "nausea")[]`
    - `blood?: boolean`
    - `mucus?: boolean`
    - `note?: string` (trimmed, max 300 chars)
  - `createdAt: string`, `updatedAt: string`
- Define `BRISTOL_SCALE` clinical metadata (`1–2` = `"constipated"`, `3–4` = `"ideal"`, `5–7` = `"loose"`) with concise user-facing labels (e.g., `1 Hard lumps`, `2 Lumpy sausage`, `3 Cracked sausage`, `4 Smooth & soft`, `5 Soft blobs`, `6 Mushy`, `7 Watery`).
- Extend `SyncEntityTypeSchema` with `"bowel_entry"` so bowel entries sync idempotently through the existing JSON-payload `sync_records` pipeline with zero database schema migration.
- Pure analytics helpers in `@diana/contracts`:
  - `computeBowelTrends(entries, days, endDate)` → daily points (`count`, `avgBristol`, `hasRedFlag`, `entries`), plus window summary (`totalCount`, `avgPerDay`, `avgBristol`, `idealPct`, `constipatedPct`, `loosePct`, `redFlagCount`, `daysSinceLast`).
  - `computeBowelDietContext(bowelEntries, foodEntries)` → groups bowel entries by Bristol category (`constipated` 1–2, `ideal` 3–4, `loose` 5–7) and computes the mean preceding-24h **fiber (g)** and **calories (kcal)** across logged food days (only surfaced when `>= 5` bowel entries have preceding food logs).
  - `exportBowelEntriesCsv(entries)` → RFC 4180 CSV with columns `Date,Time,Bristol Type,Category,Volume,Urgency,Symptoms,Blood,Mucus,Note`.

#### Worked Example — Trend & 24h Fiber Context

- Over a 7-day window (`2026-12-23` to `2026-12-29`), the user logs 6 bowel movements:
  - Four `Type 4` (`ideal`), one `Type 2` (`constipated`), one `Type 6` (`loose`), zero blood/mucus.
  - Summary: `totalCount = 6`, `avgPerDay = 0.9` (`Math.round((6 / 7) * 10) / 10`), `avgBristol = 4.0`, `idealPct = 67%` (`4/6`), `constipatedPct = 17%`, `loosePct = 17%`, `redFlagCount = 0`.
  - Preceding-24h fiber average for `ideal` entries: `29.5 g` vs. `constipated` entry: `14.0 g` — surfaced as a compact informational readout (never a medical diagnosis).

#### 3. 2-Tap Quick Logging & Timeline Integration (`apps/mobile`)

- **Timeline (`TimelineScreen`, visible only when `showBowelTracking` is on):**
  - Provide a discreet quick-log button in the timeline header/action bar to open `BowelLogSheet` defaulted to the viewed date and current hour/minute.
  - Render logged bowel entries as compact, discreet inline pills inside their logged hour slot alongside meals (e.g., `● Bristol 4 · Ideal · 08:15`, plus a subtle red-flag indicator if `blood` or `mucus` is set). Tapping a pill opens `BowelLogSheet` in edit/delete mode.
- **Quick Log Sheet (`BowelLogSheet`):**
  ```text
  Log bowel movement                        08:15  [−][+]
  ───────────────────────────────────────────────────────
  Bristol Stool Scale
  ┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐ ┌───┐
  │ 1 │ │ 2 │ │ 3 │ │ 4 │ │ 5 │ │ 6 │ │ 7 │
  └───┘ └───┘ └───┘ └───┘ └───┘ └───┘ └───┘
  Type 4 · Smooth & soft (Ideal)

  ▸ More details (volume, urgency, symptoms, flags, note)

  [                     Save                     ]
  ```
  - **2-tap happy path:** Tap Bristol `1–7` → tap **Save**.
  - **Progressive disclosure:** `More details` expands optional chips for **Volume** (`Small` / `Medium` / `Large`), **Urgency** (`Normal` / `Urgent` / `Straining`), **Symptoms** (`Bloating`, `Cramps`, `Gas`, `Nausea`), **Flags** (`Blood`, `Mucus`), and a single-line **Note**.
  - **Edit & Delete:** Tapping any logged entry (from the Timeline pill, Dashboard day inspector, or Bowel Calendar sheet) opens `BowelLogSheet` in edit mode with a prominent **Delete** action that removes the entry immediately and enqueues a `"delete"` tombstone on `"bowel_entry"` sync so accidental logs never reappear across devices.

#### 4. Dashboard Quick Check-In & Alcohol-Style Trend Graph (`apps/mobile`)

- Render **`BowelTrendCard`** on `DashboardScreen` (modeled directly on `AlcoholTrendCard`) only when `showBowelTracking` is enabled:
  ```text
  Bowel                             [+ Log]  [7d][30d][90d]
  Quick check-in (now)
  [ 1 ] [ 2 ] [ 3 ] [ 4 ] [ 5 ] [ 6 ] [ 7 ]
  Constipated    Ideal (3–4)        Loose

  ┌───────────────────────────────────────────────────────┐
  │ 3 │                                                   │
  │ 2 │       █           █                               │
  │ 1 │   █   █   █   █   █       █                       │
  │ 0 └───┴───┴───┴───┴───┴───┴───┴───                    │
  │       M   T   W   T   F   S   S                       │
  └───────────────────────────────────────────────────────┘
  Tue 24 Dec · 2 entries · 08:15 (Type 4), 19:40 (Type 4)

  ┌───────────────────────┐ ┌─────────────────────────────┐
  │ Total / Avg           │ │ Ideal (3–4)                 │
  │ 6 · 0.9 / day         │ │ 67% · Avg Bristol 4.0       │
  └───────────────────────┘ └─────────────────────────────┘
  24h avg fiber · Ideal days: 29 g · Constipated: 14 g
  [ Export CSV ]
  ```
- **Dashboard Quick Check-In & Accidental-Log Deletion:**
  - Inline **1-tap Bristol `1–7` check-in bar** inside `BowelTrendCard` logs an entry immediately for today at the current hour/minute (tinted by bucket: amber `1–2`, green/success `3–4`, terracotta/danger `5–7`), with immediate chart update and an inline **`Undo`** banner (`Logged Type X · Undo`) that deletes the accidental log in 1 tap.
  - A **`+ Log`** button in the card header opens `BowelLogSheet` when the user wants to backdate time or add optional details (volume, urgency, symptoms, blood/mucus, note).
  - Every entry pill in the Dashboard day inspector can be tapped to edit or delete in `BowelLogSheet` (and includes a quick delete `×` action on each inspected entry so accidental logs can be removed even after the `Undo` banner disappears).
- **Alcohol-Style Graph & Day Inspector (mirroring `AlcoholTrendCard`):**
  - `7d` / `30d` / `90d` segmented window selector.
  - Daily SVG bar chart (`132 px` height, top-rounded bars via `topRoundedRectPath`, y-axis count ticks) where bar height = daily entry count and bar color = that day's average Bristol bucket (`1–2` amber/warning, `3–4` green/success, `5–7` terracotta/danger), plus a subtle red-flag dot if `blood` or `mucus` was logged that day.
  - Interactive `7d` bottom date strip and bar tap-to-inspect across `7d / 30d / 90d`, listing the selected day's logged entries (time + Bristol type + flags) with tap-to-edit in `BowelLogSheet`.
  - Summary stat boxes (`Total` / `Avg per day`, `% Ideal (3–4)` + `Avg Bristol`, and red-flag count when `> 0`) matching `AlcoholTrendCard`'s `statsGrid` layout.
  - Compact **24h Fiber Context** strip when `>= 5` bowel entries overlap with logged food days (e.g., `24h avg fiber · Ideal days: 29 g · Constipated: 14 g`), plus an **Export CSV** action (shared with `PreferencesSettingsCard` via `CsvActionButtons`).
  - Tapping the summary **Ideal (3–4)** tile (or a `Calendar` button in the card) opens **`BowelHeatmapSheet`** (mirroring `AlcoholHeatmapSheet` from `spec/0127`).

#### 5. Bowel Calendar Heatmap Sheet (`BowelHeatmapSheet`, mirroring `AlcoholHeatmapSheet`)

- GitHub-style calendar heatmap bottom sheet opened from `BowelTrendCard`:
  ```text
  Bowel Calendar                                            ×
  Last 52 weeks · tap any day
  ───────────────────────────────────────────────────────────
  [   3M   ]  [   6M   ]  [   1Y   ]  [   ALL   ]

  ┌──────────────┐ ┌──────────────┐ ┌───────────────────────┐
  │ Ideal streak │ │ Longest      │ │ Logged (1Y)           │
  │ 9 days       │ │ 24 days      │ │ 298 days · 342 logs   │
  └──────────────┘ └──────────────┘ └───────────────────────┘
  ┌───────────────────────────┐ ┌───────────────────────────┐
  │ Ideal (3–4)               │ │ Avg / week                │
  │ 74% · Avg Bristol 3.8     │ │ 6.6 / wk · 0 red flags    │
  └───────────────────────────┘ └───────────────────────────┘

       May    Jun    Jul    Aug    Sep    Oct    Nov    Dec
  M  □ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■
  W  ■ ■ □ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■
  F  ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■
  S  ■ ■ ■ ■ ■ □ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■ ■
  □ No log    ■ Constipated (1–2)   ■ Ideal (3–4)   ■ Loose (5–7)

  ┌─────────────────────────────────────────────────────────┐
  │ Thu, 10 Dec 2026                         [ Open Day > ] │
  │ 2 entries · 08:15 (Type 4), 19:40 (Type 4)              │
  └─────────────────────────────────────────────────────────┘
  ```
- **Range selector:** `3M` / `6M` / `1Y` / `ALL` (default `1Y`, horizontally scrollable week columns aligned Monday–Sunday with month labels above).
- **Color-coded cells:** `No log` (muted outline), `Ideal (3–4)` (green/success), `Constipated (1–2)` (amber/warning), `Loose (5–7)` (terracotta/danger), with stronger fill opacity when multiple entries are logged on that day.
- **Tap any day:** Updates the bottom inspector card with the date, entry count, times, Bristol types, and optional red flags — tapping an entry opens `BowelLogSheet` to edit or delete it — plus an **`Open Day >`** button that navigates directly to that date on `TimelineScreen`.

#### 6. Scale Weight Correlation — 2+ Day Gap Context (`@diana/contracts`, `apps/mobile`)

- Because Diana already computes both daily **Scale Weight** and smoothed **EMA Trend Weight**, we can isolate transient bowel-retention weight without being confounded by fat loss or gain by measuring the **scale-vs-trend residual** (`scaleKg - trendKg`):
  - **Pure helper (`computeBowelWeightCorrelation(bowelEntries, weightSeries)` in `@diana/contracts`):**
    - For each weigh-in day `d`, compute `gapDays` = days since the most recent bowel entry on or before `d` (`0` if logged on day `d`, `1` if logged yesterday, `2+` if no bowel log for 2+ days).
    - **Active-logging guard:** Ignore gaps `> 7` days (treated as unlogged/paused tracking rather than constipation) and only activate the live alert when the user has logged `>= 3` bowel entries in the preceding 14 days.
    - Bucket weigh-in days into **Regular (`gapDays` 0–1)** vs. **Gap (`gapDays` 2–7)** and compute mean `scaleKg - trendKg` for each bucket (`regularResidualKg`, `gapResidualKg`, and `deltaKg = gapResidualKg - regularResidualKg`), plus average **next-day relief drop** (`weight[d+1] - weight[d]`) when a `2+` day gap ends.
  - **Worked Example:**
    - Over 60 days while cutting, a user's `scale - trend` averages `-0.05 kg` on regular days (`gap 0–1d`, 38 weigh-ins) and `+0.50 kg` on `2–3d` gap days (6 weigh-ins).
    - `deltaKg = +0.55 kg`; on the day after breaking a `2+` day gap, scale drops an average of `-0.45 kg`.
- **Where it appears (strictly when `showBowelTracking` is enabled; never alters TDEE or Trend Weight math):**
  1. **`WeightTrendCard` (live reassurance pill):** When `gapDays >= 2` (and `<= 7`, active logger) **and** latest `scaleKg - trendKg >= +0.2 kg`, show a calm, single-line context pill:
     - `No bowel log for 3d · scale +0.6 kg vs trend`
  2. **`BowelTrendCard` (personal scale impact strip):** Once `>= 3` gap weigh-ins and `>= 5` regular weigh-ins exist, display alongside the 24h Fiber Context:
     - `Scale impact · 2+d gap: +0.55 kg vs trend (avg −0.45 kg after relief)`
  3. **`ScaleWeightTrendSheet` (day inspector):** Show `Nd since last bowel log` when inspecting a weigh-in day that fell on a `2+` day gap.

### What it costs

- **Low complexity, zero infrastructure cost.** Reuses the existing AsyncStorage local-first store, `sync_records` JSON table (no Turso/SQLite migration; only adds `"bowel_entry"` to `SyncEntityTypeSchema`), and existing CSV export flow. No new native dependencies, no external APIs, no AI calls, and zero UI footprint for users who leave the setting disabled.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be completed in Stage 4 (`built`)._
