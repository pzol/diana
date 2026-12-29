---
id: 0141-mobile-add-food-portion-sheet-compact-tabs
title: Compact AddFoodSheet portion screen with pinned warning strip and Health & Allergies tab
status: release
build: 64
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

- **Shared compact health strip & two-tab segmented control (`@diana/mobile`)**:
  - `CompactHealthStrip` in `apps/mobile/src/features/shared/CompactHealthTabs.tsx` renders the wrapping row of tappable severity-ordered chips produced by `buildCompactHealthSignals(summary)` (`danger` / `warning` / `success` tokens from `@/ui`, no hard-coded hex colors), invoking `onPressHealth` when any chip is tapped.
  - `HealthSegmentedTabs` in `apps/mobile/src/features/shared/CompactHealthTabs.tsx` renders the two-tab segmented control (`primaryLabel` | `Health & Allergies`) with `accessibilityRole="tablist"` / `role="tab"`, an optional `!` danger indicator on the primary tab when `primaryHasError` is true and the Health tab is active, and an `attentionCount` badge on `Health & Allergies` (danger tone if any danger chip is present, warning tone otherwise) when `attentionCount > 0`.
  - `EntryEditSheet` adopts `CompactHealthStrip` and `HealthSegmentedTabs` with zero visual or behavioral regression.
- **Compact `AddFoodSheet` selected-food portion screen (`@diana/mobile`)**:
  - The top summary card (`Card tone="muted"`) is pinned above the scrollable tab body and displays live `kcal` + `totalGrams` on the left and compact macro badges (`P`, `F`, `C`, plus `Fi` when `nutrition.fiber !== undefined` and `Alc` when `showAlcohol && (nutrition.alcohol ?? 0) > 0`) on the right.
  - When the software keyboard is closed (`!keyboardOpen`), the hero card also displays the secondary metadata row (extended nutrients summary, `GI`/`GL` pills when enabled, and `Per 100g: ...` reference line) and, when `foodHealth !== null`, `CompactHealthStrip` instead of the standalone `MealHealthPill`. When `keyboardOpen` is true, those secondary rows collapse to preserve vertical space for the quantity input.
  - When `foodHealth !== null`, `HealthSegmentedTabs` renders directly below the pinned hero card with `Portion` | `Health & Allergies`, defaulting to `Portion` whenever a food is selected and resetting to `Portion` when selecting a different food. Tapping any chip in `CompactHealthStrip` switches to `Health & Allergies`.
  - When `foodHealth === null` (no health profiles or allergens enabled), neither `CompactHealthStrip` nor `HealthSegmentedTabs` / the Health tab is rendered.
  - The `Portion` tab contains only `SERVING UNIT`, `Quantity (<unit>)`, and quick preset chips (with `keyboardShouldPersistTaps="handled"` on the `ScrollView`).
  - The `Health & Allergies` tab renders `HealthInsightsSection` with `hideHeader` and `singleItem`, updating live from the current serving unit and quantity, and preserving the `Health & Allergies settings` link when `plate.length === 0`.
  - The footer (`+ Add to Meal Plate (<kcal> kcal)` and `Log`) remains pinned across both tabs.
- **Quality gates**: `@diana/mobile` typecheck, lint, format check, and unit tests pass cleanly.

## Implementation plan

- [x] **Slice 1 — Extract shared `CompactHealthStrip` & `HealthSegmentedTabs` and adopt in `EntryEditSheet` (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/shared/CompactHealthTabs.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`.
  - **Interfaces**: `CompactHealthStrip`, `HealthSegmentedTabs`, `HealthTabKey`, and `EntryEditSheet` refactored to reuse them without visual or behavioral changes.
- [x] **Slice 2 — Redesign `AddFoodSheet` selected-food portion view with pinned hero card and `Portion` | `Health & Allergies` tabs (`@diana/mobile`)**
  - **Files**: `apps/mobile/src/features/entry/AddFoodSheet.tsx`.
  - **Interfaces**: `AddFoodSheet` selected-food portion view using pinned `Card tone="muted"` hero card, `CompactHealthStrip`, `HealthSegmentedTabs` (`"primary"` = `Portion`, `"health"` = `Health & Allergies`), and live `HealthInsightsSection` with `hideHeader` and `singleItem`.

## Shipped

- Extracted shared `CompactHealthStrip`, `HealthSegmentedTabs`, and `HealthTabKey` in `apps/mobile/src/features/shared/CompactHealthTabs.tsx` and refactored `EntryEditSheet` (`apps/mobile/src/features/timeline/EntryEditSheet.tsx`) to reuse them without visual or behavioral regressions.
- Extended `buildCompactHealthSignals` in `apps/mobile/src/features/shared/healthHelpers.ts` (with unit tests in `apps/mobile/src/features/shared/healthHelpers.test.ts`) to expose `hasDanger` for both sheets.
- Added optional `onFocus` and `onBlur` forwarding to `TextField` (`apps/mobile/src/ui/TextField.tsx`).
- Redesigned the selected-food portion view in `AddFoodSheet` (`apps/mobile/src/features/entry/AddFoodSheet.tsx`) with a pinned compact `Card tone="muted"` hero card, tappable `CompactHealthStrip`, keyboard- and focus-aware hero collapse (supporting web/PWA as well as native), a two-tab segmented control (`Portion` | `Health & Allergies`, resetting to `Portion` per food and hidden when no health preferences are active), a clean `Portion` tab, live `HealthInsightsSection` (`hideHeader` + `singleItem`) on the `Health & Allergies` tab, and a pinned `+ Add to Meal Plate` / `Log` footer across both tabs.
