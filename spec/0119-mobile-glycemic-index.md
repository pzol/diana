---
id: 0119-mobile-glycemic-index
title: Glycemic Index (GI) and Glycemic Load (GL) on foods, meals, and daily summary
status: release
build: 57
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, glycemic-index, nutrition, food-log, plan, settings, sync, ai]
---

# Glycemic Index (GI) and Glycemic Load (GL) on foods, meals, and daily summary

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Calories and total carbs do not distinguish slow-digesting carbs from rapid blood-glucose spikes.** Two meals with `50 g` of carbs (e.g. lentils vs. white bread + jam) have dramatically different glycemic responses, and users managing insulin sensitivity, satiety, or energy crashes currently get no GI/GL signal in Diana.
- **Fitatu switchers expect GI/GL at food selection and meal review time.** Glycemic Index (`GI`) and Glycemic Load (`GL`) are core decision signals in Poland when choosing bread, grains, fruit, and dairy in the store or reviewing a logged meal.
- **Open Food Facts lacks GI values for packaged products.** Without curated staple values plus an honest, clearly labeled fallback for packaged foods, GI badges would be blank across most barcode scans and searches.

### What

Display color-coded **Glycemic Index (`GI`, 0–100)** and portion-scaled **Glycemic Load (`GL`)** on individual foods, meal groups, saved meals, and the daily Food Log summary, backed by curated Polish staple GI values, optional custom/overlay/AI values, and a transparent deterministic estimator for unannotated foods — controlled by a synced **Show Glycemic Index (GI / GL)** preference in **More & Settings → Food Database**.

#### 1. Glycemic Index & Glycemic Load Math (`@diana/contracts`)

- **Optional `glycemicIndex?: number` (`0–100`, integer)** on `FoodItem.per100g` (or `FoodItem`), `FoodEntry`, `SavedMealItem`, `SharedMealItem`, and `CuratedFood`.
  - Unlike gram-based nutrients, `GI` is an intrinsic food property and **does not scale** with portion weight; `GL` scales live with the portion's available carbohydrates.
- **Available carbohydrates:**
  - EU/Polish nutrition labels (`polish-staples`, `openfoodfacts-pl`, `custom`, `quick-add`) report available carbs separately from fiber: `availableCarbs = carbs`.
  - US Nutrition Facts (`openfoodfacts-us`) include fiber in total carbs: `availableCarbs = Math.max(0, carbs - (fiber ?? 0))`.
- **Single-food Glycemic Load:**
  - `GL = round1((GI * availableCarbs) / 100)` (rounded to 1 decimal).
  - If `availableCarbs < 1 g` per 100 g (e.g. eggs, meat, fish, oils, plain cheese), intrinsic `GI = 0` and `GL = 0` (exact, not estimated).
- **Meal GI & Meal GL (Wolever & Jenkins carb-weighted average):**
  - Across all items in a meal with a resolved `GI`:
    - `mealGL = round1(Σ GL_i)`
    - If `totalAvailableCarbs < 1`, return `mealGI = 0` and `mealGL = 0`.
    - If `totalAvailableCarbs >= 1` and `coveredAvailableCarbs < 1`, return `null` (insufficient coverage to report a reliable GI/GL).
    - Otherwise, `mealGI = Math.round(Σ(GI_i * availableCarbs_i) / Σ(availableCarbs_i))`.
  - If any carb-contributing item (`availableCarbs >= 1 g`) lacks a resolved `GI`, flag `isEstimated = true` and compute `carbCoveragePct` so partial coverage is never hidden.
- **Standard Clinical Bands & Colors:**
  - **GI (`0–100`):** `Low` (`≤ 55`, green), `Medium` (`56–69`, amber), `High` (`≥ 70`, red).
  - **Food / Meal GL:** `Low` (`≤ 10`, green), `Medium` (`11–19`, amber), `High` (`≥ 20`, red).
  - **Daily GL:** `Low` (`< 80`, green), `Medium` (`80–119`, amber), `High` (`≥ 120`, red).

#### Worked Examples

- **Rolled oats (`Płatki owsiane górskie`, curated `GI = 55`, `carbs = 62.4 g / 100 g`), `50 g` portion:**
  - `availableCarbs = 31.2 g`
  - `GL = round1((55 * 31.2) / 100) = 17.2` → **GI 55 (Low) · GL 17.2 (Medium)**.
- **Breakfast meal: Skyr 200 g (`GI = 30`, `availCarbs = 8.2 g`, `GL = 2.5`) + Oats 50 g (`GI = 55`, `availCarbs = 31.2 g`, `GL = 17.2`) + Blueberries 100 g (`GI = 53`, `availCarbs = 12.1 g`, `GL = 6.4`):**
  - `Σ availableCarbs = 51.5 g`
  - `mealGL = round1(2.5 + 17.2 + 6.4) = 26.1` (High meal GL)
  - `mealGI = Math.round((30*8.2 + 55*31.2 + 53*12.1) / 51.5) = Math.round(2603.3 / 51.5) = 51` → **GI 51 (Low) · GL 26.1 (High)**.
- **Chicken breast 150 g (`availCarbs = 0 g`):**
  - `GI = 0 (Low) · GL 0.0 (Low)`.

#### 2. Layered GI Data Resolution (`@diana/contracts`, `apps/api`)

1. **Curated Polish staples (`polishFoods.ts`):** populate evidence-based `glycemicIndex` (`0–100`, Atkinson et al. 2021 / IŻŻ tables) on every bundled staple.
2. **Curated Diana Food SQL Overlay (`curated_foods`), Custom Foods, and AI Food Photo:**
   - Optional `glycemic_index` column on `curated_foods` and `FoodItem` / `FoodEntry` (stored in local SQLite `entries` via idempotent `ALTER TABLE`).
   - Custom food form & `EntryEditSheet` include an optional `GI (0–100)` input.
   - AI Food Photo Recognition requests `glycemicIndex` (`0–100`) per recognized item alongside macros and fiber.
3. **Deterministic fallback estimator for unannotated foods (`estimateFoodGlycemicIndex`):**
   - When `glycemicIndex` is absent on an Open Food Facts or legacy item:
     - If `availableCarbsPer100g < 1` → `{ gi: 0, isEstimated: false }`.
     - Otherwise, match against a curated Polish + English food-category/keyword table (~80 common categories: breads, grains, pastas, dairy, fruits, vegetables, legumes, sweets, beverages) with bounded sugar/fiber adjustment, returning `{ gi, isEstimated: true }` (displayed with a `~` prefix, e.g. `~GI 52`).
     - If no category matches reliably, return `null` rather than guessing.

#### 3. Mobile UI & Synced Preference (`apps/mobile`)

- **Settings toggle (`More & Settings → Food Database`):**
  - `Show Glycemic Index (GI / GL)` toggle (default `true`, persisted and synced in `preferences`). Turning it off hides all GI/GL pills, rows, and daily GL indicators across the app.
- **Individual Food Views (`AddFoodSheet`, `BarcodeScannerSheet`, `EntryEditSheet`):**
  - Show a compact color-coded GI/GL pill alongside extended nutrients (e.g. `GI 55 · GL 17.2` or `~GI 52 · GL 14.0` when estimated), with `GL` updating live as amount or serving changes.
  ```text
  ┌──────────────────────────────────────────────────────────┐
  │ 183 kcal                             P 6g   F 4g   C 31g │
  │ 50 g · Płatki owsiane górskie                            │
  │ ──────────────────────────────────────────────────────── │
  │ Fiber 5g · Sugars 1g · Sat. fat 1g · Salt 0.01g          │
  │ [GI 55 · Low]   GL 17.2 · Medium                         │
  └──────────────────────────────────────────────────────────┘
  ```
- **Meal Groups (`TimelineScreen`) & Saved Meals (`PlanScreen`):**
  - Render a compact color-coded GI pill (`GI 51` / `~GI 51`) next to the meal's Nutri-Score badge whenever `showGlycemicIndex` is enabled and GI resolves.
  - Tapping the pill opens a **Glycemic Breakdown Sheet** showing Meal GI, Meal GL, clinical band, item-by-item GI/GL contribution, estimated/coverage note, and a shortcut to **Food Database** settings.
- **Food Log Day Summary (`MacroSummaryCard`):**
  - Show a compact daily `GL` badge (e.g. `GL 74 · Low`) in the expanded summary header/footer; tapping it opens the day's meal-by-meal GL breakdown sheet.

### What it costs

- Additive optional `glycemicIndex` field across `@diana/contracts`, local SQLite (`ALTER TABLE entries ADD COLUMN glycemic_index INTEGER`), `curated_foods` SQLite/Turso schema, and `preferences` sync (`showGlycemicIndex`).
- Pure, deterministic GI/GL math and keyword estimator in `@diana/contracts` with unit and property tests; negligible runtime overhead.
- One-time curation of `glycemicIndex` values across `packages/contracts/src/polishFoods.ts`.
- **Release ordering note:** `SharedMealItemSchema` is `.strict()`, so deploy `apps/api` before shipping mobile builds that include `glycemicIndex` in shared meal payloads.

## Requirements

- **Intrinsic `glycemicIndex` across contracts & persistence:**
  - `FoodItemSchema`, `FoodEntrySchema`, `SavedMealItemSchema`, `SharedMealItemSchema`, `CuratedFoodUpsertInputSchema`, and `AiRecognizedFoodItemSchema` accept optional integer `glycemicIndex` (`0–100`), remaining backward-compatible with records that omit it.
  - `glycemicIndex` is never scaled with portion weight; `GL` is always derived from `GI` and available carbohydrates for the portion.
  - Local SQLite (`foodLogSqliteCore.ts`) persists `glycemic_index` on `entries` via an idempotent `ALTER TABLE` migration.
- **Deterministic GI/GL engine & fallback estimator (`@diana/contracts`):**
  - `computeAvailableCarbs(carbs, fiber, source)` uses `carbs` for EU/Polish sources and `Math.max(0, carbs - (fiber ?? 0))` for `openfoodfacts-us`.
  - `computeFoodGlycemicLoad(gi, availableCarbs)` returns `round1((gi * availableCarbs) / 100)`.
  - Clinical bands: GI (`<= 55` low, `56–69` medium, `>= 70` high), food/meal GL (`<= 10` low, `10.1–19.9` medium, `>= 20` high), daily GL (`< 80` low, `80–119.9` medium, `>= 120` high).
  - `estimateFoodGlycemicIndex` returns exact `gi` when explicitly provided or when `availableCarbsPer100g < 1` (`gi: 0, isEstimated: false`), matches ~80 curated Polish/English food patterns with bounded sugar/fiber adjustment (`isEstimated: true`), and returns `null` when no reliable match exists.
  - `computeMealGlycemicSummary` computes Wolever & Jenkins carb-weighted `mealGI`, summed `mealGL`, bands, `isEstimated`, `carbCoveragePct`, and per-item breakdown; `computeDailyGlycemicSummary` aggregates daily `GL`, band, `isEstimated`, and `carbCoveragePct`.
- **Curated staples, overlay, and AI photo support:**
  - All bundled Polish staples in `polishFoods.ts` include evidence-based `glycemicIndex` (`0–100`).
  - Curated Diana food SQL overlay (`curatedFoodsDb.ts`) persists and serves optional `glycemicIndex`.
  - AI Food Photo (`aiGateway.ts`, `aiFoodRecognition.ts`) requests and normalizes optional `glycemicIndex` (`0–100`).
- **Synced preference & Mobile UI:**
  - `FoodLogState` stores `showGlycemicIndex` (default `true`), persisted locally and synced in `preferences`.
  - `More → Food Database` (`FoodDatabaseSettingsCard`) provides a **Show Glycemic Index (GI / GL)** toggle with Low/Med/High legend; disabling it hides all GI/GL indicators across the app.
  - `AddFoodSheet`, `BarcodeScannerSheet`, `EntryEditSheet`, and `AiFoodPhotoSheet` display live-scaled GI/GL pills when resolved, and custom food / entry editors allow optional `GI (0–100)` entry.
  - `TimelineScreen` meal groups and `PlanScreen` saved meals display tappable GI pills (`GI 51` / `~GI 64`), and `MacroSummaryCard` displays a tappable daily `GL` badge; tapping opens `GlycemicBreakdownSheet`.

## Implementation plan

- [x] **Slice 1 — Contracts schemas, pure GI/GL engine, fallback estimator, and Polish staples**
  - `Files`: `packages/contracts/src/schemas.ts`, `packages/contracts/src/share.ts`, `packages/contracts/src/curatedFoods.ts`, `packages/contracts/src/aiFoodRecognition.ts`, `packages/contracts/src/glycemicIndex.ts`, `packages/contracts/src/glycemicIndex.test.ts`, `packages/contracts/src/glycemicIndex.property.test.ts`, `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/polishFoods.test.ts`, `packages/contracts/src/index.ts`
  - `Interfaces`: `GlycemicBandSchema`, `DEFAULT_SHOW_GLYCEMIC_INDEX`, optional `glycemicIndex` on `FoodItemSchema`/`FoodEntrySchema`/`SavedMealItemSchema`/`SharedMealItemSchema`/`CuratedFoodUpsertInputSchema`/`AiRecognizedFoodItemSchema`, `computeAvailableCarbs`, `classifyGiBand`, `classifyFoodGlBand`, `classifyDailyGlBand`, `computeFoodGlycemicLoad`, `estimateFoodGlycemicIndex`, `computeMealGlycemicSummary`, `computeDailyGlycemicSummary`.
- [x] **Slice 2 — API Curated Food SQL Overlay and AI Food Photo GI support**
  - `Files`: `apps/api/src/lib/curatedFoodsDb.ts`, `apps/api/src/lib/curatedFoodsDb.test.ts`, `apps/api/src/lib/aiGateway.ts`, `apps/api/src/lib/aiGateway.test.ts`
  - `Interfaces`: persist/read optional `glycemicIndex` in `curatedFoodsDb`, request and normalize optional `glycemicIndex` (`0–100`) in `aiGateway` food photo recognition.
- [x] **Slice 3 — Mobile state, SQLite migration, sync, and Food Database Settings toggle**
  - `Files`: `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogRuntime.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogSqliteCore.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`, `apps/mobile/src/lib/mealShare.ts`
  - `Interfaces`: `showGlycemicIndex` preference in `FoodLogState` + `preferences` sync envelope, `setShowGlycemicIndex` action, `glycemic_index` SQLite column migration & persistence on `FoodEntry`, `Show Glycemic Index (GI / GL)` toggle in `FoodDatabaseSettingsCard`.
- [x] **Slice 4 — Mobile GI/GL UI components, Breakdown Sheet, Food Views, Timeline, Plan, and Day Summary**
  - `Files`: `apps/mobile/src/features/shared/GlycemicPill.tsx`, `apps/mobile/src/features/shared/GlycemicBreakdownSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/timeline/MacroSummaryCard.tsx`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/plan/EditMealSheet.tsx`
  - `Interfaces`: `GlycemicPill`, `GlycemicBreakdownSheet` (meal & daily modes), live-scaled GI/GL display + optional GI input on individual food views, tappable meal GI pills on `TimelineScreen` & `PlanScreen`, tappable daily GL badge on `MacroSummaryCard`.

## Shipped

- Added optional intrinsic `glycemicIndex` (`0–100`) to `FoodItemSchema`, `FoodEntrySchema`, `SavedMealItemSchema`, `SharedMealItemSchema`, `CuratedFoodUpsertInputSchema`, and `AiRecognizedFoodItemSchema`, plus `GlycemicBandSchema` and `DEFAULT_SHOW_GLYCEMIC_INDEX` in `packages/contracts/src/schemas.ts`, `share.ts`, `curatedFoods.ts`, and `aiFoodRecognition.ts`.
- Implemented the pure GI/GL engine and deterministic Polish + English fallback estimator in `packages/contracts/src/glycemicIndex.ts` (`normalizeGlycemicIndex`, `computeAvailableCarbs`, `classifyGiBand`, `classifyFoodGlBand`, `classifyDailyGlBand`, `computeFoodGlycemicLoad`, `estimateFoodGlycemicIndex`, `resolveMealItemGi`, `computeMealGlycemicSummary`, `computeDailyGlycemicSummary`) with unit and fast-check property tests.
- Populated evidence-based `glycemicIndex` (`0–100`) values across all 120 bundled Polish staples in `packages/contracts/src/polishFoods.ts`.
- Added additive `glycemic_index` persistence and idempotent migration to `apps/api/src/lib/curatedFoodsDb.ts`, and added Gemini Food Photo GI estimation and normalization in `apps/api/src/lib/aiGateway.ts`.
- Added the synced `showGlycemicIndex` preference (default `true`), additive SQLite `entries.glycemic_index` migration, historic food & meal-share GI propagation, and the **Show Glycemic Index (GI / GL)** toggle in `apps/mobile/src/features/settings/FoodDatabaseSettingsCard.tsx`.
- Built `GlycemicPill`, `GlycemicBreakdownSheet` (meal and daily modes), and shared `glycemicHelpers` in `apps/mobile/src/features/shared/`, and wired live-scaled GI/GL indicators, optional custom GI inputs, meal GI pills, and daily GL badges across `AddFoodSheet`, `BarcodeScannerSheet`, `AiFoodPhotoSheet`, `EntryEditSheet`, `MacroSummaryCard`, `TimelineScreen`, `PlanScreen`, and `EditMealSheet`.
