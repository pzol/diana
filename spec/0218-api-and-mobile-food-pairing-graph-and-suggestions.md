---
id: 0218-api-and-mobile-food-pairing-graph-and-suggestions
title: Food ontology graph, personal co-logging pairings, and Nutri-Score booster cards
status: spec
created: 2026-12-29
updated: 2026-12-29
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
  ~80–100 canonical culinary concepts (e.g. `poultry.lean`, `grain.rice`,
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
- **Bundled Concept Food Illustrations:** A cohesive studio-lit set of ~80–100 `256×256` WebP concept tiles bundled in `apps/mobile/assets/food-concepts/` keyed by `conceptId` (with ~10 category fallback tiles), ensuring instant offline rendering and visual polish across both light and dark themes.

### What it costs

- **App bundle size:** ~80–100 compressed `256×256` WebP concept tiles add roughly **0.8–1.2 MB** to the mobile bundle (zero network dependency, instant offline load).
- **Database & API:** Two small tables (`food_concepts`, `food_graph_edges`) in the existing libSQL/Turso database plus one `ETag`-cached `GET /api/foods/graph` endpoint (a few KB of JSON, `304 Not Modified` when unchanged).
- **Compute:** Personal co-occurrence indexing and live Nutri-Score simulation run purely in memory over ≤20 candidate neighbors per render (<2 ms on device, skipped when the sheet is closed). No new native modules or `expo prebuild` required.

## Requirements

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Implementation plan

_To be written in Stage 2 (`build`) after operator approval of the Brief._

## Shipped

_To be written in Stage 4 (`built`) once all slices are complete and reviewed._
