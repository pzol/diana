---
id: 0147-mobile-polish-common-fruits-staples
title: Expand Polish food staples with common fresh fruits
status: release
build: 65
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, api, contracts, food-database, polish]
---

# Expand Polish food staples with common fresh fruits

ADRs: [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Everyday Polish fruits are missing from bundled staples.** `POLISH_FOOD_STAPLES` currently has only 10 fruits (`banan`, `jablko`, `pomarancza`, `mandarynka`, `pomelo`, `borowki`, `truskawki`, `maliny`, `winogrona`, `awokado`). Searching for common raw fruits like `ananas`, `gruszka`, `kiwi`, `mango`, `arbuz`, or `śliwka` falls back to noisy branded Open Food Facts items (canned fruit in syrup, yogurts, juices) or returns nothing offline.
- **Downstream contracts already assume these fruits exist, but visuals collapse onto generic citrus.** `glycemicIndex.ts`, `shoppingList.ts`, `foodGraph.ts`, and `healthProfiles.ts` already define GI rules, aisle classification, and fruit-group patterns for these fruits, yet `apps/mobile/assets/food-concepts/` only has 6 fruit images (`apple`, `avocado`, `banana`, `berries`, `citrus`, `grapes`), causing pineapple, mango, kiwi, watermelon, melon, peach, plum, cherries, pomegranate, grapefruit, and pomelo to show an orange (`citrus.webp`).
- **Household Polish servings and full nutrients are needed for fast logging.** Users logging raw fruit expect one-tap portions like *sztuka*, *plaster*, *połowa*, or *garść* with realistic edible-weight grams and complete extended nutrients (fiber, sugars, GI) rather than typing raw gram weights for every fruit.

### What

Add **20 common fresh fruits** to `POLISH_FOOD_STAPLES` in `packages/contracts/src/polishFoods.ts` under category `Owoce i warzywa` (NOVA 1 unprocessed, complete USDA/IŻŻ per-100 g edible-portion macros, **fiber**, sugars, satFat, salt, GI, Polish & English aliases, and practical Polish household servings), verify existing `pomelo` (`id: "pomelo"`), and add **13 specialised per-fruit 256×256 `.webp` concept images** wired through `foodGraph.ts` and `foodConceptAssets.ts`.

1. **Tropical & citrus (7 new + existing `pomelo` verified):**
   - `ananas` — Ananas (świeży, bez skórki) — *plaster* (80 g), *szklanka (kostka)* (165 g), default `g` / 150 g → image `pineapple`
   - `mango` — Mango (miąższ) — *połowa* (100 g), *sztuka* (200 g), default `szt` / 1 → image `mango`
   - `kiwi` — Kiwi (bez skórki) — *sztuka* (75 g), default `szt` / 1 → image `kiwi`
   - `grejpfrut` — Grejpfrut (miąższ) — *połowa* (125 g), *sztuka* (250 g), default `pol` / 1 → image `grapefruit`
   - `cytryna` — Cytryna (miąższ) — *plaster* (15 g), *łyżka soku* (15 g), *sztuka* (60 g), default `plaster` / 1 → image `lemon_lime`
   - `limonka` — Limonka — *połowa* (30 g), *sztuka* (60 g), default `pol` / 1 → image `lemon_lime`
   - `granat` — Granat (pestki) — *połowa* (75 g), *sztuka* (150 g), default `g` / 100 g → image `pomegranate`
   - `pomelo` — *Already present* (`Pomelo (miąższ)`, *połowa* 300 g / *sztuka* 600 g); keep intact, verify search/macros/aliases, and assign dedicated image `pomelo`.
2. **Melons (2 new):**
   - `arbuz` — Arbuz (bez skórki) — *plaster* (200 g), default `g` / 200 g → image `watermelon`
   - `melon` — Melon (bez skórki) — *plaster* (150 g), default `g` / 150 g → image `melon`
3. **Pome & stone fruit (7 new):**
   - `gruszka` — Gruszka — *sztuka* (180 g), default `szt` / 1 → image `pear`
   - `brzoskwinia` — Brzoskwinia — *sztuka* (150 g), default `szt` / 1 → image `peach`
   - `nektarynka` — Nektarynka — *sztuka* (140 g), default `szt` / 1 → image `peach`
   - `sliwka` — Śliwka — *sztuka* (45 g), default `szt` / 3 → image `plum`
   - `morela` — Morela — *sztuka* (35 g), default `szt` / 3 → image `peach`
   - `czeresnie` — Czereśnie (bez pestek) — *garść* (75 g), default `g` / 150 g → image `cherries`
   - `wisnie` — Wiśnie (bez pestek) — *garść* (75 g), default `g` / 150 g → image `cherries`
4. **Berries (4 new):**
   - `jezyny` — Jeżyny — *garść* (50 g), default `g` / 100 g → image `berries` (existing)
   - `porzeczki` — Porzeczki (czarne / czerwone) — *garść* (50 g), default `g` / 100 g → image `berries` (existing)
   - `agrest` — Agrest — *garść* (50 g), default `g` / 100 g → image `berries` (existing)
   - `jagody` — Jagody leśne (czarne jagody) — *garść* (50 g), default `g` / 100 g → image `berries` (existing)
5. **Specialised per-fruit concept images & food-graph wiring:**
   - Generate **13 new 256×256 `.webp` concept images** in `apps/mobile/assets/food-concepts/` matching the existing studio-lit food-concept visual style: `pineapple.webp`, `mango.webp`, `kiwi.webp`, `watermelon.webp`, `melon.webp`, `pear.webp`, `peach.webp`, `plum.webp`, `cherries.webp`, `pomegranate.webp`, `grapefruit.webp`, `lemon_lime.webp`, and `pomelo.webp`.
   - Extend `FOOD_CONCEPT_IMAGE_KEYS`, `BUNDLED_FOOD_CONCEPTS`, `STAPLE_CONCEPT_BY_FOOD_ID`, and keyword patterns in `packages/contracts/src/foodGraph.ts` so both the new bundled staples and matching Open Food Facts / custom fruit names resolve to their specialised image key (preserving existing pairing edges and Nutri-Score booster behavior).
   - Register all 13 new assets and emoji/tone fallbacks in `apps/mobile/src/lib/foodConceptAssets.ts` and `apps/mobile/src/lib/foodConceptAssetsCore.ts`.
6. **Search & contract consistency:**
   - Every new staple carries diacritic-insensitive Polish singular/plural forms and English aliases (e.g. `ananas` → `["pineapple", "ananas świeży"]`, `sliwka` → `["plum", "śliwki", "węgierka"]`) so both Polish and English searches return the fresh staple immediately offline and via the API.
   - All entries satisfy existing `@diana/contracts` validation invariants (unique IDs, `sugars <= carbs`, `satFat <= fat`, valid `defaultServingId`, NOVA 1, accurate fiber & GI, and `healthProfiles` metadata).

### What it costs

Low asset cost: adds 20 static records (~3 KB uncompressed) to `POLISH_FOOD_STAPLES` in `@diana/contracts` and 13 bundled 256×256 `.webp` images (~55 KB total) to `apps/mobile/assets/food-concepts/`. No schema migrations, API endpoint changes, or native rebuilds.

## Requirements

- `POLISH_FOOD_STAPLES` in `packages/contracts/src/polishFoods.ts` includes all 20 new common fresh fruits (`ananas`, `mango`, `kiwi`, `grejpfrut`, `cytryna`, `limonka`, `granat`, `arbuz`, `melon`, `gruszka`, `brzoskwinia`, `nektarynka`, `sliwka`, `morela`, `czeresnie`, `wisnie`, `jezyny`, `porzeczki`, `agrest`, `jagody`) under category `Owoce i warzywa`, alongside verified existing `pomelo` (`pl-pomelo`).
- Every new fruit staple passes `FoodItemSchema`, has unique `pl-<id>`, NOVA 1, realistic USDA/IŻŻ per-100 g `kcal`, `protein`, `fat`, `carbs`, `fiber`, `sugars`, `saturatedFat`, `salt`, integer `glycemicIndex` in `1..100`, practical Polish household servings with valid `defaultServingId`, and Polish/English aliases matching diacritic-insensitive search via `searchFoodsLocally`.
- 13 new 256×256 `.webp` concept images (`pineapple.webp`, `mango.webp`, `kiwi.webp`, `watermelon.webp`, `melon.webp`, `pear.webp`, `peach.webp`, `plum.webp`, `cherries.webp`, `pomegranate.webp`, `grapefruit.webp`, `lemon_lime.webp`, `pomelo.webp`) exist in `apps/mobile/assets/food-concepts/`, matching the existing minimalist studio cream-bowl style and each > 500 bytes.
- `FOOD_CONCEPT_IMAGE_KEYS`, `BUNDLED_FOOD_CONCEPTS`, `STAPLE_CONCEPT_BY_FOOD_ID`, and keyword rules in `packages/contracts/src/foodGraph.ts` map all 20 new fruit staples, `pl-pomelo`, and matching Polish/English fruit names to their specialised image keys while keeping existing pairing edges and Nutri-Score booster behavior intact.
- `apps/mobile/src/lib/foodConceptAssets.ts` and `apps/mobile/src/lib/foodConceptAssetsCore.ts` register all 13 new bundled `.webp` assets and fallback emoji/tone entries so `foodConceptAssets.test.ts` and `@diana/contracts` + `@diana/mobile` typechecks pass.

## Implementation plan

- [x] **Slice 1 — Polish fruit staples catalog & tests.** Add the 20 new common fresh fruits (with complete macros, fiber, sugars, GI, servings, and Polish/English aliases) to `POLISH_FOOD_STAPLES` and verify existing `pomelo`.
  - Files: `packages/contracts/src/polishFoods.ts`, `packages/contracts/src/polishFoods.test.ts`
  - Interfaces: `POLISH_FOOD_STAPLES`, `searchFoodsLocally`
- [x] **Slice 2 — Specialised 256×256 `.webp` fruit concept images.** Generate and optimize 13 studio cream-bowl `.webp` images (`pineapple`, `mango`, `kiwi`, `watermelon`, `melon`, `pear`, `peach`, `plum`, `cherries`, `pomegranate`, `grapefruit`, `lemon_lime`, `pomelo`) into `apps/mobile/assets/food-concepts/`.
  - Files: `apps/mobile/assets/food-concepts/{pineapple,mango,kiwi,watermelon,melon,pear,peach,plum,cherries,pomegranate,grapefruit,lemon_lime,pomelo}.webp`
  - Interfaces: static bundled WebP assets consumed by `foodConceptAssets.ts`
- [x] **Slice 3 — Food graph concepts, mobile asset wiring, and tests.** Add the 13 new image keys, fruit concepts, staple mappings, and keyword matchers in `foodGraph.ts`; wire `BUNDLED_CONCEPT_IMAGES` and `FOOD_CONCEPT_FALLBACK_VISUALS` in mobile; add unit tests in contracts and mobile.
  - Files: `packages/contracts/src/foodGraph.ts`, `packages/contracts/src/foodGraph.test.ts`, `apps/mobile/src/lib/foodConceptAssets.ts`, `apps/mobile/src/lib/foodConceptAssetsCore.ts`, `apps/mobile/src/lib/foodConceptAssets.test.ts`
  - Interfaces: `FOOD_CONCEPT_IMAGE_KEYS`, `BUNDLED_FOOD_CONCEPTS`, `resolveFoodConceptId`, `resolveFoodConceptImageKeyForFood`, `getFoodConceptImageForFood`

## Shipped

- Added 20 common fresh Polish fruit staples (`ananas`, `mango`, `kiwi`, `grejpfrut`, `cytryna`, `limonka`, `granat`, `arbuz`, `melon`, `gruszka`, `brzoskwinia`, `nektarynka`, `sliwka`, `morela`, `czeresnie`, `wisnie`, `jezyny`, `porzeczki`, `agrest`, `jagody`) alongside verified existing `pomelo` (`pl-pomelo`) in `packages/contracts/src/polishFoods.ts`, complete with NOVA 1 classification, USDA/IŻŻ per-100 g macros, fiber, sugars, GI, Polish household servings, and Polish/English singular & plural aliases.
- Bundled 13 specialised studio-lit `256×256` WebP concept tiles (`pineapple`, `mango`, `kiwi`, `watermelon`, `melon`, `pear`, `peach`, `plum`, `cherries`, `pomegranate`, `grapefruit`, `lemon_lime`, `pomelo`) in `apps/mobile/assets/food-concepts/` (~52 KB total) and wired them through `packages/contracts/src/foodGraph.ts`, `apps/mobile/src/lib/foodConceptAssets.ts`, and `apps/mobile/src/lib/foodConceptAssetsCore.ts`.
- Added `IS_A` hierarchy edges from `fruit.apple` and all 13 new fruit concepts to `fruit.apple_citrus` so pairing and Nutri-Score booster suggestions work in both directions, refined alias-token search ranking in `packages/contracts/src/polishText.ts` (`"apple"` ranks `pl-jablko` first), and added missing produce aisle keywords in `packages/contracts/src/shoppingList.ts`.
