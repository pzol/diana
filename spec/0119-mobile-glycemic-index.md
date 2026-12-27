---
id: 0119-mobile-glycemic-index
title: Glycemic Index (GI) and Glycemic Load (GL) on foods, meals, and daily summary
status: spec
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
    - `mealGI = totalCoveredAvailableCarbs < 1 ? 0 : Math.round(Σ(GI_i * availableCarbs_i) / Σ(availableCarbs_i))`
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

_To be written in Stage 2 (`build`) after reviewing applicable ADRs._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be completed in Stage 4 (`built` / `WRAPUP`)._
