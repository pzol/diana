---
id: 0125-mobile-alcohol-streak-start-date
title: Alcohol-free streak start date (auto from first drink + optional custom override)
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, contracts, alcohol, dashboard, streak, settings, sync]
---

# Alcohol-free streak start date (auto from first drink + optional custom override)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)

## Brief

### Why

- **Historical food logs without alcohol tracking inflate the longest alcohol-free streak.** `computeAlcoholFreeStreak` scans all-time food logs and treats every logged day where `alcohol` is `undefined` as `0 g`, so a user with years of pre-feature or imported logs sees a bogus multi-year streak (e.g. `1284 days`) prior to their first tracked drink.
- **Users who stay alcohol-free after enabling tracking have no way to declare when they started.** Relying solely on the first recorded alcoholic drink leaves users who never log a drink—or who were genuinely alcohol-free before their first logged drink—without an accurate streak baseline.
- **The Dashboard streak tile gives no indication of the date range behind the number.** Users cannot tell whether the streak is measured from their first food log, their first drink, or a chosen sobriety date, nor can they adjust it from the card.

### What

#### 1. Hybrid start-date floor in `computeAlcoholFreeStreak` (`@diana/contracts`)

- Extend `computeAlcoholFreeStreak(entries, dayLogFlags, endDateKey, startDateKey?)` with an optional `startDateKey?: DateKey | null` override and return the resolved `effectiveStartDate: DateKey | null` plus `startDateSource: "custom" | "first-alcohol" | "none"` in `AlcoholFreeStreakSummary`.
- **Effective start date resolution:**
  1. If `startDateKey` is provided (valid `DateKey` and `<= endDateKey`), `effectiveStartDate = startDateKey` (`startDateSource = "custom"`).
  2. Otherwise, find the earliest eaten entry with `alcohol > 0` and `date <= endDateKey`. If found, `effectiveStartDate = earliestAlcoholDate` (`startDateSource = "first-alcohol"`).
  3. Otherwise, `effectiveStartDate = null` (`startDateSource = "none"`), `currentStreak = 0`, `longestStreak = 0`.
- Only dates within `effectiveStartDate <= date <= endDateKey` participate in `longestStreak` and `currentStreak`. Existing rules for `fasting` days, clean `partial` bridges, unlogged gaps, alcohol-breaking days, and the today grace rule remain unchanged within that range.
- **Worked examples** (`endDateKey = 2026-12-28`, today unlogged):
  - **Imported history, auto mode (`startDateKey = null`):** 1,303 consecutive logged days ending `2026-12-27`, first recorded alcohol on `2026-12-10` → `effectiveStartDate = 2026-12-10` (`"first-alcohol"`), `2026-12-10` breaks streak, `2026-12-11..2026-12-27` = 17 days → `longestStreak = 17`, `currentStreak = 17` (instead of `1284`).
  - **Custom start before first drink (`startDateKey = 2026-11-20`):** logged clean `2026-11-20..2026-12-09` (20 days), alcohol on `2026-12-10`, logged clean `2026-12-11..2026-12-27` (17 days) → `effectiveStartDate = 2026-11-20` (`"custom"`), `longestStreak = 20`, `currentStreak = 17`.
  - **Alcohol-free user with custom start (`startDateKey = 2026-12-01`, no alcohol entries):** logged clean `2026-12-01..2026-12-27` → `effectiveStartDate = 2026-12-01` (`"custom"`), `longestStreak = 27`, `currentStreak = 27`.
  - **No alcohol entries and `startDateKey = null`:** `effectiveStartDate = null` (`"none"`), `longestStreak = 0`, `currentStreak = 0`.

#### 2. Persisted & synced `alcoholTrackingStartDate` preference (`apps/mobile`)

- Add `alcoholTrackingStartDate: DateKey | null` (default `null`) to `FoodLogState`, persisted in SQLite `kv_meta` and AsyncStorage, and synced in `prefs` push/pull alongside `showAlcohol` and `standardDrinkGrams`.

#### 3. Dashboard tile and Preferences controls (`apps/mobile`)

- **`AlcoholTrendCard`:** Make the `Longest alcohol-free streak` stat tile tappable and display the active baseline in its subtitle:
  - With `effectiveStartDate` set: value shows e.g. `17 days`, subtitle shows `Longest streak · since 10 Dec`.
  - With `effectiveStartDate === null`: value shows `—`, subtitle shows `Longest streak · tap to set start`.
  - Tapping the tile opens the **Alcohol streak start date** sheet.
- **`PreferencesSettingsCard`:** Under the **Alcohol** section (dimmed when `showAlcohol` is off), add an **Alcohol streak start date** row showing either `Auto (since 10 Dec)` / `Auto (first drink)` or the custom date (e.g. `1 Dec 2026`), opening the same start-date sheet.
- **Start-date sheet:** Lets the user choose between:
  - `Auto (from first recorded drink)` (clears `alcoholTrackingStartDate` to `null`)
  - Quick presets (`Today`, `1st of this month`)
  - Any custom date (`<= today`) selected via date input / calendar, with a clear Reset-to-Auto option.

```text
┌────────────────────────────────────┐
│  17 days                           │
│  Longest streak · since 10 Dec  ✎  │
└────────────────────────────────────┘
```

### What it costs

No material cost. Adds one nullable `DateKey` field to existing local `prefs` persistence and record sync, plus a lightweight picker sheet on mobile; no new API routes or database tables.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in when Stage 4 (`built`) lands._
