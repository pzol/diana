---
id: 0124-mobile-alcohol-search-apis-db-and-backfill
title: Alcohol display in food search, API alcohol extraction, offline DB coverage, and user log backfill
status: release
build: 59
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, api, contracts, alcohol, food-database, openfoodfacts, fatsecret, sqlite, sync, backfill]
---

# Alcohol display in food search, API alcohol extraction, offline DB coverage, and user log backfill

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Alcohol content is invisible in food search results and meal plates.** Even when a drink already carries `per100g.alcohol` (such as `Piwo IPA / Pale Ale (5,5%)` in Polish staples), `FoodListRow` and the Meal Plate summary in `AddFoodSheet` only render `P / F / C`, forcing users to open each food detail sheet to see ethanol grams.
- **Offline and online food databases drop alcohol for most alcoholic drinks.** Bundled `foods-pl.db` currently populates `alcohol_100g` on only 65 alcoholic products (missing `Defender IPA`, `Heineken`, `Tyskie`, `Lech`, `Guinness`, `Żywiec Porter`, `Desperados`, `Somersby`, `Malibu`, and many others), while FatSecret API mappings ignore alcohol completely and Open Food Facts mappings omit alcohol whenever `nutriments.alcohol_100g` is absent.
- **Historical alcoholic drink logs lack ethanol amounts.** Previously logged and imported alcoholic drinks (including MacroFactor `mf-*` entries like `Ipa`, `Beer`, `Negroni Cocktail`, and `Sambuca`, custom foods, and older OFF entries) have `alcohol: undefined`, leaving historical Dashboard alcohol trends and daily summaries incomplete.

### What

#### 1. Surface alcohol in `AddFoodSheet` search rows and Meal Plate (`apps/mobile`)

- In `FoodListRow`, when `showAlcohol` is enabled and scaled `nutrition.alcohol > 0`, display alcohol inline alongside `P / F / C` using the app's `Alc Xg` convention (e.g. `P 3g · F 0g · C 21g · Alc 21.5g`), styled with the `alcohol` accent token.
- In the `Meal Plate` summary header, append `· Alc Xg` when `showAlcohol` is enabled and `plateTotals.alcohol > 0`.
- Respect the `showAlcohol` preference everywhere so disabling alcohol display continues to hide all alcohol readouts.

```text
Piwo IPA / Pale Ale (5,5%)  [PL]
1 × butelka / puszka (500 ml) (500 g) · 245 kcal
P 3g · F 0g · C 21g · Alc 21.5g
```

#### 2. Shared alcoholic-beverage classifier & ethanol estimator (`@diana/contracts`)

- Add a deterministic pure helper `estimateAlcoholPer100g(...)` in `@diana/contracts` that classifies alcoholic beverages (beer, IPA/APA/stout/porter, radler/shandy, cider/seltzer, wine/prosecco/champagne, cocktails like negroni/mojito/margarita/spritz, liqueurs like sambuca/baileys/aperol/malibu, spirits, and major breweries/brands) while excluding condiments, vinegars, sweets, berries, snacks, and non-alcoholic food items:
  - Explicit non-alcoholic beverages (`0%`, `bezalkoholowe`, `non-alcoholic`, `alcohol-free`, `zero`, `free!`) return `0`.
  - Explicit ABV% in the product name returns `abvToAlcoholGramsPer100ml(abv)` (`roundMacro(abv * 0.789)`), bounded by drink-class ceiling.
  - Otherwise derives ethanol from the Atwater residual `(kcal - (4 * protein + 9 * fat + 4 * carbs)) / 7` when residual energy is at least `10 kcal/100 g` (accounting for missing beer carbs when `P = F = C = 0`), clamped to the drink-class ceiling.
- Worked examples:
  - `Defender IPA` (Brooklyn Brewery, per 100 g: `46 kcal, P 0.4, F 0.1, C 3.6`): residual `29.1 kcal` → `29.1 / 7 = 4.2 g/100 g` (`13.9 g` per 330 g bottle).
  - `Negroni Cocktail` (300 g: `567 kcal, P 0, F 0, C 36` → per 100 g: `189 kcal, C 12`): residual `141 kcal/100 g` → `20.1 g/100 g` (`60.3 g` per 300 g cocktail).
  - `Beer` (350 g: `151 kcal, P 2, F 0, C 12` → per 100 g: `43.1 kcal, P 0.57, C 3.43`): residual `27.1 kcal/100 g` → `3.9 g/100 g` (`13.6 g` per 350 g glass).
  - `Łomża piwo bezalkoholowe` (`0%`): `0 g/100 g`.

#### 3. Extract alcohol across online food APIs (`@diana/contracts`, `apps/api`)

- **Open Food Facts (`packages/contracts/src/offSearch.ts`):**
  - Read `nutriments["alcohol_100g"]` with fallback to `nutriments["alcohol"]` (converting `% vol` via `abvToAlcoholGramsPer100ml`, or preserving grams directly if `nutriments["alcohol_unit"] === "g"`).
  - When OFF omits alcohol fields on a recognized alcoholic beverage (such as `Defender IPA`), fall back to `estimateAlcoholPer100g` so API results include accurate ethanol grams.
- **FatSecret (`packages/contracts/src/fatSecret.ts`):**
  - Parse `serving.alcohol` if returned by FatSecret and scale to `per100g.alcohol`.
  - When FatSecret omits `alcohol` on a recognized alcoholic beverage, fall back to `estimateAlcoholPer100g`.
- Audit `packages/contracts/src/polishFoods.ts` to ensure every alcoholic staple has accurate `alcohol` values.

#### 4. Expand offline SQLite alcohol coverage (`apps/api`, `apps/mobile`)

- Update `apps/api/scripts/backfill-off-alcohol.py` so IPA/APA/stout/porter/cocktails/liqueurs/ciders/wines/spirits and major brewery/drink brands (`Heineken`, `Tyskie`, `Lech`, `Żywiec`, `Warka`, `Okocim`, `Łomża`, `Żubr`, `Harnaś`, `Carlsberg`, `Desperados`, `Somersby`, `Guinness`, `Kozel`, `Redd's`, `Jack Daniel's`, `Bacardi`, `Malibu`, `Browar`/`Brewery`, `Kompania Piwowarska`, etc.) are classified even when OFF `category` is `NULL`, without false-positiving non-alcoholic foods.
- Run the backfill on `apps/api/data/openfoodfacts-pl.sqlite`, re-export `apps/mobile/assets/data/foods-pl.db` via `scripts/export-web-sqlite.mjs`, and bump `DB_NAME` in `apps/mobile/src/lib/localSqliteFoods.ts` so upgrading mobile installs refresh their bundled database.

#### 5. Backfill missing alcohol in user logs (`apps/api`)

- Extend `backfillExtendedNutrients` in `apps/api/src/lib/nutrientBackfill.ts` so that after attempting Polish staples, local SQLite, and optional remote OFF lookups:
  - Any `food_entry`, `saved_meal.items[]`, or `custom_food` that is a recognized alcoholic beverage and still has `alcohol === undefined` gets its `alcohol` populated via `estimateAlcoholPer100g` (scaled by `totalGrams / 100` for entries/saved meal items, or per 100 g for custom foods).
  - Never overwrites an existing `alcohol` value (including `0`).
  - Uses existing monotonic `server_seq` + `client_updated_at + 1ms` stamping so connected mobile clients automatically pull the backfilled alcohol amounts on next sync.
- Run a dry-run review and apply the backfill against the live user sync database so existing user logs receive missing alcohol amounts.

### What it costs

- Minimal bundle impact: one small pure helper module in `@diana/contracts` and refreshed `foods-pl.db` (~same ~5 MB size).
- No database schema migrations, no sync protocol changes, and zero additional upstream API calls (estimation is pure local math on already-fetched nutrition fields).
- Running the live sync DB backfill advances `server_seq` only on modified alcoholic records and is idempotent.

## Requirements

- **Search & Meal Plate display (`apps/mobile`):**
  - `FoodListRow` in `AddFoodSheet.tsx` renders `· Alc Xg` (colored with the `alcohol` token) inline on the macro line whenever `showAlcohol` is enabled and scaled `nutrition.alcohol > 0`, and omits it when `showAlcohol` is false or alcohol is `0`/absent.
  - The `Meal Plate` summary line in `AddFoodSheet.tsx` appends `· Alc Xg` when `showAlcohol` is enabled and `plateTotals.alcohol > 0`.
- **Shared alcohol classifier & estimator (`@diana/contracts`):**
  - Export `estimateAlcoholPer100g(input)` from `@diana/contracts` covering beer, IPA/APA/stout/porter, radler/shandy, cider/seltzer, wine/prosecco/champagne, cocktails, liqueurs, spirits, and major breweries/brands while excluding condiments, vinegars, sweets, berries, snacks, and non-alcoholic foods.
  - Explicit non-alcoholic beverages (`0%`, `bezalkoholowe`, `non-alcoholic`, `alcohol-free`, `zero`, `free!`) return `0`.
  - Explicit ABV% in product name returns `abvToAlcoholGramsPer100ml(abv)` bounded by drink-class ceiling.
  - Otherwise derives `(kcal - (4 * protein + 9 * fat + 4 * carbs)) / 7` when residual kcal `>= 10 kcal/100 g` (subtracting `14 kcal` estimated beer carbs when `P = F = C = 0` on beers/radlers), clamped to drink-class ceiling.
- **API alcohol extraction (`@diana/contracts`):**
  - `mapOffProductToFoodItem` reads `nutriments["alcohol_100g"] ?? nutriments["alcohol"]` (treating unit `"g"` as grams/100 g and `% vol`/omitted as ABV converted via `abvToAlcoholGramsPer100ml`), and falls back to `estimateAlcoholPer100g` when OFF omits alcohol on a recognized alcoholic drink.
  - `mapFatSecretFoodToFoodItem` parses `serving.alcohol` when present (scaled to per-100 g) and falls back to `estimateAlcoholPer100g` when FatSecret omits alcohol on a recognized alcoholic drink.
  - All alcoholic beverages in `POLISH_FOOD_STAPLES` have accurate `alcohol` values.
- **Offline SQLite database (`apps/api`, `apps/mobile`):**
  - `apps/api/scripts/backfill-off-alcohol.py` classifies IPAs, stouts, porters, cocktails, liqueurs, ciders, wines, spirits, and major breweries/brands even when `category` is `NULL`, without false-positiving non-alcoholic foods.
  - Rebuilt `apps/mobile/assets/data/foods-pl.db` populates `alcohol_100g` across these drinks and `apps/mobile/src/lib/localSqliteFoods.ts` bumps `DB_NAME` to `diana-foods-pl-b58.db`.
- **User log backfill (`apps/api`):**
  - `backfillExtendedNutrients` fills missing `alcohol` on recognized alcoholic `food_entry`, `saved_meal.items[]`, and `custom_food` records using `estimateAlcoholPer100g` (scaled by `totalGrams / 100` for entries/items) when staples/SQLite/remote OFF did not already populate it.
  - Never overwrites existing `alcohol` values (including `0`) and preserves existing `server_seq` + `client_updated_at + 1ms` resync stamping and idempotency.

## Implementation plan

- [x] **Slice 1: Shared alcohol estimator and OFF/FatSecret API extraction**
  - **Files:** `packages/contracts/src/alcoholEstimation.ts`, `packages/contracts/src/alcoholEstimation.test.ts`, `packages/contracts/src/offSearch.ts`, `packages/contracts/src/offSearch.test.ts`, `packages/contracts/src/fatSecret.ts`, `packages/contracts/src/fatSecret.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** Export `estimateAlcoholPer100g(input)` from `@diana/contracts`; wire explicit + fallback alcohol extraction into `mapOffProductToFoodItem` and `mapFatSecretFoodToFoodItem`; audit `POLISH_FOOD_STAPLES`.
- [x] **Slice 2: Show alcohol in `AddFoodSheet` search rows and Meal Plate**
  - **Files:** `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.test.ts` (or existing mobile entry test)
  - **Interfaces:** Pass `showAlcohol` to `FoodListRow`, render `Alc Xg` inline with `alcohol` color when `showAlcohol && (nutrition.alcohol ?? 0) > 0`, and append `Alc Xg` on the Meal Plate totals line when `showAlcohol && (plateTotals.alcohol ?? 0) > 0`.
- [x] **Slice 3: Expand offline SQLite alcohol backfill and rebuild bundled `foods-pl.db`**
  - **Files:** `apps/api/scripts/backfill-off-alcohol.py`, `apps/mobile/assets/data/foods-pl.db`, `apps/mobile/src/lib/localSqliteFoods.ts`
  - **Interfaces:** Expand drink/brewery classification in `backfill-off-alcohol.py`, run against `openfoodfacts-pl.sqlite`, export `apps/mobile/assets/data/foods-pl.db` via `scripts/export-web-sqlite.mjs`, and bump `DB_NAME` to `diana-foods-pl-b58.db`.
- [x] **Slice 4: Extend user-log nutrient backfill with alcoholic drink estimation**
  - **Files:** `apps/api/src/lib/nutrientBackfill.ts`, `apps/api/src/lib/nutrientBackfill.test.ts`
  - **Interfaces:** Add `"alcoholEstimate"` source (or fallback estimation step) in `backfillExtendedNutrients` for `food_entry`, `saved_meal.items[]`, and `custom_food` when `alcohol === undefined`, with Vitest coverage for MacroFactor `mf-*` drinks, non-alcoholic exclusions, non-destructive preservation of `0`/existing values, and idempotency.

## Shipped

- Added `formatCompactAlcohol` in `apps/mobile/src/features/shared/extendedNutrientsHelpers.ts` (with unit tests) and rendered `Alc Xg` via `InlineAlcoholReadout` across `FoodListRow`, recipes, frequent bundles, and the `Meal Plate` summary in `apps/mobile/src/features/entry/AddFoodSheet.tsx` whenever `showAlcohol` is enabled and alcohol is positive.
- Implemented `estimateAlcoholPer100g` in `packages/contracts/src/alcoholEstimation.ts` (with unit tests in `alcoholEstimation.test.ts`) featuring liquid macro sanity guards, explicit ABV% and non-alcoholic (`0%`, `0,00%`, `bezalkoholowe`, `virgin`) detection, guards against `5,0%`/`12.0%`, `0% cukru`/`0% sugar`, `Zero Sugar` spirit RTDs, and solid-food false positives, and wired explicit + fallback alcohol extraction into both `packages/contracts/src/offSearch.ts` (`alcohol_100g ?? alcohol`, `alcohol_unit: "g"`) and `packages/contracts/src/fatSecret.ts` (`serving.alcohol`).
- Expanded `apps/api/scripts/backfill-off-alcohol.py` to cover IPAs, stouts, porters, cocktails, liqueurs, wines, ciders, spirits, and major breweries/brands even when `category` is `NULL`, rebuilt `apps/mobile/assets/data/foods-pl.db` (223 rows populated: 104 alcoholic `> 0`, 119 explicit `0%`, 0 diffs against script), and bumped `DB_NAME` to `diana-foods-pl-b58.db` in `apps/mobile/src/lib/localSqliteFoods.ts`.
- Extended `backfillExtendedNutrients` in `apps/api/src/lib/nutrientBackfill.ts` (with Vitest coverage in `nutrientBackfill.test.ts`) to estimate missing `alcohol` on alcoholic `food_entry`, `saved_meal.items[]`, and `custom_food` records via `"alcoholEstimate"` while skipping `quick-add` placeholder weights, preserving existing `0`/positive values, and maintaining monotonic `server_seq` + `client_updated_at + 1ms` resync stamping.
