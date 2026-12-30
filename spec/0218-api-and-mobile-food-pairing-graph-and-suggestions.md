---
id: 0218-api-and-mobile-food-pairing-graph-and-suggestions
title: Food ontology graph, personal co-logging pairings, and Nutri-Score booster cards
status: release
build: 65
created: 2026-12-29
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, food-database, food-graph, nutri-score, add-food, sqlite, turso, ux]
---

# Food ontology graph, personal co-logging pairings, and Nutri-Score booster cards

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0128-mobile-meal-health-profiles-and-allergens.md](./0128-mobile-meal-health-profiles-and-allergens.md), [0141-mobile-add-food-portion-sheet-compact-tabs.md](./0141-mobile-add-food-portion-sheet-compact-tabs.md), [0211-api-and-mobile-curated-food-sql-overlay.md](./0211-api-and-mobile-curated-food-sql-overlay.md)

## Brief

### Why

- **Logging multi-item meals takes repetitive back-and-forth searching.** When a user selects a food they eat regularly (such as chicken breast), they have to add it, return to search, find rice, add it, return to search, and find a vegetable — even though their own history already shows what they pair together.
- **Meal Nutri-Score is reactive rather than actionable during logging.** Users only see a meal's Nutri-Score (e.g. `C` for chicken breast + white rice) after staging or logging the meal, with no in-flow suggestions for culinary-compatible foods that would lift the score.
- **Diana has no food ontology or relationship graph.** Foods across `POLISH_FOOD_STAPLES`, `curated_foods`, Open Food Facts, FatSecret, and custom foods are flat records with no shared concept taxonomy or pairing relationships, making smart meal completion and healthier-pairing suggestions impossible.

### What

Introduce a **three-layer Food Ontology & Pairing Graph** (bundled in `@diana/contracts`, persisted/overlaid in `apps/api` libSQL/Turso, and augmented by an on-device personal co-logging graph) paired with a **2-column quick-add card grid** in `AddFoodSheet` (both inside the selected-food detail view and inside the Meal Plate drawer) and a cohesive set of bundled concept food illustrations.

#### 1. Three-Layer Food Ontology & Graph (`packages/contracts` + `apps/api`)

```text
Layer 1 — Food Concept Taxonomy (`food_concepts`)
  ~60+ canonical culinary concepts (e.g. `poultry.lean`, `grain.rice`,
  `grain.buckwheat`, `veg.cruciferous`, `veg.leafy`, `fat.olive_oil`,
  `dairy.yogurt`, `fruit.berries`, `legume.beans`, `bread.wholegrain`)
  with: `mealRole`, `flavorProfile` (`savory` | `sweet` | `neutral`),
  `representativeFoodId` (from `POLISH_FOOD_STAPLES`), `typicalPortionGrams`,
  and `imageKey`.
    • All 156 `POLISH_FOOD_STAPLES` map explicitly to a `conceptId`.
    • Open Food Facts, FatSecret, curated, and custom foods resolve to a
      `conceptId` via deterministic Polish/English keyword + category rules.

Layer 2 — Curated Food Graph (`food_graph_edges`)
  Typed weighted edges between concepts:
    • `PAIRS_WITH`     (culinary affinity, weight 0..1, e.g. poultry.lean → grain.rice)
    • `SUBSTITUTE_FOR` (comparable swap, e.g. grain.rice_white → grain.buckwheat)
    • `IS_A`           (taxonomy parent so specific concepts inherit parent edges)
  Bundled in `@diana/contracts` for 100% offline zero-latency use, plus persistent
  `food_concepts` and `food_graph_edges` tables in `apps/api` (libSQL/Turso)
  exposed via `ETag`-cached `GET /api/foods/graph` and synced/cached on mobile
  following the same overlay pattern as `curated_foods` (spec `0211`).

Layer 3 — Personal Co-Occurrence Graph (On-Device)
  Derived locally from `FoodEntry[]` by grouping entries logged on the same
  `date` within the same meal/hour window (±1 hour or shared meal slot).
  Tracks co-occurrence count, recency decay, and the user's most frequent
  serving/amount for each companion food.
```

#### 2. Live Pairing & Nutri-Score Booster Engine (`packages/contracts`)

Given a **context plate** (either `[selectedFood]` in the food detail view, or the full staged `plate` in the Meal Plate drawer), the pure suggestion engine produces two non-overlapping ranked lists:

1. **`Often logged with` (Personal History, up to 4 cards):**
   - Foods frequently co-logged with any item on the context plate (excluding foods already on the plate).
   - Ranked by `coCount * recencyWeight`, pre-filled with the user's usual serving & amount, labeled e.g. `8× together`.
2. **`Boost Nutri-Score` (Graph + Live Simulation, up to 4 cards):**
   - Resolves the context plate's `conceptId`s, traverses `PAIRS_WITH` neighbors (respecting `flavorProfile` so sweet items never pair with savory mains), and maps each neighbor concept to its best local food (preferring the user's recent/custom food in that concept, otherwise its `representativeFoodId` staple).
   - Filters out foods already on the plate, items already shown in `Often logged with`, and items flagged as allergen-containing under the user's active health preferences (`healthProfiles.ts`).
   - Runs `computeMealNutriScore(plate + candidate)` using the user's active scoring system (`nutriScoreSystem`) and keeps only candidates that **strictly improve** the meal's Nutri-Score grade or underlying score (e.g. `B → A`, `C → A`, `+4.2g fiber`, or lower meal GL).

**Worked example:**
- Context plate: `Chicken Breast (150 g)` + `White Rice (100 g)` → `295 kcal`, `0.4 g fiber`, Meal Nutri-Score `C`.
- `Often logged with` surfaces `Olive Oil (10 g, 5× together)` and `Mizeria / Cucumber (120 g, 4× together)`.
- `Boost Nutri-Score` traverses `poultry.lean` + `grain.rice` → `veg.cruciferous` (`Broccoli 150 g`) and `veg.leafy` (`Mixed Greens 80 g`). Simulating `plate + Broccoli (150 g)` raises fiber to `4.6 g` and lifts Meal Nutri-Score `C → A`, surfacing `Broccoli · 150 g · 51 kcal` with badge `C → A · +4.2g fiber`.

#### 3. Mobile UI: 2-Column Pairing Cards with Quick `+` (`apps/mobile`)

```text
┌──────────────────────────────────────────────────────────┐
│ Chicken Breast (raw)                         [Back]  [✕] │
│ Today · 13:00                                   [ NS B ] │
├──────────────────────────────────────────────────────────┤
│ [ Compact pinned summary + Portion controls (spec 0141) ]│
│                                                          │
│ Often logged with                           Your history │
│ ┌─────────────────────┐  ┌─────────────────────┐         │
│ │  [ Rice img ]  [+]  │  │  [ Oil img ]   [+]  │         │
│ │  White Rice         │  │  Olive Oil          │         │
│ │  100 g · 130 kcal   │  │  10 g · 88 kcal     │         │
│ │  [8× together]      │  │  [5× together]      │         │
│ └─────────────────────┘  └─────────────────────┘         │
│                                                          │
│ Boost Nutri-Score                      Pairs with poultry│
│ ┌─────────────────────┐  ┌─────────────────────┐         │
│ │ [ Broccoli ]   [+]  │  │ [ Buckwheat ]  [+]  │         │
│ │ Broccoli            │  │ Buckwheat           │         │
│ │ 150 g · 51 kcal     │  │ 100 g · 123 kcal    │         │
│ │ [B → A · +4g fiber] │  │ [B → A · Low GI]    │         │
│ └─────────────────────┘  └─────────────────────┘         │
├──────────────────────────────────────────────────────────┤
│ [ + Add to Meal Plate (165 kcal) ]           [ ✓ Log ]   │
└──────────────────────────────────────────────────────────┘
```

- **Inside `AddFoodSheet` food detail (`Portion` tab):** Rendered below the quantity/preset controls so the user can stage companions (`+`) while configuring the main food; tapping `+` stages that companion onto the Meal Plate immediately and switches the button to a primary `✓ 1` pill (tap again to increment or tap the card body to inspect/adjust its portion).
- **Inside the Meal Plate drawer:** Shows a live **Meal Nutri-Score** indicator (`A`–`E`) and dynamically recalculates the 2-column `Often finishes this meal` + `Push Nutri-Score higher` cards for the combined plate as items are added or removed.
- **Bundled Concept Food Illustrations:** A cohesive studio-lit set of 24 `256×256` WebP concept tiles bundled in `apps/mobile/assets/food-concepts/` (~95 KB total) covering 100% of canonical food concept keys, ensuring instant offline rendering and visual polish across both light and dark themes.

### What it costs

- **App bundle size:** 24 compressed `256×256` WebP concept tiles add under **100 KB** to the mobile bundle (zero network dependency, instant offline load).
- **Database & API:** Two small tables (`food_concepts`, `food_graph_edges`) in the existing libSQL/Turso database plus one `ETag`-cached `GET /api/foods/graph` endpoint (a few KB of JSON, `304 Not Modified` when unchanged).
- **Compute:** Personal co-occurrence indexing and live Nutri-Score simulation run purely in memory over ≤20 candidate neighbors per render (<2 ms on device, skipped when the sheet is closed). No new native modules or `expo prebuild` required.

## Requirements

1. **Food ontology & graph contract (`packages/contracts`):**
   - Exports Zod schemas (`FoodConceptSchema`, `FoodGraphEdgeSchema`, `FoodGraphSnapshotSchema`) for concepts (`id`, `label`, `mealRole`, `flavorProfile`, `representativeFoodId`, `typicalPortionGrams`, `imageKey`, `categoryFallback`) and typed edges (`sourceConceptId`, `targetConceptId`, `relation`: `"PAIRS_WITH" | "SUBSTITUTE_FOR" | "IS_A"`, `weight` in `(0, 1]`).
   - Bundles `BUNDLED_FOOD_CONCEPTS` (covering all major culinary groups across `POLISH_FOOD_STAPLES`) and `BUNDLED_FOOD_GRAPH_EDGES` (`PAIRS_WITH`, `SUBSTITUTE_FOR`, `IS_A`), with every item in `POLISH_FOOD_STAPLES` explicitly mapped to a valid `conceptId`.
   - `resolveFoodConceptId(food, concepts)` deterministically maps staples, curated foods, Open Food Facts, FatSecret, and custom foods to a concept ID via explicit map → Polish/English normalized keyword rules → category fallback.
   - `mergeFoodGraphOverlay(bundled, overlay)` merges server overlay concepts/edges (respecting `archived` removals) onto the bundled graph without mutating inputs.
2. **Personal co-occurrence & live Nutri-Score booster engine (`packages/contracts`):**
   - `buildPersonalCoOccurrenceIndex(entries, nowDate)` groups entries by `(date, mealCluster)` (same meal slot or within ±1 hour) and computes recency-weighted co-occurrence counts plus each companion food's most-used serving and amount.
   - `suggestFoodPairings(input)` returns `{ oftenWith, nutriBoosters, currentMealNutriScore }`:
     - Never suggests any food already present on the context plate.
     - `oftenWith` returns up to `maxOftenWith` (default 4) personal companions ranked by recency-weighted co-occurrence, pre-filled with the user's usual serving/amount and `reasonLabel` (e.g. `8× together`).
     - `nutriBoosters` traverses culinary-compatible `PAIRS_WITH` (including `IS_A`-inherited) neighbors, resolves each concept to a local food (preferring user's recent/custom food in that concept, otherwise `representativeFoodId`), filters out foods already on the plate / in `oftenWith` / flagged as allergen-containing under active `healthPreferences`, simulates `computeMealNutriScore(plate + candidate)`, and keeps only candidates that strictly improve the meal's Nutri-Score grade or underlying score.
   - Unit and fast-check property tests verify deduplication, non-overlap, strict Nutri-Score improvement, allergen exclusion, and deterministic ranking.
3. **Persistent SQL graph overlay & endpoint (`apps/api`):**
   - `food_concepts` and `food_graph_edges` tables are created idempotently in libSQL/Turso (`getDefaultSyncDb()`).
   - `GET /api/foods/graph` returns the merged `FoodGraphSnapshot` (bundled defaults + DB overlay), applies the `"foods"` rate limiter and CORS headers, sets `ETag` and `Cache-Control: public, no-cache`, and returns `304 Not Modified` when `If-None-Match` matches.
4. **Offline concept food illustration assets (`apps/mobile`):**
   - Cohesive studio-lit `256×256` WebP concept illustrations bundled under `apps/mobile/assets/food-concepts/` and registered via `getFoodConceptImage(conceptId, category?)` with category-level fallback tiles so every pairing card renders cleanly offline without broken images.
5. **Mobile graph cache & 2-column quick-add UI (`apps/mobile`):**
   - `foodGraphCache.ts` hydrates immediately from the bundled graph + AsyncStorage cache and refreshes `GET /api/foods/graph` in the background using `If-None-Match` (`ETag`), failing silently offline.
   - `FoodPairingGrid` renders a themed 2-column card grid (using `themedStyles((c) => ...)` with no hard-coded hex colors) with the concept illustration tile, top-right `+` quick-add button (switching to primary `✓ N` when staged), food name, portion + kcal metadata, and history or Nutri-Score boost pill.
   - `AddFoodSheet` shows `Often logged with` + `Boost Nutri-Score` under the `Portion` tab of the selected-food view, and shows a live Meal Nutri-Score bar (`A`–`E`) plus dynamic `Often finishes this meal` + `Push Nutri-Score higher` cards inside the expanded Meal Plate drawer.

## Implementation plan

- [x] **Slice 1 — Food ontology, bundled graph, co-occurrence index, and Nutri-Score booster engine.**
  - **Files:** `packages/contracts/src/foodGraph.ts`, `packages/contracts/src/foodGraph.test.ts`, `packages/contracts/src/foodGraph.property.test.ts`, `packages/contracts/src/index.ts`
  - **Interfaces:** `FoodConceptSchema`, `FoodGraphEdgeSchema`, `FoodGraphSnapshotSchema`, `BUNDLED_FOOD_CONCEPTS`, `BUNDLED_FOOD_GRAPH_EDGES`, `POLISH_STAPLE_CONCEPT_MAP`, `resolveFoodConceptId`, `mergeFoodGraphOverlay`, `buildPersonalCoOccurrenceIndex`, `suggestFoodPairings`
- [x] **Slice 2 — Persistent `food_concepts` / `food_graph_edges` SQL overlay and `GET /api/foods/graph` endpoint.**
  - **Files:** `apps/api/src/lib/foodGraphDb.ts`, `apps/api/src/lib/foodGraphDb.test.ts`, `apps/api/src/app/api/foods/graph/route.ts`, `apps/api/src/app/api/foods/graph/route.test.ts`
  - **Interfaces:** `ensureFoodGraphSchema`, `getFoodGraphSnapshot`, `upsertFoodConcept`, `upsertFoodGraphEdge`, `GET /api/foods/graph`, `OPTIONS /api/foods/graph`
- [x] **Slice 3 — Bundled studio WebP concept food illustrations and asset resolver.**
  - **Files:** `apps/mobile/assets/food-concepts/*.webp`, `apps/mobile/src/lib/foodConceptAssets.ts`, `apps/mobile/src/lib/foodConceptAssets.test.ts`
  - **Interfaces:** `FOOD_CONCEPT_ASSET_KEYS`, `getFoodConceptImage`, `resolveFoodConceptAssetKey`
- [x] **Slice 4 — Mobile food graph cache, `FoodPairingGrid` component, and `AddFoodSheet` integration.**
  - **Files:** `apps/mobile/src/lib/foodGraphCache.ts`, `apps/mobile/src/lib/foodGraphCache.test.ts`, `apps/mobile/src/features/entry/FoodPairingGrid.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - **Interfaces:** `useFoodGraphSnapshot`, `hydrateFoodGraphCache`, `refreshFoodGraph`, `FoodPairingGrid`, `AddFoodSheet` (selected-food `Portion` tab & Meal Plate drawer pairing sections)

## Shipped

- Added the 3-layer food ontology and pairing engine in `@diana/contracts` (`packages/contracts/src/foodGraph.ts`, `foodGraph.test.ts`, `foodGraph.property.test.ts`, `healthProfiles.ts`): 62 canonical culinary concepts covering 100% of `POLISH_FOOD_STAPLES`, typed `PAIRS_WITH` / `SUBSTITUTE_FOR` / `IS_A` edges, deterministic Polish/English concept resolution, personal co-occurrence indexing (`buildPersonalCoOccurrenceIndex`), and live Nutri-Score booster simulation (`suggestFoodPairings`) supporting both `satiety` and `nutriscore-2023`, quick-add nutrition, and allergen + trace filtering.
- Added persistent `food_concepts` and `food_graph_edges` libSQL/Turso overlay tables (`apps/api/src/lib/foodGraphDb.ts`), shared ETag matching (`apps/api/src/lib/etag.ts`), and rate-limited `ETag` / `304 Not Modified` `GET /api/foods/graph` (`apps/api/src/app/api/foods/graph/route.ts`).
- Bundled 56 studio-lit `256×256` WebP concept food tiles (`apps/mobile/assets/food-concepts/*.webp`, ~206 KB total) with canonical key, 30-day real-food-audited Polish/English classification rules, and neutral unmapped fallback (`apps/mobile/src/lib/foodConceptAssets.ts`, `foodConceptAssetsCore.ts`), displayed on `FoodPairingGrid` (photo-on-left responsive split cards), `TimelineScreen` rows, `EntryEditSheet` hero cards, and `AddFoodSheet` search/portion views.
- Added offline-first AsyncStorage + ETag graph caching (`apps/mobile/src/lib/foodGraphCache.ts` with version-downgrade protection and `onlineFoodDbEnabled` opt-out) and 2-column quick-add pairing cards (`apps/mobile/src/features/entry/FoodPairingGrid.tsx`, `foodPairingPinning.ts`) integrated into both the `AddFoodSheet` `Portion` tab (`Often logged with` + `Boost Nutri-Score`) and the expanded Meal Plate drawer (live Meal Nutri-Score bar + `Often finishes this meal` + `Push Nutri-Score higher`, with stable `0 → ✓ 1 → ✓ 2` card pinning and Back-stack preservation).
