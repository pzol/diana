---
id: 0107-mobile-meal-nutri-score
title: Automatic A–E Meal Nutri-Score with selectable scoring system
status: release
build: 48
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, meals, food-log, plan, settings, ocr, sync]
---

# Automatic A–E Meal Nutri-Score with selectable scoring system

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Calories and macros alone do not show overall meal quality.** Two meals with the same calories can differ dramatically in satiety, protein efficiency, fiber, and food quality, and Diana currently has no at-a-glance quality signal.
- **Manual tagging adds friction and goes stale.** Scoring must be computed automatically from the meal's nutrition totals so adding vegetables, berries, or lean protein immediately updates the grade.
- **Different users prefer different nutrition philosophies.** Fitness-oriented macro trackers favor high protein, high fiber, and low energy density, while others want the familiar EU supermarket Nutri-Score 2023 scale; letting the user pick their scoring system in preferences covers both.

### What

- **Selectable automatic scoring system in Settings (`More → Food Database`), synced via `preferences`:**
  1. **`satiety` — Satiety / Macro-NRF (default):** purpose-built for whole meals, prioritizing high protein density, high fiber density, low energy density, and balanced macros.
  2. **`nutriscore-2023` — Nutri-Score 2023 (EU):** Santé Publique France 2023 point tables evaluated on the meal's combined per-100g nutrition (`kcal`, `saturatedFat`, `sugars`, `salt`, `fiber`, `protein`).
  3. **`off` — Hidden:** disables Nutri-Score badges across the app.

- **System 1 — Satiety / Macro-NRF (`0–100` → `A–E`, default):**
  Computed from the meal's combined totals (`kcal`, `protein`, `fat`, `carbs`, `totalGrams`, and optional `fiber`, `sugars`, `saturatedFat`):
  - **Protein density (`0–40 pts`):** `clamp((proteinPer100Kcal / 8.0) * 40, 0, 40)` — maxes out at `≥ 8.0 g / 100 kcal` (≥ 32% kcal from protein).
  - **Fiber density (`0–30 pts`):** `clamp((fiberPer100Kcal / 2.5) * 30, 0, 30)` — maxes out at `≥ 2.5 g / 100 kcal`.
  - **Energy density / volume (`0–20 pts`):** `clamp(((360 - kcalPer100g) / 240) * 20, 0, 20)` — `≤ 120 kcal/100g` earns 20 pts; `≥ 360 kcal/100g` earns 0 pts.
  - **Macro balance & junk guard (`−15` to `+10 pts`):**
    - Fat share `15–35%` of kcal → `+10`; `< 15%` → `+8..10`; `35–55%` → ramps `+10 → 0`; `> 55%` → penalty `−1 pt` per `3%` above `55%` (capped at `−10`, halved if fiber `≥ 1.5 g/100 kcal` e.g. avocado/nuts).
    - Refined-carb / empty-calorie penalty: `−10 pts` when carbs `> 65%` of kcal, fiber `< 0.8 g/100 kcal`, and protein `< 3.0 g/100 kcal`, or when known sugars `> 25%` of kcal and either fiber `< 0.8 g/100 kcal` or (when fiber is unknown) protein `< 3.0 g/100 kcal`.
  - **Missing fiber fallback:** when none of the meal's items have `fiber` data (e.g. legacy entries or Quick-Add), re-normalize the other 3 pillars (`score / 70 * 100`), cap grade at `B`, and flag the breakdown as estimated (`fiber unknown`). When only *some* caloric items in a meal have `fiber` data, score using the available fiber total without capping at `B`, and still mark the breakdown as estimated (`isEstimated: true`) so partial coverage is visible.
  - **Grade cutoffs:** `A` (`80–100`), `B` (`65–79`), `C` (`45–64`), `D` (`25–44`), `E` (`0–24`).

  **Worked examples (System 1):**
  - Skyr 200g + oats 50g + berries 100g + chia 10g (`420 kcal · 30P / 7F / 58C · 11g fiber · 360g`): `36 + 30 + 20 + 10 = 96` → **A**.
  - Chicken 150g + broccoli 150g + brown rice 150g (`420 kcal · 46P / 6F / 44C · 8.5g fiber · 450g`): `40 + 24 + 20 + 9 = 93` → **A**.
  - Whey shake 30g + 300ml water (`120 kcal · 24P / 2F / 2C · 0g fiber · 330g`): `40 + 0 + 20 + 10 = 70` → **B**.
  - 3 eggs + whole-grain bread + butter + tomato (`490 kcal · 27P / 25F / 38C · 6.5g fiber · 350g`): `28 + 16 + 18 + 5 = 67` → **B**.
  - White pasta bolognese + parmesan (`680 kcal · 32P / 24F / 82C · 4g fiber · 400g`): `24 + 7 + 16 + 10 = 57` → **C**.
  - Pepperoni pizza 2 slices (`670 kcal · 26P / 28F / 76C · 3g fiber · 240g`): `19 + 5 + 7 + 9 = 40` → **D**.
  - Croissant + jam (`390 kcal · 6P / 18F / 52C · 1.5g fiber · 100g`): `8 + 5 + 0 + 7 = 20` → **E**.

- **System 2 — Nutri-Score 2023 (EU general foods point table):**
  - Aggregates the meal's combined per-100g values: Energy (kJ), Saturated Fat (g), Sugars (g), Salt (g) → Negative points `N` (`0–55`); Fiber (g), Protein (g) → Positive points `P` (`0–12`; protein credit excluded when `N ≥ 11`, matching the 2023 rule).
  - Final score `N − P` mapped via official 2023 general-food thresholds: `A` (`≤ 0`), `B` (`1–2`), `C` (`3–10`), `D` (`11–18`), `E` (`≥ 19`).
  - Missing optional nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`) default to `0` in the table and mark the breakdown as estimated so legacy entries still render safely.

- **Optional extended nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`) across the stack:**
  - Add optional non-negative `fiber`, `sugars`, `saturatedFat`, and `salt` (all in grams) to `Macros`, `FoodItem.per100g`, `FoodEntry`, `SavedMealItem`, and `SharedMealItem`.
  - Populate automatically from:
    - **Curated Polish staples (`polishFoods.ts`)**: add per-100g `fiber`, `sugars`, `saturatedFat`, `salt` values.
    - **Open Food Facts (`offSearch.ts` / `sqliteFoods.ts`)**: read `fiber_100g`, `sugars_100g`, `saturated-fat_100g`, and `salt_100g` (or `sodium_100g * 2.5`) on live search/barcode lookups and optional SQLite columns when present.
    - **Nutrition Label OCR (`nutritionLabelOcr.ts`)**: extract `Błonnik` (fiber), `w tym cukry` (sugars), `w tym kwasy tłuszczowe nasycone` (saturated fat), and `Sól` (salt).
    - **Custom food form**: optional collapsible inputs for fiber, sugars, saturated fat, and salt.

- **UI display & score breakdown:**
  - **Color-coded `A`–`E` badge** (dark green `A`, light green `B`, yellow `C`, orange `D`, red `E`) rendered on:
    - Each **Saved Meal** in `PlanScreen` (computed from the sum of its items),
    - Each **meal group** on `TimelineScreen` (entries sharing a `mealId` or hour slot, summed together).
  - **Tap any badge** to open a compact **Nutri-Score Breakdown sheet** showing the active system, grade, numeric score, pillar-by-pillar points, any missing-nutrient disclaimer, and a quick link to switch the scoring system in Settings.

```text
Plan row:       [A] Skyr + Oats + Berries · 08:00 · 420 kcal
Timeline group: 13:00 · 420 kcal  [A]
                  • Chicken breast 150 g
                  • Broccoli 150 g
                  • Brown rice 150 g

Tap [A] → Breakdown Sheet (Satiety / Macro-NRF · 93/100)
  Protein density   11.0 g/100 kcal   40 / 40
  Fiber density      2.0 g/100 kcal   24 / 30
  Energy density     93 kcal/100 g    20 / 20
  Macro balance     13% fat            9 / 10
```

### What it costs

- Additive optional nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`) in `@diana/contracts`, local SQLite (`ALTER TABLE entries ADD COLUMN ...` idempotent migration), `polishFoods.ts`, `offSearch.ts`, and `nutritionLabelOcr.ts`.
- Pure scoring module in `@diana/contracts` (`nutriScore.ts`) with full unit + property tests; zero runtime cost (simple arithmetic per meal).
- One new synced preference (`nutriScoreSystem: "satiety" | "nutriscore-2023" | "off"`) inside existing `preferences` sync payload; no server DB migration and no new native modules.
- **Release ordering note:** `SharedMealItemSchema` is `.strict()`, so deploy `apps/api` before shipping the mobile build that sends extended nutrients in shared meal payloads.
- **Bundled SQLite catalog note:** mobile and API SQLite readers detect optional extended columns via `PRAGMA table_info(foods)` so existing bundled `foods-pl.db` works seamlessly; regenerating `foods-pl.db` with extended columns is a clean follow-up.

## Requirements

- **Extended optional nutrients across contracts and persistence:**
  - `MacrosSchema`, `FoodEntrySchema`, `SavedMealItemSchema`, and `SharedMealItemSchema` accept optional non-negative `fiber`, `sugars`, `saturatedFat`, and `salt` (all in grams), remaining fully backward-compatible with existing records that omit them.
  - `computeEntryNutrition` and `sumMacros` scale and sum optional extended nutrients when present on at least one item, keeping them `undefined` when absent on all items so scoring can distinguish `0 g` from unknown.
  - Local SQLite (`foodLogSqliteCore.ts`) persists `fiber`, `sugars`, `saturated_fat`, and `salt` on `entries` via an idempotent additive column migration.
- **Dual automatic scoring engine (`@diana/contracts`):**
  - Supports `NutriScoreSystem = "satiety" | "nutriscore-2023" | "off"` with `"satiety"` as default.
  - `computeMealNutriScore(input, system)` is pure, deterministic, and returns `null` when `system === "off"` or `kcal <= 0` / `totalGrams <= 0`.
  - **System 1 (`satiety`):** computes `0–100` from Protein density (`0–40`), Fiber density (`0–30`), Energy density (`0–20`), and Macro balance & junk guard (`−15` to `+10`), re-normalizing the 3 non-fiber pillars and capping at grade `B` with `isEstimated: true` when `fiber` is unknown; maps `80–100 → A`, `65–79 → B`, `45–64 → C`, `25–44 → D`, `0–24 → E`.
  - **System 2 (`nutriscore-2023`):** computes Santé Publique France 2023 general-food `N − P` score from combined per-100g energy (kJ), saturated fat, sugars, salt, fiber, and protein (applying the `N ≥ 11` protein exclusion rule); maps `≤ 0 → A`, `1–2 → B`, `3–10 → C`, `11–18 → D`, `≥ 19 → E`, marking `isEstimated: true` when optional nutrients are missing.
- **Automatic nutrient population:**
  - All curated Polish staples in `polishFoods.ts` include per-100g `fiber`, `sugars`, `saturatedFat`, and `salt`.
  - Open Food Facts mapping (`offSearch.ts`) extracts `fiber_100g`, `sugars_100g`, `saturated-fat_100g`, and `salt_100g` (or `sodium_100g * 2.5`), and `sqliteFoods.ts` reads those optional columns only if present in the SQLite table schema.
  - Nutrition Label OCR (`nutritionLabelOcr.ts`) extracts `Błonnik` / `Fiber`, `w tym cukry` / `Sugars`, `w tym kwasy tłuszczowe nasycone` / `Saturated fat`, and `Sól` / `Salt` without overwriting total fat or total carbs.
- **Preferences, sync, and UI:**
  - `FoodLogState` stores `nutriScoreSystem` (default `"satiety"`), persisted locally and synced in the `preferences` sync envelope.
  - `More → Food Database` (`FoodDatabaseSettingsCard`) lets the user switch between `Satiety / Macro-NRF`, `Nutri-Score 2023 (EU)`, and `Off`.
  - Color-coded `A`–`E` `NutriScoreBadge` renders automatically on each Saved Meal in `PlanScreen` and each meal group in `TimelineScreen` (hidden when `Off`).
  - Tapping any badge opens `NutriScoreBreakdownSheet` showing the active system, grade, numeric score, pillar breakdown, estimated-data note if applicable, and a shortcut to change the scoring system in Settings.
  - Custom food creation (`AddFoodSheet`) supports optional extended nutrients (prefilled from OCR when scanned).

## Implementation plan

- [x] **Slice 1: Contracts schemas, extended nutrient arithmetic, and dual Nutri-Score engine**
  - **Files:** `packages/contracts/src/schemas.ts`, `packages/contracts/src/share.ts`, `packages/contracts/src/nutrition.ts`, `packages/contracts/src/nutrition.test.ts`, `packages/contracts/src/nutriScore.ts`, `packages/contracts/src/nutriScore.test.ts`, `packages/contracts/src/nutriScore.property.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** Export `NutriScoreGradeSchema`, `NutriScoreSystemSchema`, `DEFAULT_NUTRI_SCORE_SYSTEM`, optional `fiber`/`sugars`/`saturatedFat`/`salt` on `MacrosSchema`/`FoodEntrySchema`/`SavedMealItemSchema`/`SharedMealItemSchema`, updated `computeEntryNutrition` and `sumMacros`, and `computeMealNutriScore` / `aggregateMealNutriScoreInput`.
- [x] **Slice 2: Populate extended nutrients in Polish staples, Open Food Facts, OCR, and API SQLite**
  - **Files:** `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/polishFoods.test.ts`, `packages/contracts/src/offSearch.ts`, `packages/contracts/src/offSearch.test.ts`, `packages/contracts/src/nutritionLabelOcr.ts`, `packages/contracts/src/nutritionLabelOcr.test.ts`, `apps/api/src/lib/sqliteFoods.ts`, `apps/api/src/lib/sqliteFoods.test.ts`
  - **Interfaces:** Populate per-100g `fiber`, `sugars`, `saturatedFat`, `salt` in `POLISH_FOOD_STAPLES`, `mapOffProductToFoodItem`, `parseNutritionLabelText`, and backward-compatible optional column projection in `sqliteFoods.ts`.
- [x] **Slice 3: Mobile store, SQLite migration, and preferences sync**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogSqliteCore.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/lib/mealShare.ts`
  - **Interfaces:** Add `nutriScoreSystem` to `FoodLogState`, `setNutriScoreSystem` action, `nutriScoreSystem` in `preferences` sync payload, additive SQLite columns (`fiber`, `sugars`, `saturated_fat`, `salt`) on `entries`, and propagate optional extended nutrients through entry/saved-meal/share mutations.
- [x] **Slice 4: Mobile Nutri-Score UI (Badge, Breakdown Sheet, Plan, Timeline, Settings, and Custom Food inputs)**
  - **Files:** `apps/mobile/src/features/shared/NutriScoreBadge.tsx`, `apps/mobile/src/features/shared/NutriScoreBreakdownSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/NutritionLabelScannerSheet.tsx`
  - **Interfaces:** Render `NutriScoreBadge` on Saved Meals and Timeline meal groups, open `NutriScoreBreakdownSheet` on press, expose scoring system selector in `FoodDatabaseSettingsCard`, and wire optional extended nutrients in `AddFoodSheet` / `NutritionLabelScannerSheet`.

## Shipped

- Added optional extended nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`) across `@diana/contracts` (`Macros`, `FoodEntry`, `SavedMealItem`, `SharedMealItem`), shared `pickExtendedNutrients` / `scaleExtendedNutrients` / 2-decimal `roundSalt` helpers, and backward-compatible local SQLite (`entries` migration) and `preferences` sync support.
- Implemented the pure dual automatic meal scoring engine (`computeMealNutriScore`, `aggregateMealNutriScoreInput`) in `packages/contracts/src/nutriScore.ts` with unit and `fast-check` property tests supporting **Satiety / Macro-NRF** (default), **Nutri-Score 2023 (EU)**, and **Off**, including partial-coverage estimation and exact-boundary rounding.
- Populated per-100g extended nutrients across all 118 curated Polish staples (`polishFoods.ts`), Open Food Facts search/barcode mapping (`offSearch.ts`), Polish/EU Nutrition Label OCR (`nutritionLabelOcr.ts` with ingredient-row and serving-row guards), and backward-compatible optional column projection in both API and mobile SQLite food readers (`sqliteFoods.ts`, `localSqliteFoods.ts`).
- Built `NutriScoreBadge` and `NutriScoreBreakdownSheet` and wired automatic meal-level `A`–`E` badges into `PlanScreen` (Saved Meals) and `TimelineScreen` (meal groups), a synced scoring-system selector in `FoodDatabaseSettingsCard` (**More → Food Database**), and optional collapsible extended-nutrient inputs in `AddFoodSheet` / `NutritionLabelScannerSheet` plus preservation/scaling in `EditMealSheet` and `historicFoods`.
