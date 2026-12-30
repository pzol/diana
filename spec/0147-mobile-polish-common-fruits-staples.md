---
id: 0147-mobile-polish-common-fruits-staples
title: Expand Polish food staples with common fresh fruits
status: spec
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
- **Downstream contracts already assume these fruits exist.** `glycemicIndex.ts`, `shoppingList.ts`, `foodGraph.ts`, and `healthProfiles.ts` already define GI rules, aisle classification, and fruit-group patterns for `ananas`, `arbuz`, `melon`, `mango`, `kiwi`, `grejpfrut`, `gruszka`, `brzoskwinia`, `nektarynka`, `śliwka`, `morela`, `czereśnie`, `wiśnie`, `jeżyny`, `porzeczki`, `agrest`, and `jagody`, yet the bundled staple catalog itself lacks them.
- **Household Polish servings are needed for fast logging.** Users logging raw fruit expect one-tap portions like *sztuka*, *plaster*, *połowa*, or *garść* with realistic edible-weight grams and complete extended nutrients (fiber, sugars, GI) rather than typing raw gram weights for every fruit.

### What

Add **20 common fresh fruits** to `POLISH_FOOD_STAPLES` in `packages/contracts/src/polishFoods.ts` under category `Owoce i warzywa` (NOVA 1 unprocessed, complete USDA/IŻŻ per-100 g edible-portion macros, fiber, sugars, satFat, salt, GI, Polish & English aliases, and practical Polish household servings), and verify existing `pomelo` (`id: "pomelo"`, already in `POLISH_FOOD_STAPLES`) alongside them so all **30 common fruits** are covered consistently.

1. **Tropical & citrus (7 new + existing `pomelo` verified):**
   - `ananas` — Ananas (świeży, bez skórki) — *plaster* (80 g), *szklanka (kostka)* (165 g), default `g` / 150 g
   - `mango` — Mango (miąższ) — *połowa* (100 g), *sztuka* (200 g), default `szt` / 1
   - `kiwi` — Kiwi (bez skórki) — *sztuka* (75 g), default `szt` / 1
   - `grejpfrut` — Grejpfrut (miąższ) — *połowa* (125 g), *sztuka* (250 g), default `pol` / 1
   - `cytryna` — Cytryna (miąższ / sok) — *plaster* (15 g), *łyżka soku* (15 g), *sztuka* (60 g), default `plaster` / 1
   - `limonka` — Limonka — *połowa* (30 g), *sztuka* (60 g), default `pol` / 1
   - `granat` — Granat (pestki) — *połowa* (75 g), *sztuka* (150 g), default `g` / 100 g
   - `pomelo` — *Already present* (`Pomelo (miąższ)`, *połowa* 300 g / *sztuka* 600 g); keep intact and verify search/macros/aliases.
2. **Melons (2 new):**
   - `arbuz` — Arbuz (bez skórki) — *plaster* (200 g), default `g` / 200 g
   - `melon` — Melon (kantalupa / miodowy, bez skórki) — *plaster* (150 g), default `g` / 150 g
3. **Pome & stone fruit (7 new):**
   - `gruszka` — Gruszka — *sztuka* (180 g), default `szt` / 1
   - `brzoskwinia` — Brzoskwinia — *sztuka* (150 g), default `szt` / 1
   - `nektarynka` — Nektarynka — *sztuka* (140 g), default `szt` / 1
   - `sliwka` — Śliwka — *sztuka* (45 g), default `szt` / 3
   - `morela` — Morela — *sztuka* (35 g), default `szt` / 3
   - `czeresnie` — Czereśnie (bez pestek) — *garść* (75 g), default `g` / 150 g
   - `wisnie` — Wiśnie (bez pestek) — *garść* (75 g), default `g` / 150 g
4. **Berries (4 new):**
   - `jezyny` — Jeżyny — *garść* (50 g), default `g` / 100 g
   - `porzeczki` — Porzeczki (czarne / czerwone) — *garść* (50 g), default `g` / 100 g
   - `agrest` — Agrest — *garść* (50 g), default `g` / 100 g
   - `jagody` — Jagody leśne (czarne jagody) — *garść* (50 g), default `g` / 100 g
5. **Search & contract consistency:**
   - Every new staple carries diacritic-insensitive Polish singular/plural forms and English aliases (e.g. `ananas` → `["pineapple", "ananas świeży"]`, `sliwka` → `["plum", "śliwki", "węgierka"]`) so both Polish and English searches return the fresh staple immediately offline and via the API.
   - All entries satisfy existing `@diana/contracts` validation invariants (unique IDs, `sugars <= carbs`, `satFat <= fat`, valid `defaultServingId`, NOVA 1, accurate GI, and `healthProfiles` metadata).

### What it costs

No material cost. Adds 20 static records (~3 KB uncompressed) to the bundled `POLISH_FOOD_STAPLES` array in `@diana/contracts`; no schema migrations, API endpoint changes, or native rebuilds.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled when moving to Stage 4 (`built`)._
