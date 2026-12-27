---
id: 0118-mobile-alcohol-tracking
title: First-class alcohol tracking across AI photo capture, food log, dashboard, databases, CSV, and MCP
status: release
build: 57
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
  - Render a dedicated **Alcohol** trend graph card directly **below** `WeeklyMacrosChart` (Macro Compliance) on `DashboardScreen`, with its own `7d` / `30d` / `90d` window selector.
  - Displays a daily bar chart of pure alcohol (g) with day tap-to-inspect (`g`, standard drinks, ethanol kcal, or `"No entries"` on unlogged days), plus summary pills for window total (`Xg · Y drinks`), alcohol-free days out of logged days, and daily average:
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
- Provide a **`Show alcohol`** toggle (enabled by default, persisted and synced) and a **Standard drink size** selector (`10 g` EU/PL/WHO default, `14 g` US, `8 g` UK):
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

- **Contracts, Nutrition Math & Atwater Check:**
  - `MacrosSchema`, `FoodEntrySchema`, and `SavedMealItemSchema` accept optional `alcohol` (`>= 0`, grams of pure ethanol); existing persisted/synced records without `alcohol` remain valid.
  - `EXTENDED_NUTRIENT_KEYS`, `pickExtendedNutrients`, `scaleExtendedNutrients`, and `sumMacros` propagate `alcohol` rounded via `roundMacro` (0.1 g).
  - `ALCOHOL_KCAL_PER_GRAM = 7`, `DEFAULT_STANDARD_DRINK_GRAMS = 10`, `StandardDrinkGramsSchema` (`8 | 10 | 14`), `alcoholGramsToStandardDrinks(grams, drinkGrams = 10)`, and `abvToAlcoholGramsPer100ml(abvPercent)` are exported from `@diana/contracts`.
  - `computeAtwaterWarning` and `kcalFromMacros(protein, fat, carbs, alcohol?)` account for ethanol at `7 kcal/g`, eliminating false `"Check macros"` warnings on alcoholic drinks.
  - `DailyTrendPoint` includes `alcohol: number`, `DailyTrendSummary` includes `avgAlcohol`, `totalAlcohol`, and `alcoholDays`, and `WeeklyReviewSummary` includes `totalAlcohol` and `alcoholDays` without altering `0103`/`0104` PFC gram compliance.
  - `POLISH_FOOD_STAPLES` includes curated common alcoholic beverages with accurate `per100g.alcohol`, `kcal`, `carbs`, and realistic serving sizes.
  - `MACROFACTOR_CSV_HEADERS` exports optional `"Alcohol (g)"` and `parseMacroFactorCsv` imports it optionally while staying 100% backward-compatible with older CSVs.
  - `mapOffProductToFoodItem` parses `nutriments["alcohol_100g"]` (converting `% vol` to grams/100 g via `abvToAlcoholGramsPer100ml`).
- **API — AI Food Photo, SQLite Food DB & MCP:**
  - `apps/api/src/lib/aiGateway.ts` requests `alcohol` (g/100 g) in `FOOD_RECOGNITION_RESPONSE_SCHEMA` and `buildNutritionPrompt`; `normalizeAiRecognizedItems` clamps/rounds `per100g.alcohol` (`0..100`) and evaluates Atwater consistency with `7 * alcohol`.
  - `apps/api/src/lib/sqliteFoods.ts` reads optional `alcohol_100g` (with `NULL AS alcohol_100g` fallback on older SQLite files) and maps it to `per100g.alcohol`.
  - `apps/api/scripts/import-off-sqlite.py` and `apps/api/scripts/export-web-sqlite.mjs` support `alcohol_100g` (importing OFF `alcohol_100g` converted to g/100 g).
  - `apps/api/src/lib/mcpServer.ts` surfaces `alcohol` (and `standardDrinks`) on `get_day_summary` totals and preserves `alcohol` on `get_food_log` entries.
- **Mobile Core, Persistence & New Preferences Subscreen:**
  - `apps/mobile/src/ui/tokens.ts` and `Badge.tsx` add `alcohol` / `alcoholSoft` theme tokens and `tone="alcohol"`.
  - `foodLogEngine.ts`, `foodLogStore.ts`, and `foodLogSqliteCore.ts` persist `FoodEntry.alcohol` (`alcohol REAL` column migration), `showAlcohol` (default `true`), and `standardDrinkGrams` (`10 | 14 | 8`, default `10`) across native SQLite and web storage.
  - A new `/settings/preferences` subscreen linked under `PREFERENCES` in `MoreHubScreen.tsx` lets the user toggle **`Show alcohol`** and choose the standard drink size (`10 g` EU/PL/WHO, `14 g` US, `8 g` UK).
  - When `showAlcohol` is `false`, all alcohol UI surfaces hide across the app while stored data and `7 kcal/g` Atwater checks remain active.
- **Food Log, Individual Food Views, Entry Edit & AI Food Photo:**
  - `MacroSummaryCard` displays a dynamic violet alcohol strip (`Alcohol X g · Y drinks · Z kcal`) in expanded mode and `Alc Xg` in compact mode only when `showAlcohol && alcohol > 0`.
  - `TimelineScreen` surfaces compact `Alc Xg` on meal/entry summaries when `showAlcohol && alcohol > 0`.
  - `EntryEditSheet`, `AddFoodSheet`, `BarcodeScannerSheet`, and custom food creation/editing display live-scaled alcohol (when `showAlcohol` is enabled) and allow editing `Alcohol (g)` on entries and custom foods.
  - `AiFoodPhotoSheet` and `aiFoodHelpers` display, allow editing, and propagate `alcohol` into staged meal items and logged entries (respecting `showAlcohol` for display while always preserving normalized alcohol in data/Atwater math).
- **Dashboard Alcohol Graph, Stacked Energy Split & Weekly Review:**
  - `WeeklyMacrosChart` adds a 4th `Alcohol` (`7 kcal/g`) segment in `Stacked` mode and shows Alcohol in the day inspector when `showAlcohol && alcohol > 0`.
  - A dedicated `AlcoholTrendCard` graph renders directly below `WeeklyMacrosChart` on `DashboardScreen` when `showAlcohol` is enabled, supporting `7d` / `30d` / `90d` windows, tap-to-inspect daily bars, total grams + standard drinks, alcohol-free days, and daily average.
  - `WeeklyReviewSheet` shows a weekly alcohol stat when `showAlcohol && totalAlcohol > 0`.

## Implementation plan

- [x] **Slice 1 — Contracts: alcohol schema, 7 kcal/g Atwater math, analytics, OFF mapping, CSV & Polish drink staples**
  - **Files:** `packages/contracts/src/schemas.ts`, `packages/contracts/src/nutrition.ts`, `packages/contracts/src/nutriScore.ts`, `packages/contracts/src/share.ts`, `packages/contracts/src/curatedFoods.ts`, `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/analytics.ts`, `packages/contracts/src/weeklyReview.ts`, `packages/contracts/src/offSearch.ts`, `packages/contracts/src/macroFactorCsv.ts`, `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/index.ts`, and corresponding `*.test.ts` files.
  - **Interfaces:** `Macros.alcohol`, `FoodEntry.alcohol`, `SavedMealItem.alcohol`, `SharedMealItemSchema.alcohol`, `CuratedMacrosSchema.alcohol`, `LABEL_EXTENDED_NUTRIENT_KEYS`, `StandardDrinkGrams`, `ALCOHOL_KCAL_PER_GRAM`, `DEFAULT_STANDARD_DRINK_GRAMS`, `alcoholGramsToStandardDrinks`, `abvToAlcoholGramsPer100ml`, `kcalFromMacros`, `computeAtwaterWarning`, `DailyTrendPoint.alcohol`, `DailyTrendSummary.totalAlcohol/avgAlcohol/alcoholDays/alcoholFreeDays`, `WeeklyReviewSummary.totalAlcohol/alcoholDays`, `MACROFACTOR_CSV_HEADERS` (`Alcohol (g)`).
- [x] **Slice 2 — API: Gemini alcohol estimation, SQLite/OFF scripts, curated foods, backfill & MCP summary**
  - **Files:** `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts`, `apps/api/src/lib/sqliteFoods.ts`, `apps/api/src/lib/sqliteFoods.test.ts`, `apps/api/src/lib/curatedFoodsDb.ts`, `apps/api/src/lib/curatedFoodsDb.test.ts`, `apps/api/src/lib/nutrientBackfill.ts`, `apps/api/src/lib/nutrientBackfill.test.ts`, `apps/api/src/lib/mcpServer.ts`, `apps/api/src/lib/mcpServer.test.ts`, `apps/api/scripts/import-off-sqlite.py`, `scripts/export-web-sqlite.mjs`.
  - **Interfaces:** `FOOD_RECOGNITION_RESPONSE_SCHEMA` (`per100g.alcohol`), `buildNutritionPrompt`, `SqliteFoodRow.alcohol_100g`, `curated_foods.alcohol_100g`, local alcohol backfill, MCP `get_day_summary` `alcohol`/`standardDrinks`/`standardDrinkGrams`.
- [x] **Slice 3 — Mobile core: theme tokens, SQLite/store/sync persistence & `/settings/preferences` subscreen**
  - **Files:** `apps/mobile/src/ui/tokens.ts`, `apps/mobile/src/ui/Badge.tsx`, `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogSqliteCore.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/mealShare.ts`, `apps/mobile/src/lib/historicFoods.ts`, `apps/mobile/src/features/settings/PreferencesSettingsCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/settings/preferences.tsx`, `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/lib/localSqliteFoods.ts`.
  - **Interfaces:** `Palette.alcohol` / `Palette.alcoholSoft`, `Badge tone="alcohol"`, `FoodLogState.showAlcohol` / `standardDrinkGrams`, `EntryUpdatePatch.alcohol`, `foodLogActions.setShowAlcohol` / `setStandardDrinkGrams`, `/settings/preferences` route.
- [x] **Slice 4 — Mobile Food Log, Individual Food Views, Entry Edit & AI Food Photo**
  - **Files:** `apps/mobile/src/features/shared/extendedNutrientsHelpers.ts`, `apps/mobile/src/features/shared/extendedNutrientsHelpers.test.ts`, `apps/mobile/src/features/timeline/MacroSummaryCard.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`.
  - **Interfaces:** `formatExtendedNutrientsSummary` (`alcohol`, `showAlcohol`), `MacroSummaryCard` dynamic alcohol strip, `EntryEditSheet` alcohol input, `EditableAiFoodItem.per100g.alcohol` & `updateEditableItemMacro("alcohol")`.
- [x] **Slice 5 — Mobile Dashboard Alcohol Graph, Stacked Energy Split & Weekly Review**
  - **Files:** `apps/mobile/src/features/dashboard/weeklyMacrosMath.ts`, `apps/mobile/src/features/dashboard/weeklyMacrosMath.test.ts`, `apps/mobile/src/features/dashboard/WeeklyMacrosChart.tsx`, `apps/mobile/src/features/dashboard/AlcoholTrendCard.tsx`, `apps/mobile/src/features/dashboard/DashboardScreen.tsx`, `apps/mobile/src/features/dashboard/WeeklyReviewSheet.tsx`.
  - **Interfaces:** `EnergySplit.alcoholPct` / `alcoholKcal`, `topRoundedRectPath`, `AlcoholTrendCard` (below `WeeklyMacrosChart`, `7d/30d/90d`, interactive day inspector), `WeeklyReviewSheet` alcohol summary.

## Shipped

- Added optional `alcohol` (g of pure ethanol, `7 kcal/g`) across `MacrosSchema`, `FoodEntrySchema`, `SavedMealItemSchema`, `SharedMealItemSchema`, `CuratedMacrosSchema`, `EXTENDED_NUTRIENT_KEYS`, `sumMacros`, `kcalFromMacros`, and `computeAtwaterWarning` in `@diana/contracts`, plus `StandardDrinkGramsSchema` (`8 | 10 | 14`), `alcoholGramsToStandardDrinks`, `abvToAlcoholGramsPer100ml`, and shared `LABEL_EXTENDED_NUTRIENT_KEYS`.
- Extended `computeDailySeriesWithEma` (`alcohol`, `totalAlcohol`, `avgAlcohol`, `alcoholDays`, `alcoholFreeDays` consistently over logged days) and `buildWeeklyReviewSummary` (`totalAlcohol`, `alcoholDays`) without altering `0103`/`0104` PFC gram compliance semantics.
- Added 26 curated alcoholic beverage staples (beers, wines, prosecco, cider, hard seltzer, vodka, tequila, whisky, gin, rum, brandy, liqueurs, and classic cocktails) to `POLISH_FOOD_STAPLES`, added `"Alcohol (g)"` to MacroFactor CSV export/import, and mapped Open Food Facts `alcohol_100g` (`% vol × 0.789`) in `offSearch.ts`.
- Extended Gemini AI Food Photo Recognition (`apps/api/src/lib/aiGateway.ts`) to estimate `per100g.alcohol`, added `alcohol_100g` support to `sqliteFoods.ts`, `curatedFoodsDb.ts`, `import-off-sqlite.py`, and `export-web-sqlite.mjs`, enabled local-source alcohol backfill in `nutrientBackfill.ts`, surfaced `alcohol` / `standardDrinks` / synced `standardDrinkGrams` in MCP `get_day_summary`, added `apps/api/scripts/backfill-off-alcohol.py`, and rebuilt `apps/mobile/assets/data/foods-pl.db` (`DB_NAME = "diana-foods-pl-b57.db"`).
- Added `alcohol` / `alcoholSoft` theme tokens and `Badge tone="alcohol"`, persisted `FoodEntry.alcohol`, `showAlcohol`, and `standardDrinkGrams` across mobile SQLite/store/sync, enriched legacy Recents from Polish staples, and added the `/settings/preferences` subscreen (**More & Settings → Preferences**) with a **`Show alcohol`** toggle and standard drink size selector (`10 g / 14 g / 8 g`).
- Surfaced alcohol across `AiFoodPhotoSheet` (editable `Alcohol (g)` + badge + `7 kcal/g` Atwater check), `EntryEditSheet`, `AddFoodSheet` (including custom foods), `BarcodeScannerSheet`, `MacroSummaryCard` (dynamic alcohol strip only when `> 0`), `TimelineScreen`, `WeeklyMacrosChart` (4th `Alcohol` segment in Stacked mode + inspector), `WeeklyReviewSheet`, and the dedicated `AlcoholTrendCard` graph directly below `WeeklyMacrosChart` on `DashboardScreen`.
