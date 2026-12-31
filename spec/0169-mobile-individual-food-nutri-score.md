---
id: 0169-mobile-individual-food-nutri-score
title: Individual Food Nutri-Score Badges on Entry Edit Sheet & Food Log Cards
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, food-log, nutri-score, entry-edit, ux]
---

# Individual Food Nutri-Score Badges on Entry Edit Sheet & Food Log Cards

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0122-mobile-combined-meal-insights-sheet.md](./0122-mobile-combined-meal-insights-sheet.md), [0162-mobile-entry-edit-unlocked-macros-and-date-picker.md](./0162-mobile-entry-edit-unlocked-macros-and-date-picker.md), [0167-mobile-timeline-nested-button-fix.md](./0167-mobile-timeline-nested-button-fix.md)

## Brief

### Why

- **Individual food cards hide which specific ingredient is helping or hurting a meal's Nutri-Score.** Today Diana shows Nutri-Score badges on the daily summary card and on each hour's meal header, but not on individual Food Log entry cards or inside `EntryEditSheet`. When a meal scores `C` or `D`, users cannot tell at a glance which single food item dragged the score down.
- **`EntryEditSheet` already shows live GI and GL pills in its hero card, making the missing Nutri-Score badge feel inconsistent.** Users editing an individual food's portion or macros see live `kcal`, `P/F/C/Fi`, `GI`, and `GL`, yet get zero Nutri-Score feedback or score breakdown for that item.

### What

Surface individual food Nutri-Score grades (using the user's configured `nutriScoreSystem` from Settings — hidden when `nutriScoreSystem === "off"`) in two places:

1. **`EntryEditSheet` hero card (live & tappable for breakdown):**
   - Compute the live individual food Nutri-Score from the current preview values (`previewKcal`, `previewP`, `previewF`, `previewC`, `previewExtended.fiber`, `previewExtended.sugars`, `previewExtended.saturatedFat`, `previewExtended.salt`, `nextTotalGrams`) via `computeMealNutriScore(aggregateMealNutriScoreInput([...]), foodLogState.nutriScoreSystem)` so editing portions, fiber, or macros updates the grade in real time.
   - Render `<NutriScoreBadge size="sm" onPress={...} />` in the hero card's badge row alongside `GI` and `GL` pills (and still render the badge row when `showGlycemicIndex` is off as long as Nutri-Score is computed).
   - Tapping the hero `NutriScoreBadge` opens `MealInsightsSheet` for that individual food item (`title: liveName`, live `macros`, `nutriScore`, optional `healthSummary`), allowing users to inspect the exact positive/negative Nutri-Score breakdown.

```text
┌──────────────────────────────────────────────────────────┐
│ [🥚] 195 kcal                         [P 17g] [F 14g]    │
│      130 g                            [C  2g] [Fi 0g]    │
│ [ A ] [ GI 0 · Low ] [ GL 0 · Low ]                      │
└──────────────────────────────────────────────────────────┘
   └─ Tap badge → opens MealInsightsSheet for this food
```

2. **Individual Food Log timeline entry cards (`TimelineScreen`):**
   - When `state.nutriScoreSystem !== "off"`, compute the entry's Nutri-Score via `computeMealNutriScore(aggregateMealNutriScoreInput([entry]), state.nutriScoreSystem)` (respecting resolved extended nutrients when available, and marking `~` when estimated).
   - Render a compact **non-interactive** `<NutriScoreBadge grade={...} isEstimated={...} size="sm" />` (no `onPress`, preserving Spec 0167's zero-nested-`<button>` invariant inside the entry card's `<Tappable>`) inline beside the food title (before any `Planned` badge) or beside the calorie figure so it never crowds or truncates macro readouts on 390px screens.
   - Tapping the entry card continues to open `EntryEditSheet`, where the user can tap the Nutri-Score badge for the full breakdown.

```text
┌──────────────────────────────────────────────────────────┐
│ [🥚] Hard-boiled eggs  [A]                     195 kcal  │
│      130 g                                   P17 F14 C2  │
└──────────────────────────────────────────────────────────┘
```

#### Edge Cases & Rules

- **Nutri-Score disabled (`nutriScoreSystem === "off"`):** Neither `EntryEditSheet` nor individual timeline entry cards render a Nutri-Score badge.
- **Zero-calorie / non-scorable items (e.g., water, black coffee, 0 kcal):** `computeMealNutriScore` returns `null`, so no badge is rendered.
- **Quick-add entries:** Scored identically if `kcal > 0` (marked estimated `~` when extended nutrients are absent), matching meal-header behavior.
- **Zero nested `<button>`s:** Timeline entry cards render `<NutriScoreBadge>` without `onPress` so `nestedButtonInvariant.test.ts` remains green; `EntryEditSheet` hero `<NutriScoreBadge onPress={...} />` sits inside a non-button `<Card>`.

### What it costs

No material cost. Pure client-side UI addition in `apps/mobile` reusing the existing `computeMealNutriScore`, `aggregateMealNutriScoreInput`, `NutriScoreBadge`, and `MealInsightsSheet` primitives. Zero API, contract schema, sync, or native dependency changes.

## Requirements

_Populated in Stage 2 (`build`)._

## Implementation plan

_Populated in Stage 2 (`build`)._

## Shipped

_Populated in Stage 4 (`built`)._
