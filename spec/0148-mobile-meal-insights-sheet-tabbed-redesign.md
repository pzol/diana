---
id: 0148-mobile-meal-insights-sheet-tabbed-redesign
title: Tabbed MealInsightsSheet redesign with pinned hero and Health & Allergies tab
status: release
build: 65
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [mobile, timeline, plan, meal-insights, nutri-score, glycemic-index, health-profiles, allergens, ux]
---

# Tabbed MealInsightsSheet redesign with pinned hero and Health & Allergies tab

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0122-mobile-combined-meal-insights-sheet.md](./0122-mobile-combined-meal-insights-sheet.md), [0128-mobile-meal-health-profiles-and-allergens.md](./0128-mobile-meal-health-profiles-and-allergens.md), [0131-mobile-entry-edit-sheet-compact-redesign.md](./0131-mobile-entry-edit-sheet-compact-redesign.md), [0141-mobile-add-food-portion-sheet-compact-tabs.md](./0141-mobile-add-food-portion-sheet-compact-tabs.md)

## Brief

### Why

- **Meal health alerts and recommendations are buried at the bottom of a long scroll.** In `MealInsightsSheet`, `HealthInsightsSection` renders below the Nutri-Score hero, `WHY THIS SCORE`, `NUTRITION SCORE BREAKDOWN`, `GLYCEMIC IMPACT`, `ITEM CONTRIBUTIONS`, and `DATA NOTES`, forcing users to scroll past an entire screen of nutrition cards to see allergen warnings or health profile guidance.
- **The meal detail sheet has drifted from the individual food sheets.** `EntryEditSheet` (spec `0131`) and `AddFoodSheet` (spec `0141`) already use a pinned summary hero card with tappable warning chips (`CompactHealthStrip`) and a two-tab segmented split (`HealthSegmentedTabs`), whereas `MealInsightsSheet` still stacks all sections in one vertical `ScrollView` with two side-by-side settings buttons in the footer.
- **Tapping a specific pill on a meal row does not open its matching view.** Tapping `MealHealthPill`, `NutriScoreBadge`, or `GlycemicPill` on `TimelineScreen` or `PlanScreen` always opens the top of the nutrition breakdown, hiding the health view even when the user explicitly tapped the health pill.

### What

Rework `MealInsightsSheet` (`apps/mobile/src/features/shared/MealInsightsSheet.tsx`) around the same **pinned summary hero card + two-tab segmented split** (`Nutrition & GI` | `Health & Allergies`) used by `EntryEditSheet` and `AddFoodSheet`, reusing `CompactHealthStrip`, `HealthSegmentedTabs`, and `buildCompactHealthSignals`.

```text
┌──────────────────────────────────────────────────────────┐
│ 09:00 meal                                           [✕] │
│ 105 kcal · P 2g · F 0g · C 28g · 28g avail. carbs        │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ [C~] Satiety / Macro-NRF       [~GI 59 · Med]        │ │
│ │      47 / 100                  [~GL 16.5 · Med]      │ │
│ │ ──────────────────────────────────────────────────── │ │
│ │ [⚠ Check label: Gluten] [● Diabetes: Watch] [✓ 2 OK] │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─────────────────────────┬────────────────────────────┐ │
│ │     Nutrition & GI      │  Health & Allergies   [2]  │ │
│ └─────────────────────────┴────────────────────────────┘ │
│                                                          │
│ WHY THIS SCORE                                           │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ Moderate satiety score — helped by low energy...     │ │
│ │ ↑ WHAT HELPS ...                                     │ │
│ │ ↓ WHAT PULLS IT DOWN ...                             │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ NUTRITION SCORE BREAKDOWN                                │
│ ...                                                      │
├──────────────────────────────────────────────────────────┤
│              [ ⚙ Nutrition & GI settings ]               │
└──────────────────────────────────────────────────────────┘
```

#### 1. Pinned Summary Hero Card + Tappable Warning Strip

- Keep the summary hero card (`Card tone="muted"`) **pinned above the `ScrollView`** so the meal's Nutri-Score, Meal GI / Meal GL (or Daily GL), and urgent health chips stay visible while scrolling either tab.
- Tighten the hero layout so Nutri-Score and GI/GL sit compactly without consuming half the viewport.
- When `healthSummary` is present (`mode: "meal"`), render `CompactHealthStrip` inside the bottom of the pinned hero card (driven by `buildCompactHealthSignals(healthSummary)`). Tapping any chip switches directly to the `Health & Allergies` tab.

#### 2. Two-Tab Segmented Control (`Nutrition & GI` | `Health & Allergies`)

- Reuse `HealthSegmentedTabs` (`apps/mobile/src/features/shared/CompactHealthTabs.tsx`) pinned directly below the hero card whenever both nutrition/glycemic data and `healthSummary` are present:
  - Left tab (`"primary"`): **`Nutrition & GI`**
  - Right tab (`"health"`): **`Health & Allergies`** with the existing attention count badge (`attentionCount`, danger/warning tone).
- **Single-view fallbacks (no redundant tab bar):**
  - When `healthSummary` is absent (daily summary mode, or no active Health Profiles / Allergies), hide `CompactHealthStrip` and `HealthSegmentedTabs` and render only the `Nutrition & GI` content.
  - When `healthSummary` is present but both Nutri-Score and GI/GL are disabled/unavailable, hide `HealthSegmentedTabs` and render `HealthInsightsSection` directly.

#### 3. Context-Aware Initial Tab (Matched to Tapped Pill)

- Add optional `initialTab?: HealthTabKey` to `MealInsightsData` (`mode: "meal"`).
- On both `TimelineScreen` and `PlanScreen`:
  - Tapping `MealHealthPill` opens `MealInsightsSheet` with `initialTab: "health"`.
  - Tapping `NutriScoreBadge` or `GlycemicPill` opens `MealInsightsSheet` with `initialTab: "primary"` (the default).
- Opening or switching `MealInsightsSheet` data resets the active tab to the requested `initialTab ?? "primary"` (or `"health"` when only health data is available).

#### 4. Tab Contents & Contextual Footer

- **`Nutrition & GI` tab** scrolls: `WHY THIS SCORE`, `NUTRITION SCORE BREAKDOWN`, `GLYCEMIC IMPACT` (`ITEM CONTRIBUTIONS` in meal mode / `MEAL BREAKDOWN` in daily mode), and `DATA NOTES`.
- **`Health & Allergies` tab** scrolls: `HealthInsightsSection` with `hideHeader` and `onOpenSettings` omitted (avoiding duplicate headers under the active tab and duplicate settings buttons above the footer).
- **Single contextual footer button**: Replace the cramped two-button footer row with one full-width secondary button matching the currently visible view:
  - `Nutrition & GI settings` (`/settings/food-database`) on the `Nutrition & GI` tab
  - `Health & Allergies settings` (`/settings/health-profiles`) on the `Health & Allergies` tab

### What it costs

No material cost. This is a mobile-only UI refactor that reuses existing `CompactHealthTabs`, `HealthInsightsSection`, and `buildCompactHealthSignals` helpers with no new dependencies, persistence changes, or API changes.

## Requirements

- **Pinned compact summary hero + warning strip**:
  - `MealInsightsSheet` renders a pinned `Card tone="muted"` above the `ScrollView` whenever any of `nutriScore`, `activeGlycemic`, or `healthSummary` is present.
  - The pinned hero displays Nutri-Score (badge + system label + score summary) and compact GI/GL pills (Meal GI + Meal GL in meal mode; Daily GL in daily mode) without pushing tab content off screen.
  - In meal mode with `healthSummary`, the pinned hero renders `CompactHealthStrip` driven by `buildCompactHealthSignals(healthSummary)`; tapping any chip switches directly to the `Health & Allergies` (`"health"`) tab.
- **Two-tab segmented control & single-view fallbacks**:
  - When both `hasNutritionOrGlycemic` and `healthSummary` are present, `MealInsightsSheet` pins `HealthSegmentedTabs` directly below the hero card with `primaryLabel="Nutrition & GI"`, `attentionCount`, and `hasDanger` matching `buildCompactHealthSignals(healthSummary)`.
  - When `healthSummary` is absent (daily mode or no active Health Profiles / Allergies), `CompactHealthStrip` and `HealthSegmentedTabs` are hidden and only the `Nutrition & GI` view renders.
  - When `healthSummary` is present and `hasNutritionOrGlycemic` is false, `HealthSegmentedTabs` is hidden, the pinned hero displays the `Health & Allergies` title + `MealHealthPill` with non-interactive `CompactHealthStrip` chips, and `HealthInsightsSection` renders with `hideHeader` so the heading and badge are not duplicated.
- **Context-aware initial tab & state reset**:
  - `MealInsightsData` (`mode: "meal"`) accepts optional `initialTab?: HealthTabKey`.
  - Pure helper `resolveMealInsightsViewState` computes whether tabs are shown (`showTabs`) and the effective active tab (`effectiveTab`: `"primary"` vs `"health"`).
  - Reopening `MealInsightsSheet` or switching `data` resets the active tab to `initialTab ?? "primary"` (clamped to `"health"` when only health data exists, or `"primary"` when only nutrition/GI data exists).
  - On `TimelineScreen` and `PlanScreen`, tapping `MealHealthPill` opens `MealInsightsSheet` with `initialTab: "health"`; tapping `NutriScoreBadge` or `GlycemicPill` opens with `initialTab: "primary"`.
- **Tab contents & single contextual footer**:
  - The `Nutrition & GI` tab scrolls `WHY THIS SCORE`, `NUTRITION SCORE BREAKDOWN`, `GLYCEMIC IMPACT` (`ITEM CONTRIBUTIONS` / `MEAL BREAKDOWN`), and `DATA NOTES`.
  - The `Health & Allergies` tab scrolls `HealthInsightsSection` (`hideHeader`, `singleItem={false}`, `onOpenSettings` omitted).
  - Switching tabs resets scroll position to top (`ScrollView key={effectiveTab}`).
  - The sheet footer renders a single full-width secondary button matching the active view: `Nutrition & GI settings` (`/settings/food-database`) or `Health & Allergies settings` (`/settings/health-profiles`).

## Implementation plan

- [x] **Slice 1 — Tabbed `MealInsightsSheet` layout, pure tab-state helper, and unit tests (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/shared/MealInsightsSheet.tsx`, `apps/mobile/src/features/shared/CompactHealthTabs.tsx`, `apps/mobile/src/features/shared/mealInsightsHelpers.ts`, `apps/mobile/src/features/shared/mealInsightsHelpers.test.ts`
  - **Interfaces**: `MealInsightsData` (adding optional `initialTab?: HealthTabKey` on `mode: "meal"`), `resolveMealInsightsViewState`, `CompactHealthStrip` (optional `onPressHealth`), `MealInsightsSheet` (pinned hero + `CompactHealthStrip` + `HealthSegmentedTabs` + contextual single footer).
- [x] **Slice 2 — Wire pill-specific `initialTab` on `TimelineScreen` and `PlanScreen` (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/plan/PlanScreen.tsx`
  - **Interfaces**: `openHourInsights(initialTab: HealthTabKey)` in `TimelineScreen`, `openMealInsights(initialTab: HealthTabKey)` in `PlanScreen` wired so `MealHealthPill` passes `"health"` and `NutriScoreBadge` / `GlycemicPill` pass `"primary"`.

## Shipped

- Reworked `MealInsightsSheet` (`apps/mobile/src/features/shared/MealInsightsSheet.tsx`) around a pinned compact summary hero card (`NutriScoreBadge` + score summary with `Lower is better` caption for Nutri-Score 2023, Meal GI/GL or Daily GL, and `CompactHealthStrip`) and a two-tab segmented control (`Nutrition & GI` | `Health & Allergies` via `HealthSegmentedTabs`) when both views apply, falling back cleanly to a single view without dead chips or duplicate headers when only one applies.
- Made `onPressHealth` optional on `CompactHealthStrip` (`apps/mobile/src/features/shared/CompactHealthTabs.tsx`) so health-only views render non-interactive summary chips.
- Added `resolveMealInsightsViewState` (`apps/mobile/src/features/shared/mealInsightsHelpers.ts`) with unit tests (`apps/mobile/src/features/shared/mealInsightsHelpers.test.ts`), tab-scoped `ScrollView` scroll-to-top resets, and a single contextual settings footer button (`Nutrition & GI settings` or `Health & Allergies settings`).
- Wired `TimelineScreen` (`apps/mobile/src/features/timeline/TimelineScreen.tsx`) and `PlanScreen` (`apps/mobile/src/features/plan/PlanScreen.tsx`) so tapping `MealHealthPill` opens `MealInsightsSheet` directly on the `Health & Allergies` tab while tapping `NutriScoreBadge` or `GlycemicPill` opens on `Nutrition & GI`.
