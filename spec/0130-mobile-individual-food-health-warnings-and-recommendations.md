---
id: 0130-mobile-individual-food-health-warnings-and-recommendations
title: Health profile ratings, allergen warnings, and recommendations on individual food views
status: spec
created: 2026-12-28
updated: 2026-12-28
owner: pzol
tags: [mobile, food-log, health-profiles, allergens, recommendations, ux]
---

# Health profile ratings, allergen warnings, and recommendations on individual food views

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md), [ADR-0002](./ADR-0002-polish-food-database.md)

## Brief

### Why

- **Allergen warnings and health recommendations are invisible when inspecting an individual food.** Spec `0128` surfaces Health Profile ratings, allergen alerts, and rule-based tips on logged meal rows and in `MealInsightsSheet`, but tapping an individual food (`EntryEditSheet`) only shows calories, macros, extended nutrients, and GI/GL.
- **Users cannot check food-level warnings before logging.** When choosing a portion in `AddFoodSheet` or scanning a product in `BarcodeScannerSheet`, enabled allergies, celiac checks, and health profile recommendations are hidden until after the food is logged into a meal.
- **Portion and nutrient edits give no live health feedback.** Adjusting a food's amount, fiber, alcohol, or GI in `EntryEditSheet` or `AddFoodSheet` recalculates macros and GL live, but does not show how that portion change affects active health profiles (such as Insulin Resistance GL thresholds or Hypertension salt limits).

### What

Surface the existing deterministic Health Profiles & Allergies evaluation (`@diana/contracts`) across all three individual food views—`EntryEditSheet`, `AddFoodSheet` (portion picker), and `BarcodeScannerSheet` (scanned product preview)—whenever at least one Health Profile or Allergy is enabled in `Settings → Health & Allergies`. When no profiles or allergies are enabled, all three views remain unchanged.

#### 1. Shared `HealthInsightsSection` Component (`apps/mobile`)

- Extract the **Health & Allergies** UI currently rendered inside `MealInsightsSheet` into a shared presentational component (`HealthInsightsSection`) reused by `MealInsightsSheet` and individual food views so allergen banners, profile suitability cards, instant recommendations, metadata notes, and the non-medical disclaimer stay visually and behaviorally identical with zero duplication.
- Supports displaying:
  - Section header with `MealHealthPill` roll-up badge.
  - **Allergen & Celiac Alert Banner** distinguishing **`Contains`** (red), **`May contain / Traces`** (amber), and **`Unverified — check label`** (warning amber).
  - **Per-Profile Suitability Cards** showing status badge (`Supportive` / `Watch` / `Limit`, or `Safe` / `Check label` / `Avoid` for Celiac), concrete drivers, and instant rule-based swap/pairing recommendations (`Tip:`).
  - Metadata provenance note (`Curated staples`, `OFF tags`, `OFF ingredients`, or `Includes items without ingredient labels`) and the standard non-medical disclaimer (`HEALTH_GUIDANCE_DISCLAIMER`), plus a quick link to `/settings/health-profiles`.

#### 2. `EntryEditSheet` (Logged Food Detail & Edit)

- Evaluate the single entry live via `evaluateMealHealthForItems` using the current previewed portion (`nextTotalGrams`, scaled macros, extended nutrients, edited fiber/alcohol/GI, and resolved health metadata from the entry or matching catalog/recent/custom food).
- Inside the top summary card (alongside the existing `GI` and `GL` pills), render the compact `MealHealthPill` roll-up badge.
- Immediately below the summary card (above the edit controls, inside the existing scroll view while keeping `Save Changes` pinned in the footer), render `HealthInsightsSection` so allergen warnings and profile recommendations are visible right away and update live as the user edits amount, serving, fiber, alcohol, or GI.

```text
┌──────────────────────────────────────────────────────────┐
│ 93 kcal                               P 2g F 3g C 17g Fi 1g │
│ 23 g                                                     │
│ ──────────────────────────────────────────────────────── │
│ Fiber 1g                                                 │
│ [ GI 68 · Med ] [ GL 11.6 · Med ] [ ! Gluten ]           │
└──────────────────────────────────────────────────────────┘

HEALTH & ALLERGIES                                [ ! Gluten ]
┌──────────────────────────────────────────────────────────┐
│ CONTAINS                                                 │
│ Gluten / Wheat: Gingerbread Cookies                      │
└──────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────┐
│ Insulin Resistance                              [ Watch ] │
│ • Moderate GL (11.6) with low protein (2g) and fiber (1g)│
│ Tip: Pair with protein or fiber to blunt the GL spike.   │
└──────────────────────────────────────────────────────────┘
```

#### 3. `AddFoodSheet` (Individual Food Portion Picker) & `BarcodeScannerSheet` (Scanned Product Preview)

- **`AddFoodSheet`:** When inspecting a selected food to pick a portion, evaluate the previewed `FoodItem` at the currently selected `totalGrams` and live-scaled nutrition. Show `MealHealthPill` next to the `GI` / `GL` pills in the top card and render `HealthInsightsSection` in the scrollable portion-picker body so users see allergen alerts and recommendations *before* adding to the plate or logging.
- **`BarcodeScannerSheet`:** When a scanned product is found and the entered portion is valid, evaluate the scanned `FoodItem` at the previewed portion. Show `MealHealthPill` next to the `GI` / `GL` pills in the result card and render `HealthInsightsSection` below the portion controls so allergen/celiac warnings and profile tips are visible immediately after scanning.

#### Worked Example

- **Food:** `Gingerbread Cookies` (`23 g`, `93 kcal`, `P 2g`, `F 3g`, `C 17g`, `Fiber 1g`, `GI 68`, `GL 11.6`, `source: "ai-photo"` / name-inferred).
- **Active preferences:** `Insulin Resistance` + `Gluten / Wheat` allergy.
- **At `23 g`:**
  - `MealHealthPill`: `! Gluten` (if matched via metadata/keywords) or `? Gluten` (`Unverified — check label` if no verified ingredient tags exist on the item).
  - `Insulin Resistance`: evaluates the previewed `GL 11.6`, `P 2g`, `Fi 1g`, displaying the resulting status badge, drivers, and pairing tip.
- **User increases amount to `60 g` (`ratio ≈ 2.61`):**
  - Preview recalculates to `~243 kcal`, `C 44g`, `GL ~28 (High)`.
  - `HealthInsightsSection` updates synchronously in place to reflect the higher GL (`Limit`) and updated driver/tip without any network call.

### What it costs

- **No material cost.** Reuses the existing pure, synchronous `evaluateMealHealth` / `evaluateMealHealthForItems` engine in `@diana/contracts` and `apps/mobile` with zero API, database schema, or sync changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
