---
id: 0113-mobile-fiber-tracking
title: First-class daily fiber tracking across food log, goals, dashboard, AI photo capture, and CSV
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, fiber, food-log, goals, dashboard, ai, csv, sync]
---

# First-class daily fiber tracking across food log, goals, dashboard, AI photo capture, and CSV

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Fiber is stored in the data layer but invisible to users day to day.** Curated Polish staples, Open Food Facts, nutrition label OCR, custom foods, and server-side backfill already populate `fiber` on `Macros` and `FoodEntry`, yet the Food Log summary card, meal rows, and Goal Plan only show Calories, Protein, Fat, and Carbs.
- **Users cannot set a fiber goal, inspect or edit logged fiber, or track fiber trends over time.** `DailyTargets`, `EntryEditSheet`, `WeeklyMacrosChart`, and `MacroGapSheet` omit fiber completely, so hitting a daily fiber target requires mental math.
- **AI food photo recognition and CSV round-trips drop fiber.** Gemini's food-photo schema/prompt omits `fiber`, and MacroFactor CSV export/import strips the `Fiber (g)` column, creating gaps in daily totals and Nutri-Score / Satiety calculations.

### What

#### 1. Daily Fiber Target & Goal Plan (`@diana/contracts`, `apps/mobile`)

- Add optional `fiber` (integer grams, `0..200`) to `DailyTargetsSchema` so all existing persisted and synced targets remain backward-compatible.
- Add a pure default helper `resolveFiberTarget(targets)`:
  - Returns `targets.fiber` when explicitly set.
  - Otherwise computes the guideline default of **14 g per 1,000 kcal**, rounded to the nearest integer and clamped to `[15, 60]` g:
    - Example: `1,800 kcal` → `Math.round(1.8 * 14) = 25 g`
    - Example: `2,200 kcal` → `Math.round(2.2 * 14) = 31 g`
    - Example: `3,000 kcal` → `Math.round(3.0 * 14) = 42 g`
- In `GoalPlanScreen`:
  - Show an editable `Fiber (g)` target input across Preset, By %, and Custom modes, prefilled from `resolveFiberTarget(...)` when not manually overridden.
  - Preserve custom `fiber` targets across Day-of-Week Calorie Shifting (`dayBudgets`) and Weekly Check-In adaptive updates (or re-derive from updated kcal when using the auto default).

#### 2. Food Log Summary, Timeline & Entry Editing (`apps/mobile`)

- **`MacroSummaryCard`:**
  - Expanded view displays a 4th macro progress column (`Fiber`) alongside `Protein`, `Fat`, and `Carbs` using a dedicated `fiber` theme color token, showing logged + planned fiber vs. `resolveFiberTarget(targets)`:
    ```text
    CONSUMED   [B]                          REMAINING
    1 420 / 2 200 kcal                        780 kcal
    [█████████████░░░░░░░░░░░]
    Protein       Fat          Carbs        Fiber
    112/160g      46/70g       135/230g     21/31g
    [██████░░]    [█████░░░]   [█████░░░]   [██████░░]
    ```
  - Compact view appends compact fiber progress (e.g. `Fi21`) alongside `P / F / C`.
- **`TimelineScreen` & `EntryEditSheet`:**
  - Surface fiber on meal summary lines / entries when `fiber > 0` (e.g. `Fi 6.4g`) without crowding narrow rows.
  - Add an editable `Fiber (g)` field to `EntryEditSheet` (pre-populated from `entry.fiber`, optional/clearable) and propagate edits through `foodLogEngine.updateEntry` and sync.

#### 3. Dashboard Trends & Macro Gap Finder (`apps/mobile`, `@diana/contracts`)

- **`WeeklyMacrosChart` (Macro Compliance):**
  - Add a **Fiber** row to the `Rows` chart mode (7d / 30d / 90d windows) with its own target band, EMA line, and daily bars, plus Fiber values in the day inspector.
  - Keep `Stacked` energy split on `P / F / C` (fiber is a subset of carbs and does not add a separate 4/9/4 kcal segment) and preserve existing PFC overall gram compliance semantics (`spec/0103`, `spec/0104`) while reporting Fiber average / target compliance alongside.
- **`MacroGapSheet`:**
  - Display remaining Fiber budget alongside `kcal / P / F / C`.
  - Add a `Fiber` filter chip that ranks high-fiber foods from recents, custom foods, and Polish staples that fit the remaining calorie budget.

#### 4. AI Food Photo Recognition (`apps/api`, `@diana/contracts`, `apps/mobile`)

- Extend `FOOD_RECOGNITION_RESPONSE_SCHEMA` and `buildNutritionPrompt` in `apps/api/src/lib/aiGateway.ts` to estimate `fiber` (g per 100g) for each recognized item.
- Preserve and bound `fiber` (clamped `0..100` g/100g, `<= carbs` soft sanity) in `normalizeAiRecognizedItems` (`@diana/contracts`).
- Display, allow editing, and propagate `fiber` through `AiFoodPhotoSheet` / `aiFoodHelpers` into staged meal items and logged entries.

#### 5. MacroFactor CSV Export & Import (`@diana/contracts`, `apps/mobile`)

- Add `"Fiber (g)"` to `MACROFACTOR_CSV_HEADERS` on export (emitting rounded fiber grams when present, empty cell when unknown).
- Parse optional `"Fiber (g)"` column on CSV import, propagating `fiber` into imported `FoodEntry` records while remaining 100% compatible with older CSV files that omit the column.

### What it costs

- **Negligible runtime and payload cost:** Adds one optional integer (`fiber`) to `DailyTargets`, one optional number per AI-recognized item in the existing Gemini JSON response (a few output tokens), and one optional column to CSV export.
- **Zero schema migrations or new dependencies:** `FoodEntry.fiber`, `Macros.fiber`, SQLite `entries.fiber`, and sync serialization already exist from `spec/0107`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
