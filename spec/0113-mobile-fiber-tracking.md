---
id: 0113-mobile-fiber-tracking
title: First-class daily fiber tracking across food log, goals, dashboard, AI photo capture, and CSV
status: release
build: 54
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
- Preserve and bound `fiber` (clamped `0..100` g/100g) in `normalizeAiRecognizedItems` (`@diana/contracts`).
- Display, allow editing, and propagate `fiber` through `AiFoodPhotoSheet` / `aiFoodHelpers` into staged meal items and logged entries.

#### 5. MacroFactor CSV Export & Import (`@diana/contracts`, `apps/mobile`)

- Add `"Fiber (g)"` to `MACROFACTOR_CSV_HEADERS` on export (emitting rounded fiber grams when present, empty cell when unknown).
- Parse optional `"Fiber (g)"` column on CSV import, propagating `fiber` into imported `FoodEntry` records while remaining 100% compatible with older CSV files that omit the column.

### What it costs

- **Negligible runtime and payload cost:** Adds one optional integer (`fiber`) to `DailyTargets`, one optional number per AI-recognized item in the existing Gemini JSON response (a few output tokens), and one optional column to CSV export.
- **Zero schema migrations or new dependencies:** `FoodEntry.fiber`, `Macros.fiber`, SQLite `entries.fiber`, and sync serialization already exist from `spec/0107`.

## Requirements

- **Daily fiber target & Goal Plan:**
  - `DailyTargetsSchema` accepts an optional integer `fiber` (`0..200`); existing stored/synced `DailyTargets` without `fiber` remain valid.
  - `computeDefaultFiberTarget(kcal)` returns `clamp(Math.round((kcal / 1000) * 14), 15, 60)` and `resolveFiberTarget(targets)` returns `targets.fiber ?? computeDefaultFiberTarget(targets.kcal)`.
  - `GoalPlanScreen` exposes an editable `Fiber (g)` target input across Preset, By %, and Custom modes, defaulting from `resolveFiberTarget(...)` when not manually overridden, and preserving explicit `fiber` across Day-of-Week Calorie Shifting (`getTargetsForDate`) and Weekly Check-In target updates.
- **Food Log summary, timeline & entry editing:**
  - `MacroSummaryCard` renders a 4th `Fiber` column (using dedicated `fiber` / `fiberSoft` theme tokens) in expanded mode showing logged + planned fiber vs. `resolveFiberTarget(targets)`, and a compact `Fi` readout in compact mode.
  - `TimelineScreen` surfaces fiber on meal/entry summaries when `fiber > 0` without crowding compact layouts.
  - `EntryEditSheet` provides an optional editable `Fiber (g)` input that reads from `entry.fiber`, allows setting or clearing fiber, and persists through `updateEntry` and sync.
- **Dashboard & Macro Gap Finder:**
  - `computeDailySeriesWithEma` and `computeMacroCompliance` include daily `fiber`, `avgFiber`, and `fiber` compliance (target-floor band: `hit` at `>= 85%` of target, `under` below `85%`, never penalized as `over` for eating extra fiber).
  - `WeeklyMacrosChart` adds a `Fiber` row in `Rows` mode (7d/30d/90d) and shows Fiber in the day inspector, while keeping `Stacked` energy split on P/F/C and preserving existing PFC overall gram compliance semantics.
  - `MacroGapSheet` shows remaining Fiber budget and adds a `Fiber` filter chip ranking high-fiber foods that fit remaining calories.
- **AI Food Photo Recognition:**
  - `apps/api/src/lib/aiGateway.ts` requests `fiber` (g/100g) in `FOOD_RECOGNITION_RESPONSE_SCHEMA` and `buildNutritionPrompt`.
  - `normalizeAiRecognizedItems` preserves optional non-negative `fiber` (clamped `0..100` g/100g, rounded with `roundMacro`).
  - `AiFoodPhotoSheet` and `aiFoodHelpers` display, allow editing, and propagate `fiber` into staged meal items and logged entries.
- **MacroFactor CSV export & import:**
  - `exportEntriesToMacroFactorCsv` emits `"Fiber (g)"` in `MACROFACTOR_CSV_HEADERS` (rounded grams when present, empty cell when undefined).
  - `parseMacroFactorCsv` parses optional `"Fiber (g)"` when present and remains backward-compatible with older CSVs omitting the column; mobile import persists parsed `fiber` on imported `FoodEntry` records.

## Implementation plan

- [x] **Slice 1 — Contracts: fiber targets, analytics, AI normalization, and CSV**
  - **Files:** `packages/contracts/src/schemas.ts`, `packages/contracts/src/goalPlanner.ts`, `packages/contracts/src/dayBudgets.ts`, `packages/contracts/src/weeklyCheckIn.ts`, `packages/contracts/src/analytics.ts`, `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/macroFactorCsv.ts`, `packages/contracts/src/index.ts`, and corresponding `*.test.ts` files.
  - **Interfaces:** `DailyTargets.fiber`, `computeDefaultFiberTarget`, `resolveFiberTarget`, `DailyTrendPoint.fiber`, `DailyTrendSummary.avgFiber`, `MacroComplianceSummary.fiber`, `normalizeAiRecognizedItems` (`per100g.fiber`), `MACROFACTOR_CSV_HEADERS` / `ParsedMacroFactorRow.fiber`.
- [x] **Slice 2 — API: Gemini food photo fiber estimation**
  - **Files:** `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts`, `apps/api/src/app/api/ai/recognize-food/route.test.ts`.
  - **Interfaces:** `FOOD_RECOGNITION_RESPONSE_SCHEMA` (`per100g.fiber`), `buildNutritionPrompt`.
- [x] **Slice 3 — Mobile core: theme tokens, Goal Plan, Food Log summary, Timeline, Entry Edit & CSV import**
  - **Files:** `apps/mobile/src/ui/tokens.ts`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/features/goals/GoalPlanScreen.tsx`, `apps/mobile/src/features/timeline/MacroSummaryCard.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`.
  - **Interfaces:** `Palette.fiber` / `Palette.fiberSoft`, `EntryUpdatePatch.fiber`, `MacroSummaryCard` 4-column fiber bar, `EntryEditSheet` fiber input, `GoalPlanScreen` fiber target field.
- [x] **Slice 4 — Mobile Dashboard & Macro Gap Finder**
  - **Files:** `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts`, `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts`, `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`, `apps/mobile/src/store/macroGapFinder.ts`, `apps/mobile/src/store/macroGapFinder.test.ts`, `apps/mobile/src/features/timeline/MacroGapSheet.tsx`.
  - **Interfaces:** `MacroKind` / `Fiber` row in `WeeklyMacrosChart`, `MacroGapFilter` (`"fiber"`), `MacroGapRemaining.fiber`, `findMacroGapSuggestions`.
- [x] **Slice 5 — Mobile AI Food Photo Sheet fiber support**
  - **Files:** `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`.
  - **Interfaces:** `EditableAiFoodItem.per100g.fiber`, `updateEditableItemMacro` (`"fiber"`), `aiItemsToStagedMealItems` (`fiber`).

## Shipped

- Added optional `DailyTargets.fiber` (`0..200`) with `computeDefaultFiberTarget` and `resolveFiberTarget` (`14 g / 1,000 kcal`, clamped `15–60 g`) in `@diana/contracts`, preserved across `goalPlanner`, `dayBudgets`, and `weeklyCheckIn`.
- Added daily/average `fiber` and floor-only (`>= 85%`) compliance to `computeDailySeriesWithEma` and `computeMacroCompliance`, while keeping `Stacked` energy split and `0103`/`0104` PFC gram compliance unchanged.
- Added `fiber` estimation to the Gemini AI Food Photo Recognition schema/prompt (`apps/api/src/lib/aiGateway.ts`), normalized `per100g.fiber` (`0..100 g/100g`) in `@diana/contracts`, and surfaced/edited/staged fiber in `AiFoodPhotoSheet`.
- Added `"Fiber (g)"` to MacroFactor CSV export and backward-compatible import in `@diana/contracts` and `foodLogEngine.ts`.
- Added `fiber` / `fiberSoft` theme tokens and `Badge tone="fiber"`, a 4th `Fiber` column in `MacroSummaryCard` (expanded + compact `Fi`), editable `Fiber Target` in `GoalPlanScreen`, editable `Fiber (g)` with validation in `EntryEditSheet`, meal/entry fiber indicators in `TimelineScreen`, a `Fiber` row and inspector metric in `WeeklyMacrosChart`, and a remaining fiber chip + `"High Fiber"` filter in `MacroGapSheet` / `macroGapFinder`.
- Extended `import-off-sqlite.py` and `export-web-sqlite.mjs` to import and bundle `fiber_100g`, `sugars_100g`, `saturated_fat_100g`, and `salt_100g`, added `backfill-off-fiber.py` to populate missing fiber across all 39,563 Polish Open Food Facts products (100% fiber coverage), rebuilt `foods-pl.db`, and bumped `DB_NAME` to `diana-foods-pl-b54.db` in `localSqliteFoods.ts`.
