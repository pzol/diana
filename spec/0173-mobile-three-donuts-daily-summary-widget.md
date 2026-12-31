---
id: 0173-mobile-three-donuts-daily-summary-widget
title: Three-Donut Daily Summary Home Screen Widget (Calories, Steps & Activity, Macros)
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, widgets, ios, android, calories, activity, macros, ux]
---

# Three-Donut Daily Summary Home Screen Widget (Calories, Steps & Activity, Macros)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0106-mobile-health-steps-activity-calibration.md](./0106-mobile-health-steps-activity-calibration.md), [0111-mobile-logging-streak-counter.md](./0111-mobile-logging-streak-counter.md)

## Brief

### Why

- **Today's steps and active burn are invisible from the home screen.** The existing **Diana Calories** widget shows calories and macro bars, while **Diana Weight Trend** and **Diana Logging Streak** cover weight and consistency — leaving no home-screen glance for daily movement alongside intake.
- **Users who want a complete daily dashboard on the home screen must open the app.** Seeing total calories, daily steps/active burn, and macro balance side by side in one medium widget removes the need to switch between the food log and the Dashboard Activity card.

### What

Add a new medium-size Home Screen widget on both **iOS** (WidgetKit, `.systemMedium`) and **Android** (AppWidget, 4×2) alongside the existing widgets (`Diana Calories`, `Diana Weight Trend`, and `Diana Logging Streak` remain unchanged). Styled after the first widget (`Diana Calories`) — same dark card (`#10161F`), monospaced tabular digits, and right-hand column of three quick-action tiles (AI Snap, highlighted emerald Barcode Scan, Search) — its main summary area is divided into **three equal donut columns**: **Total Calories**, **Steps & Activity**, and **Macros**.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│     ╭───╮           ╭───╮           ╭───╮                       ┌─────┐ │
│    ╱  ◉  ╲         ╱  ◉  ╲         ╱ P/F ╲                      │  ✦  │ │
│   │ 1 188 │       │  6.4k │       │  /C   │                     ├─────┤ │
│   │/ 2000 │       │320 cal│       │  64%  │                     │ ▐█▌ │ │
│    ╲     ╱         ╲     ╱         ╲     ╱                      ├─────┤ │
│     ╰───╯           ╰───╯           ╰───╯                       │  🔍 │ │
│    Calories        Activity        Macros                       └─────┘ │
│                 6 420 · 320 kcal  P120 F20 C137                         │
└─────────────────────────────────────────────────────────────────────────┘
```

1. **Three-part donut layout (left/main area):**
   - **Donut 1 — Total Calories** (taps open `diana://food-log`):
     - Emerald (`#10B981`) progress ring (`kcal / kcalTarget`, clamped to `[0, 1]`) on `#1E293B` track.
     - Center text: consumed `kcal` (bold) over `/ <kcalTarget>` (muted).
     - Caption below: `Calories` (or `<remaining> left` / `<over> over`).
   - **Donut 2 — Steps & Activity** (taps open `diana://` Dashboard):
     - Dual-metric ring using today's Apple Health / Health Connect data from `activityStore`:
       - Outer progress arc in sky/teal (`#38BDF8` or `#10B981`) showing `todaySteps / stepGoal` (default `8,000` steps, matching `ACTIVITY_STEPS_CUTOFFS.moderate`, clamped to `[0, 1]`).
       - Inner progress arc (or secondary highlight) in amber (`#F59E0B`) showing `todayActiveKcal / activeKcalGoal` (default `400 kcal`, clamped to `[0, 1]`) when active burn is available.
     - Center text: compact today's steps (e.g. `6.4k`, or exact `<1,000` count, or `—` when unsynced) over today's active burn (e.g. `320 cal`, or `steps` when active burn is unavailable).
     - Caption below: `Activity` (with `—` when no health data is synced for today).
   - **Donut 3 — Macros** (taps open `diana://food-log`):
     - Three-color segmented/concentric donut in the app's macro palette: **Protein** (`#F43F5E`), **Fat** (`#F59E0B`), and **Carbs** (`#38BDF8`) showing each macro's progress toward its daily target (3 concentric rings: outer Protein, middle Carbs, inner Fat — matching the progress semantics of the 1st widget's macro bars).
     - Center text: overall macro completion percentage (mean of clamped P/F/C target percentages) or `P·F·C` cue.
     - Compact color-coded caption below: `P120 F20 C137` (grams).
2. **Quick-action column (right edge, matching the 1st widget):**
   - Keeps the exact 3 vertical rounded-square action tiles from `Diana Calories`: AI Snap (`diana://add-food?aiSnap=1`), highlighted emerald Barcode Scan (`diana://add-food?scan=1`), and Search (`diana://add-food`).
3. **Widget snapshot & sync updates:**
   - Extend `WidgetSnapshot` (strictly additive, optional on native decoders so older snapshots keep working) with today's activity fields: `todaySteps: number | null`, `todayActiveKcal: number | null`, `stepsTarget: number` (default `8000`), and `activeKcalTarget: number` (default `400`).
   - Pass `activityStore` entries into `computeWidgetSnapshot` and refresh the widget snapshot whenever `activityStore` merges synced health data (in addition to food log changes).
   - **Midnight rollover:** when `payload.dateKey != today`, today's calories, macros, steps, and active burn all reset to `0` / empty rings while preserving targets.

### What it costs

No backend, API, or database changes. Adds one additive widget definition to the iOS WidgetKit bundle (`DianaWidget.swift`) and Android AppWidget manifest (`DianaSummaryWidgetProvider.kt` + XML layout/info), plus 4 small optional fields in the local JSON widget snapshot. Because native widget files change, a native iOS/Android rebuild is required to ship it.

## Requirements

<!-- Filled in Stage 2 (build). -->

## Implementation plan

<!-- Filled in Stage 2 (build). -->

## Shipped

<!-- Filled in Stage 4 (built). -->
