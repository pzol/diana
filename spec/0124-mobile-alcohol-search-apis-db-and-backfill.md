---
id: 0124-mobile-alcohol-search-apis-db-and-backfill
title: Alcohol display in food search, API alcohol extraction, offline DB coverage, and user log backfill
status: spec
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

<!-- Filled in during Stage 2 (build) before writing code. -->

## Implementation plan

<!-- Filled in during Stage 2 (build) before writing code. -->

## Shipped

<!-- Filled in during Stage 4 (built / WRAPUP). -->
