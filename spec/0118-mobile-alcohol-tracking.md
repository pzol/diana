---
id: 0118-mobile-alcohol-tracking
title: First-class alcohol tracking across AI photo capture, food log, dashboard, databases, CSV, and MCP
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, alcohol, food-log, dashboard, settings, ai, food-database, csv, sync, mcp]
---

# First-class alcohol tracking across AI photo capture, food log, dashboard, databases, CSV, and MCP

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Alcoholic drinks break macro math and trigger false-positive warnings.** Because ethanol contributes 7 kcal/g outside protein, fat, and carbs, logging a 420 g pint of 4.3% ABV pale ale (176 kcal, P 2 g, F 0 g, C 15 g) flags a misleading "Check macros — Calories (42 kcal) differ from macro math (~16 kcal)" warning in AI Food Photo and leaves ~100 kcal unexplained.
- **Alcohol intake is invisible across daily logs, food details, and long-term trends.** Users cannot inspect, edit, or aggregate how much alcohol they consumed in a meal, day, or week, nor see how much of their daily energy came from ethanol.
- **Food databases, AI recognition, CSV exports, and MCP drop alcohol data.** Open Food Facts `alcohol_100g`, curated Polish drink staples, Gemini photo recognition, MacroFactor CSV round-trips, and MCP day summaries all discard ethanol amounts.

### What

Track **grams of pure alcohol (ethanol, `g`)** as an optional first-class nutrient (`alcohol`, 7 kcal/g) across `@diana/contracts`, `apps/api`, and `apps/mobile`, with **standard drinks** (`10 g` pure alcohol = 1 EU/WHO standard drink) surfaced alongside grams on totals and Dashboard analytics. Alcohol counts toward daily calories (`kcal`) only and does not alter `P / F / C` compliance targets.

#### 1. Data Model, Nutrition Math & Atwater Check (`@diana/contracts`)

- Add optional `alcohol?: number` (grams, `>= 0`) to `MacrosSchema`, `FoodEntrySchema`, `SavedMealItemSchema`, and `EXTENDED_NUTRIENT_KEYS` / `scaleExtendedNutrients` / `sumMacros` (rounded to 0.1 g via `roundMacro`).
- Update Atwater consistency math (`computeAtwaterWarning` and `kcalFromMacros` optional 4th parameter) to include ethanol at **7 kcal/g**:
  - `expectedKcal = 4 * protein + 9 * fat + 4 * carbs + 7 * (alcohol ?? 0)`
- Add pure conversion helpers:
  - `ALCOHOL_KCAL_PER_GRAM = 7`
  - `STANDARD_DRINK_GRAMS = 10` (WHO / Poland / EU standard drink)
  - `alcoholGramsToStandardDrinks(grams)` → rounded to 1 decimal (`Math.round((grams / 10) * 10) / 10`)
  - `abvToAlcoholGramsPer100ml(abvPercent)` → `roundMacro(abvPercent * 0.789)` (for converting Open Food Facts `% vol` when needed)

#### Worked Examples

- **Greene King Hazy Day Pale Ale (4.3% ABV, 420 g partial pint):**
  - Per 100 g: `kcal: 42`, `protein: 0.4`, `fat: 0`, `carbs: 3.5`, `alcohol: 3.4` (`4.3 × 0.789 ≈ 3.4 g/100 ml`).
  - Atwater check: `4×0.4 + 9×0 + 4×3.5 + 7×3.4 = 39.4 kcal` vs `42 kcal` (`6.2%` deviation, within 25% tolerance — **no false "Check macros" warning**).
  - Scaled to 420 g (`factor = 4.2`): `kcal: 176`, `protein: 1.7 g`, `fat: 0 g`, `carbs: 14.7 g`, `alcohol: 14.3 g` (`100 kcal` from ethanol, `1.4` standard drinks).
- **Dry red wine (13% ABV, 150 ml glass):**
  - Per 100 g: `kcal: 85`, `protein: 0.1`, `fat: 0`, `carbs: 2.6`, `alcohol: 10.3`.
  - Scaled to 150 g: `128 kcal`, `alcohol: 15.5 g` (`1.6` standard drinks).

#### 2. AI Food Photo, Entry Editing & Individual Food Views (`apps/api`, `apps/mobile`)

- **AI Food Photo (`apps/api/src/lib/aiGateway.ts`, `AiFoodPhotoSheet`):**
  - Request `alcohol` (g per 100 g, `0` for non-alcoholic foods) in `FOOD_RECOGNITION_RESPONSE_SCHEMA` and `buildNutritionPrompt`, instructing Gemini to estimate ethanol grams from ABV when recognizing alcoholic beverages.
  - Normalize `per100g.alcohol` (clamped `0..100` g/100 g) in `normalizeAiRecognizedItems` and run `computeAtwaterWarning` with the `7 * alcohol` term so alcoholic drinks no longer trigger spurious `"Check macros"` warnings.
  - Show an `Alcohol (g)` input on `AiFoodPhotoSheet` item cards (displayed whenever `alcohol > 0` or toggled/available alongside Fiber, plus an `Alcohol Xg` badge in the top meal summary pill row when total alcohol > 0) and propagate `alcohol` into staged meal items and logged entries.
- **Individual Food Views & Entry Editor (`EntryEditSheet`, `AddFoodSheet`, `BarcodeScannerSheet`, Custom Food Editor):**
  - Include `Alcohol` in `formatExtendedNutrientsSummary` (rendered when `alcohol > 0`, e.g. `Alcohol 14.3g (1.4 drinks)` or `Alcohol 14g` in compact lines) so `AddFoodSheet`, `BarcodeScannerSheet`, and `EntryEditSheet` display live-scaled alcohol automatically.
  - Add an editable `Alcohol (g)` field to `EntryEditSheet` (pre-populated from `entry.alcohol`, clearable) and to the custom food form (per 100 g), persisting through `foodLogEngine` and sync.

#### 3. Food Log Summary & Timeline (`apps/mobile`)

- **`MacroSummaryCard`:**
  - Keep the 4-column macro grid (`Protein`, `Fat`, `Carbs`, `Fiber`) clean on alcohol-free days.
  - When daily logged + planned `alcohol > 0`, display a dedicated **Alcohol** strip/pill in a distinct `alcohol` theme color token (e.g. violet/plum) below the macro bars showing grams, standard drinks, and ethanol kcal:
    ```text
    CONSUMED   [B]                          REMAINING
    1 840 / 2 200 kcal                        360 kcal
    [████████████████░░░░░░░░]
    Protein       Fat          Carbs        Fiber
    132/160g      54/70g       172/230g     24/31g
    [███████░]    [██████░░]   [██████░░]   [██████░░]
    Alcohol: 14.3g · 1.4 drinks · 100 kcal
    ```
  - In compact mode, append `Alc 14g` only when `alcohol > 0`.
- **`TimelineScreen`:**
  - Surface compact alcohol readout (e.g. `Alc 14g`) on meal/entry summary lines when `alcohol > 0`.

#### 4. Dashboard Alcohol Graph, Stacked Energy Split & Weekly Review (`@diana/contracts`, `apps/mobile`)

- **Analytics (`@diana/contracts`):**
  - Extend `DailyTrendPoint` with `alcohol: number` and `DailyTrendSummary` with `avgAlcohol`, `totalAlcohol`, and `alcoholDays` (days with `alcohol > 0`).
  - Keep `computeMacroCompliance` PFC overall gram compliance semantics (`spec/0103`, `spec/0104`) untouched; alcohol is reported alongside, never penalizing P/F/C targets.
- **Dedicated Alcohol Graph Below Macros (`DashboardScreen`, `AlcoholTrendCard`):**
  - Render a dedicated **Alcohol** trend graph card directly **below** `WeeklyMacrosChart` (Macro Compliance) on `DashboardScreen`, sharing the selected window (`7d` / `30d` / `90d`).
  - Displays a daily bar chart of pure alcohol (g) with day tap-to-inspect (`g`, standard drinks, ethanol kcal), plus summary pills for window total (`Xg · Y drinks`), daily average, and alcohol-free days:
    ```text
    Alcohol                                     7d · 30d · 90d
    Total: 34.0 g (3.4 drinks) · 5 alcohol-free days · Avg 4.9 g/d
      │
      │             █
      │   █         █
      │   █         █
      └───┴───┴───┴───┴───┴───┴───
          M   T   W   T   F   S   S
    ```
- **`WeeklyMacrosChart` (Macro Compliance):**
  - In **Stacked** energy split mode, add a 4th **Alcohol** segment (`7 kcal/g`) so stacked bars accurately account for ethanol calories alongside `Protein (4)`, `Fat (9)`, and `Carbs (4)` on drinking days, and show `Alcohol` in the day inspector when `> 0`.
- **`WeeklyReviewSheet`:**
  - When the reviewed week has `totalAlcohol > 0`, show a concise summary stat for weekly alcohol (`Xg · Y drinks · Z kcal`).

#### 5. New Preferences Subscreen — Disable Alcohol Display (`apps/mobile`)

- Add a new **`/settings/preferences` — Preferences** stack subscreen linked under the `PREFERENCES` section of `More & Settings` (`MoreHubScreen.tsx`), with a live status summary (e.g. `Alcohol display on` / `Alcohol display off`).
- Provide a **`Show alcohol`** toggle (enabled by default, persisted in local preferences):
  - When **disabled**, hides all alcohol UI across the app: the Alcohol graph card below Macros on `DashboardScreen`, the Alcohol segment/inspector metric in `WeeklyMacrosChart`, the Alcohol strip/compact pill in `MacroSummaryCard` and `TimelineScreen`, the Alcohol line in `WeeklyReviewSheet`, and Alcohol inputs/summaries in `AiFoodPhotoSheet`, `EntryEditSheet`, `AddFoodSheet`, `BarcodeScannerSheet`, and custom food forms.
  - Preserves stored alcohol values in entries/sync/CSV and keeps `7 kcal/g` Atwater validation active so alcoholic beverages never regress to false `"Check macros"` warnings.

#### 6. Food Databases, CSV, Sync & MCP (`@diana/contracts`, `apps/api`, `apps/mobile`)

- **Polish Food Staples (`packages/contracts/src/polishFoods.ts`):**
  - Add curated common alcoholic beverage staples with accurate `per100g.alcohol`, `kcal`, `carbs`, and realistic serving options (e.g. Piwo jasne 5%, Piwo IPA/Pale Ale 5.5%, Piwo bezalkoholowe 0%, Wino wytrawne czerwone/białe 12.5%, Prosecco/szampan 11%, Cydr 4.5%, Wódka 40%, Whisky/gin/rum 40%).
- **Open Food Facts & Bundled SQLite (`offSearch.ts`, `sqliteFoods.ts`, `import-off-sqlite.py`, `export-web-sqlite.mjs`):**
  - Parse `alcohol_100g` from Open Food Facts (`nutriments["alcohol_100g"]`, converting `% vol` to grams/100 g via `× 0.789` since OFF stores alcohol as `% vol` / ABV).
  - Add `alcohol_100g` column to `foods-pl.db` import/export scripts and `sqliteFoods.ts` queries (with graceful `NULL AS alcohol_100g` fallback for older DB schemas) and bump the bundled mobile DB version.
- **MacroFactor CSV (`macroFactorCsv.ts`, `foodLogEngine.ts`):**
  - Add `"Alcohol (g)"` column to `MACROFACTOR_CSV_HEADERS` on export and parse it optionally on import (100% backward-compatible with older CSVs).
- **Sync & MCP (`syncDb.ts`, `mcpServer.ts`):**
  - Sync already stores JSON payloads (`payload_json`), so `FoodEntry.alcohol` and `FoodItem.per100g.alcohol` sync across devices with zero SQLite/Turso schema migration.
  - Surface `alcohol` (grams + `standardDrinks`) in MCP `get_day_summary` and `get_food_log` responses when present.

### What it costs

- **Negligible runtime and payload cost:** One optional number (`alcohol`) on `Macros`, `FoodEntry`, `SavedMealItem`, and AI food photo items (a few Gemini output tokens), plus one optional CSV column.
- **No sync DB migration:** `sync_records.payload_json` carries optional `alcohol` seamlessly for new and existing devices.
- **One-time bundled food DB rebuild:** Adding `alcohol_100g` to `foods-pl.db` requires re-running the OFF SQLite import/export script and bumping the mobile bundled DB filename so existing installs pick up the new column.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
