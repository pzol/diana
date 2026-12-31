---
id: 0158-mobile-dashboard-macros-quality-and-inline-coach
title: Dashboard Today's Macros Planned Bar, Diet Quality Pill, and Inline Macro-Gap Coach
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, dashboard, macros, nutri-score, macro-gap, ux]
---

# Dashboard Today's Macros Planned Bar, Diet Quality Pill, and Inline Macro-Gap Coach

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0107-mobile-meal-nutri-score.md](./0107-mobile-meal-nutri-score.md), [0119-mobile-glycemic-index.md](./0119-mobile-glycemic-index.md), [0148-mobile-meal-insights-sheet-tabbed-redesign.md](./0148-mobile-meal-insights-sheet-tabbed-redesign.md)

## Brief

### Why

- **Dashboard hides planned meals and diet quality, forcing unnecessary tab switching.** On Dashboard, `Today's Macros` shows eaten totals only — a fully pre-planned day reads `0 / 2 170 kcal` — and omits Nutri-Score and Glycemic Load completely, forcing users to switch to `Food Log` (79 observed transitions, avg 61.8s) just to answer *"am I eating healthy today?"*.
- **The Macro-Gap Finder (`What Should I Eat?`) is buried behind an unlabeled header sparkle icon.** Users scanning a protein or fiber shortfall inside `Today's Macros` have no contextual path to meal suggestions.
- **Body Fat trend navigation icon conflicts with the downward trend arrow.** In `WeightTrendCard`, `BODY FAT % 21.5% ↓ -0.3% (7d)` displays a green upward-right `↗` icon directly above the downward `↓` delta.

### What

Deliver **Screen 3A (WF3)** on `DashboardScreen` so users can check eaten + planned intake, diet quality, and next-meal coaching without leaving Dashboard:

```text
┌──────────────────────────────────────────────────────────┐
│ TODAY'S INTAKE                          [ B  GL 64 ▸ ]   │
│ 1 130 +480 plan / 2 170 kcal               LEFT 560 kcal │
│ [██████████████░░░░░░░          ]  ● Eaten  ▤ Planned    │
│                                                          │
│ Protein      Fat          Carbs        Fiber             │
│ 98/174g      34/60g       108/234g     18/30g            │
│ [████░░  ]   [████░░  ]   [███░░   ]   [████░   ]        │
│                                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ ✨ Need +76g protein today                 Ideas →   │ │
│ │    Tap for realistic meals fitting 560 kcal          │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

1. **Planned totals & striped ghost bar on Dashboard `Today's Macros`:**
   - Pass today's planned calorie and macro totals to `MacroSummaryCard` on `DashboardScreen` (matching `TimelineScreen`), showing `+N plan` beside consumed kcal and a translucent/striped planned segment on the calorie and macro bars whenever planned entries exist.
2. **Tappable Diet Quality pill (`Nutri-Score` + `GL`) directly on Dashboard:**
   - When today has eaten entries and `nutriScoreSystem !== "off"` (or `showGlycemicIndex` is enabled), display a compact tappable quality pill (e.g., `B · GL 64 ▸`) in the `Today's Macros` card header that opens `MealInsightsSheet` (`mode: "daily"`) directly from Dashboard.
3. **Contextual inline Macro-Gap coach CTA:**
   - When the user still has meaningful remaining calories and a protein or fiber gap for today, render a compact inline CTA banner inside the bottom of `Today's Macros` (e.g., `Need +76g protein today · Ideas →`) that opens `MacroGapSheet` pre-filtered to the relevant macro (`High Protein` or `High Fiber`).
4. **Fix conflicting Body Fat navigation icon:**
   - Replace the upward-right `↗` icon on the `BODY FAT %` (and `SCALE WEIGHT`) tiles in `WeightTrendCard` with a neutral right chevron (`▸`) so it never contradicts a downward (`↓`) trend delta.

### What it costs

No material cost. Pure client-side mobile UI update (`apps/mobile`); reuses existing `MacroSummaryCard`, `MealInsightsSheet`, and `MacroGapSheet` components with no API or sync changes.

## Requirements

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
