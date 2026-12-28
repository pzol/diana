---
id: 0130-mobile-individual-food-health-warnings-and-recommendations
title: Health profile ratings, allergen warnings, and recommendations on individual food views
status: release
build: 60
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

- **Zero-clutter opt-in behavior (`@diana/mobile`)**:
  - When `healthPreferences` has no enabled Health Profiles and no enabled Allergies/Sensitivities, `EntryEditSheet`, `AddFoodSheet`, and `BarcodeScannerSheet` render identically to before with no extra pills, cards, or banners.
- **Shared `HealthInsightsSection` component (`@diana/mobile`)**:
  - The Health & Allergies section (header + `MealHealthPill`, `Contains` / `May contain / Traces` / `Unverified — check label` allergen banners, per-profile suitability cards with up to 3 drivers and up to 2 instant `Tip:` recommendations, metadata provenance note, and `HEALTH_GUIDANCE_DISCLAIMER`) is extracted into `HealthInsightsSection.tsx` and reused by `MealInsightsSheet`, `EntryEditSheet`, `AddFoodSheet`, and `BarcodeScannerSheet` with zero hard-coded hex colors.
  - Supports an optional `onOpenSettings` action so individual food sheets can link directly to `/settings/health-profiles` (closing the sheet first).
- **Pure single-food & single-entry evaluation helpers (`@diana/mobile`)**:
  - `evaluateFoodItemHealth` evaluates a single `FoodItem` at a previewed `totalGrams` and live-scaled `EntryNutrition`, computing its single-item glycemic summary (using `food.glycemicIndex` or category/macro estimation) and passing atomic food health metadata into `evaluateMealHealth`.
  - `evaluateSingleEntryHealth` evaluates a single `HealthResolvableMealItem` (including live-edited portion, macros, extended nutrients, fiber, alcohol, and GI), resolving GI and atomic health metadata via `recents` and `customFoods` without leaking metadata from mismatched candidates.
  - Both helpers stay pure (no React Native imports) and are covered by unit tests in `healthHelpers.test.ts`.
- **Individual food views (`@diana/mobile`)**:
  - `EntryEditSheet`: displays `MealHealthPill` in the top summary card (alongside GI/GL when shown, or on its own when GI is off) and `HealthInsightsSection` below the summary card, updating live as amount, serving unit, fiber, alcohol, or GI changes.
  - `AddFoodSheet` (portion picker): displays `MealHealthPill` in the selected-food summary card and `HealthInsightsSection` in the portion-picker scroll body, updating live as serving unit or amount changes.
  - `BarcodeScannerSheet` (scanned product preview): displays `MealHealthPill` in the scanned-product result card and `HealthInsightsSection` below the portion controls when the entered portion is valid, updating live as serving unit or amount changes.
- **Quality gates**: `@diana/mobile` typecheck, lint, format, and unit tests pass cleanly.

## Implementation plan

- [x] **Slice 1 — Pure single-food health helpers + shared `HealthInsightsSection` component (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/shared/healthHelpers.ts`, `apps/mobile/src/features/shared/healthHelpers.test.ts`, `apps/mobile/src/features/shared/HealthInsightsSection.tsx`, `apps/mobile/src/features/shared/MealInsightsSheet.tsx`.
  - **Interfaces**: `evaluateFoodItemHealth`, `evaluateSingleEntryHealth`, `HealthInsightsSection` (`HealthInsightsSectionProps`), and `MealInsightsSheet` refactored to render `HealthInsightsSection`.
- [x] **Slice 2 — Wire `MealHealthPill` and `HealthInsightsSection` into `EntryEditSheet`, `AddFoodSheet`, and `BarcodeScannerSheet` (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/entry/BarcodeScannerSheet.tsx`.
  - **Interfaces**: live single-entry health preview in `EntryEditSheet`, live selected-food health preview in `AddFoodSheet`, and live scanned-product health preview in `BarcodeScannerSheet`, each with `/settings/health-profiles` navigation.

## Shipped

- Extracted the Health & Allergies section from `MealInsightsSheet` into a shared `HealthInsightsSection` component (`apps/mobile/src/features/shared/HealthInsightsSection.tsx`) with allergen/celiac banners (`Contains`, `May contain / Traces`, `Unverified — check label`), per-profile suitability cards with drivers and instant `Tip:` recommendations, metadata provenance note, `HEALTH_GUIDANCE_DISCLAIMER`, and an optional `/settings/health-profiles` shortcut.
- Added pure single-food and single-entry health evaluation helpers (`evaluateSingleEntryHealth`, `evaluateFoodItemHealth`) in `apps/mobile/src/features/shared/healthHelpers.ts` with 12 unit tests in `apps/mobile/src/features/shared/healthHelpers.test.ts` covering portion scaling, `customFoods` GI fallback, `quick-add` entries, and atomic allergen metadata resolution.
- Wired live-updating `MealHealthPill` badges and `HealthInsightsSection` panels into `EntryEditSheet`, `AddFoodSheet` (portion picker), and `BarcodeScannerSheet` (scanned product preview), keeping all views unchanged when no health profiles or allergies are enabled and omitting the settings link whenever unsaved plate items or parent edit-meal modals would be disturbed.
