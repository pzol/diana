---
id: 0141-mobile-add-food-portion-sheet-compact-tabs
title: Compact AddFoodSheet portion screen with pinned warning strip and Health & Allergies tab
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [mobile, food-log, add-food, health-profiles, allergens, ux]
---

# Compact AddFoodSheet portion screen with pinned warning strip and Health & Allergies tab

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0130-mobile-individual-food-health-warnings-and-recommendations.md](./0130-mobile-individual-food-health-warnings-and-recommendations.md), [0131-mobile-entry-edit-sheet-compact-redesign.md](./0131-mobile-entry-edit-sheet-compact-redesign.md)

## Brief

### Why

- **The Add Food portion screen is crammed with inline health and allergen cards.** Rendering `HealthInsightsSection` directly underneath the quantity presets stacks an allergen warning box, one full-width card per enabled health profile (including supportive ones), and a disclaimer box on the primary logging screen, creating heavy visual clutter for a fast portion-and-log step.
- **Warnings are noisy and duplicated.** The top summary card shows a `? Check` pill that immediately repeats in the `HEALTH & ALLERGIES` section header below, and every allergen line repeats the full food name even though the entire screen is for a single food item.
- **The Add Food portion screen has drifted from the logged-entry details screen.** `EntryEditSheet` (spec `0131`) already solved this exact crowding problem with a compact pinned summary hero card, tappable warning chips, and a two-tab split (`Edit Entry` | `Health & Allergies`), while `AddFoodSheet` still uses the older tall brand card + inline wall of cards.

### What

Redesign the selected-food portion view in `AddFoodSheet` (`apps/mobile/src/features/entry/AddFoodSheet.tsx`) to match `EntryEditSheet`'s compact **pinned summary hero card + two-tab segmented split** (`Portion` | `Health & Allergies`).

```text
┌──────────────────────────────────────────────────────────┐
│ Chicken Breast Grilled Boneless Skinless     [Back]  [✕] │
│ 2026-12-29 · 15:00                                       │
├──────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────┐ │
│ │ 192 kcal                            [P 39g][F 5g][C 0g]│
│ │ 130 g total · GI 0 Low · GL 0 Low                    │ │
│ │ Per 100g: 148 kcal · P 30g · F 4g · C 0g             │ │
│ │ ──────────────────────────────────────────────────── │ │
│ │ [⚠ Check label: Fish, Shellfish] [● Heart: Watch]    │ │
│ │ [✓ 2 OK]                                             │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─────────────────────────┬────────────────────────────┐ │
│ │        Portion          │  Health & Allergies   [2]  │ │
│ └─────────────────────────┴────────────────────────────┘ │
│                                                          │
│ SERVING UNIT                                             │
│ (g (grams))                                              │
│                                                          │
│ Quantity (g)                                             │
│ [ 130                                               g ]  │
│ (50 g) (100 g) (150 g) (200 g) (250 g)                   │
│                                                          │
├──────────────────────────────────────────────────────────┤
│ [ + Add to Meal Plate (192 kcal) ]           [ ✓ Log ]   │
└──────────────────────────────────────────────────────────┘
```

#### 1. Pinned Compact Summary Hero Card (Matching `EntryEditSheet`)

- Pin the top summary card above the tab body (using the same compact `Card tone="muted"` hierarchy as `EntryEditSheet`) so live calorie, macro, GI/GL, and health status changes remain visible while adjusting serving size.
- **Top row:** `kcal` metric and `totalGrams` (`130 g total`) on the left; compact macro badges (`P`, `F`, `C`, plus `Fi` when present and `Alc` when alcohol tracking is enabled and `> 0`) on the right.
- **Secondary row (collapsed while the software keyboard is open):** extended nutrients summary + `GI`/`GL` pills (when enabled) and the compact `Per 100g: ...` reference line.
- **Compact health strip (only when `foodHealth !== null`, collapsed while the software keyboard is open):** replaces the standalone `MealHealthPill` with the same wrapping row of tappable chips from `buildCompactHealthSignals(foodHealth)` ordered by severity:
  - Grouped allergen chips (`! Contains: ...`, `Traces: ...`, `Check label: ...`) without repeating the food's name.
  - Non-supportive profile chips (`Limit` / `Avoid` in danger tone, `Watch` / `Check` in warning tone).
  - Collapsed supportive chip (`✓ N OK` or `✓ Allergens clear` in success tone).
- Tapping any chip in the warning strip switches directly to the **`Health & Allergies`** tab.

#### 2. Two-Tab Segmented Control (`Portion` | `Health & Allergies`)

- Rendered directly below the pinned hero card whenever `foodHealth !== null`. When the user has no enabled health profiles or allergens, no warning strip, segmented control, or Health tab is shown.
- **`Portion`** is selected by default whenever a food is opened (and resets to `Portion` when selecting a different food), so picking a serving and logging takes zero extra taps.
- **`Health & Allergies`** displays the `attentionCount` badge (danger tone if any danger chip is present, warning tone otherwise) whenever `attentionCount > 0`.
- The footer (`+ Add to Meal Plate (<kcal> kcal)` and `Log`) stays pinned across both tabs so the user can stage or log the food directly after reviewing warnings.

#### 3. Clean `Portion` Tab

- Contains only the portion controls: `SERVING UNIT` chips, `Quantity (<unit>)` text field, and quick preset chips (`50 g`–`250 g` or `0.5×`–`3×`).
- Fits comfortably on a single phone screen without scrolling, with no inline health cards competing for space.

#### 4. Dedicated `Health & Allergies` Tab

- Renders `HealthInsightsSection` with `hideHeader` and `singleItem` so the redundant `HEALTH & ALLERGIES` heading + duplicate `? Check` badge are omitted and allergen lines do not repeat the food name.
- Updates live as the user changes serving unit or quantity, and preserves the `Health & Allergies settings` link when the meal plate is empty.

### What it costs

- **No material cost.** Purely a mobile UI refactor in `apps/mobile` (`AddFoodSheet`, optionally sharing the compact health warning strip / segmented tab primitives with `EntryEditSheet` to avoid duplication); no API, contract schema, or sync changes.

## Requirements

_To be written in Stage 2 (`build`) after operator approval._

## Implementation plan

_To be written in Stage 2 (`build`) after operator approval._

## Shipped

_To be written in Stage 4 (`built`)._
