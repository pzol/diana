---
id: 0114-mobile-individual-food-extended-nutrients
title: Show extended nutrients (fiber, sugars, sat. fat, salt) on individual food views
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, food-log, nutrition, fiber, ux]
---

# Show extended nutrients (fiber, sugars, sat. fat, salt) on individual food views

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Extended nutrients are already stored in the app but invisible when inspecting an individual food.** Curated Polish staples, Open Food Facts, nutrition label OCR, custom foods, and server backfill populate `fiber`, `sugars`, `saturatedFat`, and `salt` on `FoodItem` and `FoodEntry`, yet individual food detail cards only show calories and `P / F / C`.
- **High-fiber or micronutrient-driven foods look incomplete or misleading.** Opening a logged entry such as Psyllium Husk Powder displays `40 kcal · 12 g · P 0g · F 0g · C 11g` while hiding its `10.2 g` of fiber.
- **Users cannot check extended nutrients before or after logging.** Neither the logged-entry editor (`EntryEditSheet`), the portion picker (`AddFoodSheet`), nor the scanned-product preview (`BarcodeScannerSheet`) surfaces these values.

### What

Display the four tracked extended nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`) on individual food detail views whenever at least one value is known, scaling them live as the user changes serving unit or amount.

#### 1. Shared Extended-Nutrient Row Semantics (`apps/mobile`)

- Render extended nutrients in a consistent order: **Fiber**, **Sugars**, **Sat. fat**, **Salt**.
- Use existing `@diana/contracts` rounding and formatting (`formatGrams` for fiber/sugars/sat. fat, `roundSalt` for salt, via `formatExtendedNutrientsSummary` or a small shared presentational helper).
- Omit any nutrient whose value is `undefined` (unknown) so missing database fields are never misreported as `0g`. When all four are `undefined`, render nothing extra so cards stay clean.
- Values update immediately as the user edits the amount or switches serving unit, using `scaleExtendedNutrients` / `computeEntryNutrition`.

#### 2. `EntryEditSheet` (Logged Entry Detail & Edit)

- Inside the top summary card, below the `kcal` / `amount` and `P / F / C` row, add a subtle divider and compact extended-nutrients line (or wrapped pills/grid) for the previewed portion:
  ```text
  ┌──────────────────────────────────────────────────────────┐
  │ 40 kcal                              P 0g   F 0g   C 11g │
  │ 12 g                                                     │
  │ ──────────────────────────────────────────────────────── │
  │ Fiber 10.2g · Sugars 0g · Sat. fat 0g · Salt 0.01g       │
  └──────────────────────────────────────────────────────────┘
  ```
- For normal food entries, scale the entry's extended nutrients by `ratio = nextTotalGrams / entry.totalGrams` via `scaleExtendedNutrients`.
- If an older entry has no extended nutrients persisted on the entry itself, fall back to the matching food's `per100g` from `customFoods`, `recents`, or `POLISH_FOOD_STAPLES` scaled to `nextTotalGrams` (matching the existing `buildServingOptions` lookup).
- For `quick-add` entries, display any extended nutrients present on the entry as-is (no ratio scaling).

#### 3. `AddFoodSheet` (Individual Food Portion Picker)

- Inside the selected-food summary card, show the live-scaled extended nutrients for the chosen portion below the `Protein / Fat / Carbs` badges.
- Include known per-100g extended nutrients alongside or directly below the `Per 100g:` caption line so users can inspect label values before adding to the meal plate.

#### 4. `BarcodeScannerSheet` (Scanned Product Preview)

- When the scanned `FoodItem` has extended nutrients for the previewed serving, display a compact secondary line below the `P / F / C` macro line so users can verify fiber, sugars, saturated fat, and salt right after scanning.

#### Worked Scaling Example

- Food: Psyllium Husk Powder (`per100g`: `kcal: 333`, `protein: 0`, `fat: 0`, `carbs: 89`, `fiber: 85`, `sugars: 0`, `saturatedFat: 0`, `salt: 0.05`).
- Logged at `12 g` (`factor = 0.12`):
  - `fiber = roundMacro(85 * 0.12) = 10.2g`
  - `sugars = roundMacro(0 * 0.12) = 0g`
  - `saturatedFat = roundMacro(0 * 0.12) = 0g`
  - `salt = roundSalt(0.05 * 0.12) = 0.01g`
- User changes amount to `24 g` (`ratio = 2.0`):
  - Live preview updates to `Fiber 20.4g · Sugars 0g · Sat. fat 0g · Salt 0.02g`.

### What it costs

- **No material cost.** Extended nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`), scaling math (`scaleExtendedNutrients`, `computeEntryNutrition`), and formatting (`formatExtendedNutrientsSummary`) already exist in `@diana/contracts` and `apps/mobile`. No database schema, API, or sync changes are required.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
