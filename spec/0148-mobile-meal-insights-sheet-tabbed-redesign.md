---
id: 0148-mobile-meal-insights-sheet-tabbed-redesign
title: Tabbed MealInsightsSheet redesign with pinned hero and Health & Allergies tab
status: spec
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
- **`Health & Allergies` tab** scrolls: `HealthInsightsSection` with `hideHeader` and `showSettingsLink={false}` (avoiding duplicate headers under the active tab and duplicate settings buttons above the footer).
- **Single contextual footer button**: Replace the cramped two-button footer row with one full-width secondary button matching the currently visible view:
  - `Nutrition & GI settings` (`/settings/food-database`) on the `Nutrition & GI` tab
  - `Health & Allergies settings` (`/settings/health-profiles`) on the `Health & Allergies` tab

### What it costs

No material cost. This is a mobile-only UI refactor that reuses existing `CompactHealthTabs`, `HealthInsightsSection`, and `buildCompactHealthSignals` helpers with no new dependencies, persistence changes, or API changes.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
