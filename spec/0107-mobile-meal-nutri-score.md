---
id: 0107-mobile-meal-nutri-score
title: Automatic A–E Meal Nutri-Score with selectable scoring system
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, api, contracts, meals, food-log, plan, settings, ocr, sync]
---

# Automatic A–E Meal Nutri-Score with selectable scoring system

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Calories and macros alone do not show overall meal quality.** Two meals with the same calories can differ dramatically in satiety, protein efficiency, fiber, and food quality, and Diana currently has no at-a-glance quality signal.
- **Manual tagging adds friction and goes stale.** Scoring must be computed automatically from the meal's nutrition totals so adding vegetables, berries, or lean protein immediately updates the grade.
- **Different users prefer different nutrition philosophies.** Fitness-oriented macro trackers favor high protein, high fiber, and low energy density, while others want the familiar EU supermarket Nutri-Score 2023 scale; letting the user pick their scoring system in preferences covers both.

### What

- **Selectable automatic scoring system in Settings (`More → Food Database`), synced via `preferences`:**
  1. **`satiety` — Satiety / Macro-NRF (default):** purpose-built for whole meals, prioritizing high protein density, high fiber density, low energy density, and balanced macros.
  2. **`nutriscore-2023` — Nutri-Score 2023 (EU):** Santé Publique France 2023 point tables evaluated on the meal's combined per-100g nutrition (`kcal`, `saturatedFat`, `sugars`, `salt`, `fiber`, `protein`).
  3. **`off` — Hidden:** disables Nutri-Score badges across the app.

- **System 1 — Satiety / Macro-NRF (`0–100` → `A–E`, default):**
  Computed from the meal's combined totals (`kcal`, `protein`, `fat`, `carbs`, `totalGrams`, and optional `fiber`, `sugars`, `saturatedFat`):
  - **Protein density (`0–40 pts`):** `clamp((proteinPer100Kcal / 8.0) * 40, 0, 40)` — maxes out at `≥ 8.0 g / 100 kcal` (≥ 32% kcal from protein).
  - **Fiber density (`0–30 pts`):** `clamp((fiberPer100Kcal / 2.5) * 30, 0, 30)` — maxes out at `≥ 2.5 g / 100 kcal`.
  - **Energy density / volume (`0–20 pts`):** `clamp(((360 - kcalPer100g) / 240) * 20, 0, 20)` — `≤ 120 kcal/100g` earns 20 pts; `≥ 360 kcal/100g` earns 0 pts.
  - **Macro balance & junk guard (`−15` to `+10 pts`):**
    - Fat share `15–35%` of kcal → `+10`; `< 15%` → `+8..10`; `35–55%` → ramps `+10 → 0`; `> 55%` → penalty `−1 pt` per `3%` above `55%` (capped at `−10`, halved if fiber `≥ 1.5 g/100 kcal` e.g. avocado/nuts).
    - Refined-carb / empty-calorie penalty: `−10 pts` when carbs `> 65%` of kcal, fiber `< 0.8 g/100 kcal`, and protein `< 3.0 g/100 kcal` (or when known sugars `> 25%` of kcal and fiber `< 0.8 g/100 kcal`).
  - **Missing fiber fallback:** when none of the meal's items have `fiber` data (e.g. legacy entries or Quick-Add), re-normalize the other 3 pillars (`score / 70 * 100`), cap grade at `B`, and flag the breakdown as estimated (`fiber unknown`).
  - **Grade cutoffs:** `A` (`80–100`), `B` (`65–79`), `C` (`45–64`), `D` (`25–44`), `E` (`0–24`).

  **Worked examples (System 1):**
  - Skyr 200g + oats 50g + berries 100g + chia 10g (`420 kcal · 30P / 7F / 58C · 11g fiber · 360g`): `36 + 30 + 20 + 10 = 96` → **A**.
  - Chicken 150g + broccoli 150g + brown rice 150g (`420 kcal · 46P / 6F / 44C · 8.5g fiber · 450g`): `40 + 24 + 20 + 9 = 93` → **A**.
  - Whey shake 30g + 300ml water (`120 kcal · 24P / 2F / 2C · 0g fiber · 330g`): `40 + 0 + 20 + 10 = 70` → **B**.
  - 3 eggs + whole-grain bread + butter + tomato (`490 kcal · 27P / 25F / 38C · 6.5g fiber · 350g`): `28 + 16 + 18 + 5 = 67` → **B**.
  - White pasta bolognese + parmesan (`680 kcal · 32P / 24F / 82C · 4g fiber · 400g`): `24 + 7 + 16 + 10 = 57` → **C**.
  - Pepperoni pizza 2 slices (`670 kcal · 26P / 28F / 76C · 3g fiber · 240g`): `19 + 5 + 7 + 9 = 40` → **D**.
  - Croissant + jam (`390 kcal · 6P / 18F / 52C · 1.5g fiber · 100g`): `8 + 5 + 0 + 7 = 20` → **E**.

- **System 2 — Nutri-Score 2023 (EU general foods point table):**
  - Aggregates the meal's combined per-100g values: Energy (kJ), Saturated Fat (g), Sugars (g), Salt (g) → Negative points `N` (`0–55`); Fiber (g), Protein (g) → Positive points `P` (`0–12`; protein credit excluded when `N ≥ 11`, matching the 2023 rule).
  - Final score `N − P` mapped via official 2023 general-food thresholds: `A` (`≤ 0`), `B` (`1–2`), `C` (`3–10`), `D` (`11–18`), `E` (`≥ 19`).
  - Missing optional nutrients (`fiber`, `sugars`, `saturatedFat`, `salt`) default to `0` in the table and mark the breakdown as estimated so legacy entries still render safely.

- **Optional extended nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`) across the stack:**
  - Add optional non-negative `fiber`, `sugars`, `saturatedFat`, and `salt` (all in grams) to `Macros`, `FoodItem.per100g`, `FoodEntry`, `SavedMealItem`, and `SharedMealItem`.
  - Populate automatically from:
    - **Curated Polish staples (`polishFoods.ts`)**: add per-100g `fiber`, `sugars`, `saturatedFat`, `salt` values.
    - **Open Food Facts (`offSearch.ts` / `sqliteFoods.ts`)**: read `fiber_100g`, `sugars_100g`, `saturated-fat_100g`, and `salt_100g` (or `sodium_100g * 2.5`) on live search/barcode lookups and optional SQLite columns when present.
    - **Nutrition Label OCR (`nutritionLabelOcr.ts`)**: extract `Błonnik` (fiber), `w tym cukry` (sugars), `w tym kwasy tłuszczowe nasycone` (saturated fat), and `Sól` (salt).
    - **Custom food form**: optional collapsible inputs for fiber, sugars, saturated fat, and salt.

- **UI display & score breakdown:**
  - **Color-coded `A`–`E` badge** (dark green `A`, light green `B`, yellow `C`, orange `D`, red `E`) rendered on:
    - Each **Saved Meal** in `PlanScreen` (computed from the sum of its items),
    - Each **meal group** on `TimelineScreen` (entries sharing a `mealId` or hour slot, summed together).
  - **Tap any badge** to open a compact **Nutri-Score Breakdown sheet** showing the active system, grade, numeric score, pillar-by-pillar points, any missing-nutrient disclaimer, and a quick link to switch the scoring system in Settings.

```text
Plan row:       [A] Skyr + Oats + Berries · 08:00 · 420 kcal
Timeline group: 13:00 · 420 kcal  [A]
                  • Chicken breast 150 g
                  • Broccoli 150 g
                  • Brown rice 150 g

Tap [A] → Breakdown Sheet (Satiety / Macro-NRF · 93/100)
  Protein density   11.0 g/100 kcal   40 / 40
  Fiber density      2.0 g/100 kcal   24 / 30
  Energy density     93 kcal/100 g    20 / 20
  Macro balance     13% fat            9 / 10
```

### What it costs

- Additive optional nutrient fields (`fiber`, `sugars`, `saturatedFat`, `salt`) in `@diana/contracts`, local SQLite (`ALTER TABLE entries ADD COLUMN ...` idempotent migration), `polishFoods.ts`, `offSearch.ts`, and `nutritionLabelOcr.ts`.
- Pure scoring module in `@diana/contracts` (`nutriScore.ts`) with full unit + property tests; zero runtime cost (simple arithmetic per meal).
- One new synced preference (`nutriScoreSystem: "satiety" | "nutriscore-2023" | "off"`) inside existing `preferences` sync payload; no server DB migration and no new native modules.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
