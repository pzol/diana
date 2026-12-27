---
id: 0120-mobile-recipes-and-bakers-mode
title: Custom Recipes with Yield Scaling and Baker's Mode (Pizza & Bread with Poolish, Biga, and Sourdough)
status: release
build: 57
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, recipes, scaling, baking, pizza, bread, poolish, food-log, plan, sync]
---

# Custom Recipes with Yield Scaling and Baker's Mode (Pizza & Bread with Poolish, Biga, and Sourdough)

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Saved Meals cannot track cooked weight, fractional portions, or batch scaling.** A `SavedMeal` in Diana is a fixed bundle of individual entries — users who cook a pot of chili, bake a tray of lasagna, or meal-prep for 4 days cannot enter post-cook weight (water loss/absorption), weigh out `235 g` onto a plate, or scale a recipe up/down for cooking the way MacroFactor and Fitatu support.
- **Home pizza and bread baking runs on baker's percentages and multi-stage preferments, not flat ingredient lists.** Bakers formulate dough relative to total flour (`100%`), adjust hydration (`62%–78%`), salt (`2%–3%`), yeast (instant dry vs. active dry vs. fresh), and split flour and water across a preferment (**poolish**, **biga**, or **sourdough levain / zakwas**) and the final dough — then scale by ball count × ball weight (e.g. `4 × 260 g`) without manually recalculating macros or double-counting preferment flour.
- **Logging homemade pizza today is tedious and error-prone.** Combining dough + per-pizza toppings and logging `1 pizza`, `3 of 8 slices`, or `180 g` currently requires manual spreadsheet math or logging 10 separate ingredients every time.

### What

Add first-class **My Recipes** to Diana (local-first, synced across devices) with two tightly integrated modes:

1. **Standard Recipes** (MacroFactor & Fitatu style) — build multi-ingredient recipes, set serving count & optional cooked/baked weight, scale ingredients for cooking, and log by servings, slices, or grams.
2. **Pizza & Bread Baker's Mode** — formulate dough in **baker's percentages** (`flour = 100%`), configure **poolish**, **biga**, or **sourdough levain (zakwas)** with automatic Stage 1 (preferment) + Stage 2 (final dough) weight splits, scale by ball/loaf count × target weight or by available flour, attach optional per-pizza toppings, and log accurate baked nutrition in one tap.

#### 1. Recipe Data Model & Yield Math (`@diana/contracts`)

- New synced entity `Recipe` (`SyncEntityType: "recipe"`, stored locally alongside `SavedMeal` and `CustomFood`).
- **Two recipe kinds:** `kind: "standard" | "bakers"`.
- **Standard Recipe fields:**
  - `id`, `name`, `notes?`, `kind: "standard"`, `ingredients: RecipeIngredient[]` (each references a food's `per100g` snapshot + `grams` + optional serving label/amount).
  - `servingsCount` (positive number, e.g. `4` or `8`) and `servingLabel` (e.g. `"serving"`, `"slice"`, `"bowl"`, `"piece"`).
  - `cookedWeightGrams?` — optional final cooked/baked weight. When omitted, finished weight equals `sum(ingredient.grams)`. When set, **total batch macros stay constant** while **per-100 g** density adjusts to `batchMacros / cookedWeightGrams * 100` (matching MacroFactor).
- **Nutrition Rollup (exact across all nutrients):**
  - Computes `batchMacros`, `perServingMacros`, and `per100gMacros` for `kcal`, `protein`, `fat`, `carbs`, `fiber`, `sugars`, `saturatedFat`, `salt` (and optional `glycemicIndex` if present).
- **Cooking Scaler (Standard Recipes):**
  - Scale all ingredient weights proportionally by:
    - **Multiplier** (`0.5×`, `1×`, `1.5×`, `2×`, or custom),
    - **Target servings** (e.g. scale a 4-serving recipe to `6` servings),
    - **Target finished weight** (e.g. `1500 g`), or
    - **Anchor ingredient** (e.g. "I have `400 g` of chicken" → scales every other ingredient by `400 / baseGrams`).
  - Scaling for cooking is non-destructive by default, with an optional "Save scaled as default" action.

#### 2. Baker's Mode: Pizza & Bread (`@diana/contracts` + `apps/mobile`)

- **Baker's Formula (`bakersConfig` on `kind: "bakers"`):**
  - **Target sizing:** `unitCount` (e.g. `4` dough balls or `2` loaves), `unitWeightGrams` (e.g. `260 g` per ball), `unitLabel` (`"pizza"`, `"dough ball"`, `"loaf"`), and optional `slicesPerUnit` (e.g. `8` slices per pizza for easy slice logging).
  - **Flour blend (`flours[]`):** one or more flours (linked to foods, e.g. `80% Tipo 00` + `20% Semola`, or `70% Wheat 750` + `30% Rye 2000`) whose baker's percentages sum to **`100%`**.
  - **Dough percentages (relative to total flour = `100%`):**
    - `hydrationPct` (water %, e.g. `65%`)
    - `saltPct` (e.g. `2.8%`)
    - `yeastPct` + `yeastType: "idy" | "ady" | "fresh" | "none"` with live lossless conversion (`1 g IDY = 1.25 g ADY = 3.0 g Fresh Yeast`)
    - Optional `oilPct`, `sugarPct`, and custom dough add-ins (`otherDoughIngredients[]`, each with `%` of total flour and linked food macros)
  - **Preferment (`preferment`):**
    - `type: "none" | "poolish" | "biga" | "levain"`
    - `flourPctOfTotal` — `%` of total flour fermented in the preferment (e.g. `30%` for poolish, `50%` for biga, `20%` for sourdough levain).
    - `hydrationPct` — preferment hydration (defaults: Poolish `100%`, Biga `50%`, Levain `100%`; editable).
    - `yeastSharePct` (for poolish/biga; default `100%` of dough yeast in poolish/biga, or split between preferment and final mix).
    - **Exact Stage Split:** Preferment flour and water are subtracted from the final mix so **total flour = 100%** and **true total hydration** is always exact, and preferment ingredients are never double-counted in calories/macros.
  - **Bake weight loss:** optional `bakeLossPct` (default `12%` pizza, `15%` bread) or manual `cookedWeightGrams` to compute accurate baked per-100 g nutrition.
  - **Optional Toppings (Pizza):**
    - `toppings: RecipeIngredient[]` with `toppingsScope: "per-unit" | "whole-batch"` (default `"per-unit"`, e.g., `80 g` passata + `85 g` mozzarella + `5 g` olive oil per pizza).
    - Changing `unitCount` from `2` to `4` pizzas scales **both** the dough (including poolish/biga split) and the total toppings prep list automatically.
    - Supports logging **Full Pizza (Dough + Toppings)** or **Dough Only** (for prepping plain dough balls and logging custom toppings separately).
- **Scale by Dough Balls or by Available Flour:**
  - Switch between **By balls / loaves** (`4 × 260 g`) and **By total flour** (e.g. `500 g` flour → displays exact resulting ball count or ball weight).
- **Built-in Starter Templates (one-tap editable):**
  - **Neapolitan Pizza (Poolish)** — `4 × 260 g`, `65%` hydration, `30%` poolish (`100%` hydr.), `2.8%` salt, `0.2%` IDY.
  - **Neapolitan Pizza (Direct)** — `4 × 250 g`, `62%` hydration, `2.8%` salt, `0.2%` IDY.
  - **Biga Pizza / Roman Pan** — `2 × 450 g`, `75%` hydration, `50%` biga (`50%` hydr.), `2.5%` salt, `2%` olive oil.
  - **Sourdough Country Bread (Chleb na zakwasie)** — `1 × 900 g`, `75%` hydration, `20%` levain (`100%` hydr.), `2%` salt.
- **Curated Baking Staples (`packages/contracts/src/polishFoods.ts`):**
  - Add missing baking staples so Baker's Mode works out of the box offline: `Mąka pszenna typ 00 (do pizzy)`, `Mąka pszenna typ 550`, `Mąka pszenna typ 750 (chlebowa)`, `Mąka żytnia typ 2000`, `Semolina / Semola`, `Woda` (`0 kcal`), `Sól` (`0 kcal`), `Drożdże suszone instant`, `Drożdże świeże`, `Passata pomidorowa / Pomidory San Marzano`, and `Zakwas chlebowy (100% hydr.)`.

#### 3. Worked Examples

- **Example 1 — Standard Recipe with Cooked Weight & Gram Logging (Chicken & Rice Bowl, 4 servings):**
  - Ingredients: Chicken breast raw `600 g` (`660 kcal, 129.0 g P, 7.8 g F, 0 g C`) + Basmati rice dry `240 g` (`840 kcal, 19.2 g P, 1.4 g F, 187.2 g C`) + Olive oil `20 g` (`177 kcal, 0 g P, 20.0 g F, 0 g C`). Raw weight = `860 g`.
  - User weighs finished pot after cooking: `cookedWeightGrams = 1200 g`.
  - Batch totals: `1677 kcal, 148.2 g P, 29.2 g F, 187.2 g C`.
  - Per serving (`300 g`): `419 kcal, 37.1 g P, 7.3 g F, 46.8 g C`.
  - Per `100 g` cooked: `140 kcal, 12.4 g P, 2.4 g F, 15.6 g C`.
  - User weighs `250 g` onto their plate → logs `349 kcal, 30.9 g P, 6.1 g F, 39.0 g C`.

- **Example 2 — Neapolitan Pizza with 30% Poolish (`4 × 260 g` dough balls):**
  - Formula: Flour `100%` (Tipo 00), Hydration `65%`, Salt `2.8%`, IDY `0.2%` → `totalPct = 168.0%`.
  - Total dough = `4 × 260 g = 1040 g` → Total flour = `1040 / 1.68 = 619.0 g`, Total water = `402.4 g`, Salt = `17.3 g`, IDY = `1.2 g` (or `3.7 g` Fresh Yeast).
  - **Stage 1 — Poolish (`30%` flour, `100%` hydration):**
    - Flour `185.7 g` + Water `185.7 g` + IDY `1.2 g` = **`372.6 g` poolish**.
  - **Stage 2 — Final Dough (Main Mix):**
    - Remaining Flour `433.3 g` + Remaining Water `216.7 g` + Salt `17.3 g` + all `372.6 g` Poolish = **`1040 g` total dough** (`4 × 260 g`).
  - **Nutrition (raw dough + per-pizza toppings):**
    - Tipo 00 flour (`348 kcal, 11.5 g P, 1.0 g F, 72.0 g C / 100 g`) × `619 g` = `2154 kcal` batch → `539 kcal, 17.8 g P, 1.5 g F, 111.4 g C` per dough ball (`229 g` baked at `12%` bake loss).
    - Toppings per pizza (`80 g` passata + `85 g` mozzarella + `5 g` olive oil) = `+ 277 kcal, 16.5 g P, 19.6 g F, 5.4 g C`.
    - **1 full pizza:** `816 kcal, 34.3 g P, 21.1 g F, 116.8 g C` → **`102 kcal` per 1/8 slice**.

#### 4. Mobile UX & Logging Flow (`apps/mobile`)

- **Plan Tab (`PlanScreen`):**
  - Top segmented switch: **`Saved Meals`** | **`Recipes`** (with filter chips `All`, `Standard`, `Pizza & Bread`).
  - `+ New Recipe` action opens a clean choice: **Standard Recipe** or **Pizza / Bread (Baker's Mode)** (with starter templates).
- **Baker's Mode Kitchen & Formula View:**
  ```text
  ┌──────────────────────────────────────────────────────────┐
  │ Neapolitan Pizza (Poolish)          [4 × 260 g = 1040 g] │
  │ Hydration 65% · Salt 2.8% · Poolish 30% · IDY 0.2%       │
  │ ──────────────────────────────────────────────────────── │
  │ [Scale: 4 balls ▾]  [260 g/ball]  [Yeast: IDY ▾]         │
  │                                                          │
  │ STAGE 1 · POOLISH (night before)                 373 g   │
  │   Mąka Tipo 00 (30%)                             186 g   │
  │   Water (100% hydr.)                             186 g   │
  │   Instant Dry Yeast                              1.2 g   │
  │                                                          │
  │ STAGE 2 · FINAL DOUGH                           1040 g   │
  │   Mąka Tipo 00 (remaining 70%)                   433 g   │
  │   Water (remaining)                              217 g   │
  │   Salt (2.8%)                                   17.3 g   │
  │   + All of Stage 1 Poolish                       373 g   │
  │                                                          │
  │ TOPPINGS (×4 pizzas)                                     │
  │   Passata 320 g (80g/ea) · Mozzarella 340 g (85g/ea)     │
  │ ──────────────────────────────────────────────────────── │
  │ Per pizza: 816 kcal · P 34g · F 21g · C 117g             │
  │ [ Log to Food Log ]   [ Edit Formula ]                   │
  └──────────────────────────────────────────────────────────┘
  ```
- **Logging from a Recipe (and from `AddFoodSheet`):**
  - Recipes are searchable in `AddFoodSheet` (with a `Recipe` badge and a `Recipes` quick-filter).
  - Logging supports **servings / pizzas / slices / grams** (live macro preview) and two modes:
    - **Log as single entry** (default — keeps the timeline clean; preserves a snapshot of macros so later recipe edits never mutate history).
    - **Log ingredients separately** (optional Fitatu-style explode into a meal group for per-topping tweaks).
- **Recipe CSV Import & Export (`@diana/contracts` + `apps/mobile`):**
  - Lossless CSV export & import for both Standard and Baker's recipes (reusing Diana's existing cross-platform `csvFileIO` and `CsvActionButtons` used by MacroFactor Food Log CSV), accessible from **Plan → Recipes** and **More & Settings → Data**, plus single-recipe CSV export from `RecipeDetailSheet`.
  - Auto-detects and imports **MacroFactor Recipes CSV** exports (`Recipe Name`, `Total Weight (g)`, `Serving Qty`, pipe-delimited `Ingredients` lines `Name | Serving | X g`, and exact batch `Calories (kcal)`, `Protein (g)`, `Fat (g)`, `Carbs (g)`, `Fiber (g)`, `Sugars (g)`, `Saturated Fat (g)`, `Sodium (mg)` converted to salt) as well as minimal spreadsheet-authored Standard Recipe CSVs.

### What it costs

- New pure recipe & baker's math module (`packages/contracts/src/recipes.ts`) with unit and fast-check property tests (conservation of total flour, true hydration across preferments, and macro conservation across cooked weight & scaling).
- Additive `recipe` entity type in `packages/contracts/src/sync.ts` and local mobile persistence (`recipes` table/collection in SQLite/AsyncStorage) synced via existing record-level sync.
- **Release ordering note:** Adding `"recipe"` to `SyncEntityTypeSchema` requires deploying `apps/api` before shipping mobile builds that push `"recipe"` sync records.
- Curated baking staples added to `packages/contracts/src/polishFoods.ts` (minimal bundle impact, ~11 items).
- No new third-party dependencies or external API calls.

## Requirements

1. **Standard Recipe data & math (`@diana/contracts`):**
   - `Recipe` supports `kind: "standard"` with `name`, optional `notes`, `ingredients[]` (food `per100g` snapshot + `grams`), `servingsCount`, `servingLabel`, and optional `cookedWeightGrams`.
   - `computeRecipeNutrition` computes exact `batchMacros`, `perServingMacros`, and `per100gMacros` across `kcal`, `protein`, `fat`, `carbs`, `fiber`, `sugars`, `saturatedFat`, and `salt`; setting `cookedWeightGrams` preserves `batchMacros` while adjusting `per100gMacros` to `batchMacros / cookedWeightGrams * 100`.
   - `scaleStandardRecipe` scales all ingredient weights proportionally by multiplier, target servings, target weight, or an anchor ingredient's target weight without mutating the source recipe.
2. **Baker's Mode data & math (`@diana/contracts`):**
   - `Recipe` supports `kind: "bakers"` with `unitCount`, `unitWeightGrams`, `unitLabel`, optional `slicesPerUnit`, `flours[]` (percentages summing to `100%`), `hydrationPct`, `saltPct`, `yeastPct`, `yeastType` (`"idy" | "ady" | "fresh" | "none"`), optional `oilPct`, `sugarPct`, `otherDoughIngredients[]`, `preferment` (`"none" | "poolish" | "biga" | "levain"` with `flourPctOfTotal`, `hydrationPct`, `yeastSharePct`), optional `bakeLossPct` / `cookedWeightGrams`, and optional `toppings[]` (`"per-unit" | "whole-batch"`).
   - `computeBakersDough` solves total flour from `unitCount * unitWeightGrams / (totalPct / 100)` (or from a target flour weight), splits Stage 1 (Preferment) and Stage 2 (Final Dough) so `prefermentFlour + finalFlour === totalFlour` and `prefermentWater + finalWater === totalWater`, converts yeast losslessly (`1 g IDY = 1.25 g ADY = 3.0 g Fresh`), and computes nutrition without double-counting preferment flour.
   - Four editable starter templates (`Neapolitan Pizza (Poolish)`, `Neapolitan Pizza (Direct)`, `Biga Pizza / Roman Pan`, `Sourdough Country Bread`) and curated baking staples in `polishFoods.ts` work offline.
3. **Persistence, Engine & Sync (`apps/mobile`, `@diana/contracts`):**
   - `FoodLogState` stores `recipes: Recipe[]` persisted in local SQLite/AsyncStorage and synced via `SyncEntityType: "recipe"` (`syncDiff` and `syncPull`).
   - Logging a recipe supports both **single entry** (immutable macro snapshot) and **explode ingredients** (individual entries in one meal group), plus **Full Pizza (Dough + Toppings)** vs **Dough Only** for Baker's recipes, and never mutates historical `FoodEntry` rows when a recipe is edited later.
4. **Mobile UI (`apps/mobile`):**
   - `PlanScreen` provides a `Saved Meals` | `Recipes` toggle with `All` | `Standard` | `Pizza & Bread` filters and `+ New Recipe` (Standard or Baker's templates).
   - `RecipeDetailSheet` renders Standard scaling (0.5×/1×/1.5×/2× + anchor-ingredient scaling + cooked-weight KPIs) and Baker's Kitchen View (ball stepper, yeast switcher, Direct/Poolish/Biga/Levain toggle, Stage 1 + Stage 2 + Toppings).
   - `EditRecipeSheet` creates/edits both Standard and Baker's recipes with ingredient search from Diana's food catalog.
   - `LogRecipeSheet` logs by servings, slices, or grams in single-entry or explode mode, and `AddFoodSheet` surfaces saved recipes in search results with a `Recipe` badge and quick-filter.
5. **Recipe CSV Import & Export (`@diana/contracts`, `apps/mobile`):**
   - `exportRecipesToCsv` and `parseRecipesCsv` in `@diana/contracts` round-trip both Standard and Baker's recipes (including preferments, flour blends, toppings, cooked weight, and extended nutrients) losslessly and also parse minimal user-authored Standard Recipe CSVs.
   - Users can export all recipes (or a single recipe) to CSV and import recipes from a CSV file with a preview/merge confirmation from **Plan → Recipes** and **More & Settings → Data**.

## Implementation plan

- [x] **Slice 1 — Contracts, baking staples & pure recipe/baker's math**
  - **Files:** `packages/contracts/src/recipes.ts`, `packages/contracts/src/recipes.test.ts`, `packages/contracts/src/recipes.property.test.ts`, `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/sync.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `RecipeSchema`, `StandardRecipe`, `BakersRecipe`, `BakersConfig`, `PrefermentConfig`, `YeastType`, `computeRecipeNutrition`, `scaleStandardRecipe`, `computeBakersDough`, `convertYeastGrams`, `BAKERS_RECIPE_TEMPLATES`, `SyncEntityType` (`"recipe"`).
- [x] **Slice 2 — Mobile store, SQLite/AsyncStorage persistence & sync**
  - **Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogSqliteCore.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
  - **Interfaces:** `FoodLogState.recipes`, `saveRecipe`, `deleteRecipe`, `logRecipe` (single-entry & explode modes), `recipes` SQLite/AsyncStorage persistence, `"recipe"` sync diff & pull.
- [x] **Slice 3 — Recipe Detail, Baker's Kitchen View, Recipe Editor & Plan tab integration**
  - **Files:** `apps/mobile/src/features/recipes/recipeHelpers.ts`, `apps/mobile/src/features/recipes/recipeHelpers.test.ts`, `apps/mobile/src/features/recipes/RecipeDetailSheet.tsx`, `apps/mobile/src/features/recipes/EditRecipeSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - **Interfaces:** `RecipeDetailSheet`, `EditRecipeSheet`, `PlanScreen` (`Saved Meals` | `Recipes` switch, filters, `+ New Recipe` flow).
- [x] **Slice 4 — Log Recipe Sheet & AddFoodSheet search integration**
  - **Files:** `apps/mobile/src/features/recipes/LogRecipeSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - **Interfaces:** `LogRecipeSheet` (Full vs Dough Only, Servings/Slices/Grams, Single vs Explode), `AddFoodSheet` recipe search hits + `Recipes` filter pill.
- [x] **Slice 5 — Recipe CSV Import & Export**
  - **Files:** `packages/contracts/src/recipeCsv.ts`, `packages/contracts/src/recipeCsv.test.ts`, `packages/contracts/src/index.ts`, `apps/mobile/src/features/recipes/RecipeCsvSheet.tsx`, `apps/mobile/src/features/recipes/RecipeDetailSheet.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`, `apps/mobile/src/features/settings/ImportExportCsvCard.tsx`
  - **Interfaces:** `exportRecipesToCsv`, `parseRecipesCsv`, `RECIPE_CSV_HEADERS`, `RecipeCsvParseResult`, `RecipeCsvSheet`.

## Shipped

- Added `RecipeSchema` (`StandardRecipe` and `BakersRecipe`), pure nutrition/yield/scaling math (`computeRecipeNutrition`, `scaleStandardRecipe`, `computeBakersDough`, `convertYeastGrams`, `recipeToFoodItem`), 4 Baker's starter templates, and 11 curated Polish baking staples in `@diana/contracts` with unit and fast-check property tests.
- Added lossless Recipe CSV export/import (`exportRecipesToCsv`, `parseRecipesCsv`) supporting Diana Standard + Baker's CSVs, MacroFactor Recipes CSV auto-detection, and minimal spreadsheet CSVs, with formula-injection neutralization and linear-time parsing.
- Added local-first `recipes` persistence (`foodLogEngine`, `foodLogStore`, `foodLogSqliteCore`), `logRecipe` (single-entry immutable snapshot and Fitatu-style explode mode, Full Pizza vs Dough Only), and backwards-compatible `"recipe"` sync (`syncCaps=recipe` gating on `GET /api/sync/pull` plus automatic one-time `entityType=recipe&sinceSeq=0` catch-up pull on upgraded devices).
- Added mobile UI for **Plan → Recipes**, **RecipeDetailSheet** (Standard batch/anchor scaling + Baker's Kitchen View with live dough ball count, dough ball size, total flour, hydration %, poolish/biga/levain %, and yeast conversion), **EditRecipeSheet**, **LogRecipeSheet**, **RecipeCsvSheet**, **AddFoodSheet** recipe search, and **More & Settings → Data** Recipe CSV access.
