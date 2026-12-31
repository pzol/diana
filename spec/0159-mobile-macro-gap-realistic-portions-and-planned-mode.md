---
id: 0159-mobile-macro-gap-realistic-portions-and-planned-mode
title: Realistic Single-Meal Portions and Planned Mode in Macro-Gap Finder
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, contracts, macro-gap, suggestions, planning, ux]
---

# Realistic Single-Meal Portions and Planned Mode in Macro-Gap Finder

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0158-mobile-dashboard-macros-quality-and-inline-coach.md](./0158-mobile-dashboard-macros-quality-and-inline-coach.md)

## Brief

### Why

- **"What Should I Eat?" recommends inedible raw ingredients and extreme portions.** On a day with a large remaining protein gap, `MacroGapSheet` suggests `220 g` of dry WPC 80 whey powder, `250 g` of protein bars (~5 bars), and **`250 g` of instant dry baker's yeast** above the user's real habitual meals, destroying trust in the feature.
- **Logging a future hour marks the food as eaten immediately.** Selecting `18:00` or `20:00` in `MacroGapSheet` and tapping `+ Log` commits entries as `status: "eaten"` right away, silently inflating today's consumed totals if the user later changes plans.
- **Filter pills wrap awkwardly on 390px viewports.** Five filter chips wrap onto a second line leaving a lone orphan `Foods` pill.

### What

Deliver **Screen 3B (WF3)** for `MacroGapSheet` (`What Should I Eat?`) and its underlying suggestion engine:

```text
┌──────────────────────────────────────────────────────────┐
│ What Should I Eat?                                   [✕] │
│ Ranked by realistic single-meal fit                      │
│                                                          │
│ REMAINING FOR TODAY                      [560 kcal left] │
│ [P 76g left] [F 26g left] [C 126g left] [Fi 12g left]    │
│                                                          │
│ [High Protein]  [Best Fit]  [High Fiber]  [My Meals]     │
│ Time: [Now (14:00)] [16:00] [18:00 · Plan] [20:00]       │
│ 🕒 18:00 is later today — adds as Planned (confirm ✓)    │
│                                                          │
│ ┌─ PZO Sandwich Dinner [Your Meal · 5×] ───────────────┐ │
│ │ 1 meal · 403 kcal · P 40 · F 10 · C 39   [+ Plan 18] │ │
│ │ Closes 53% of protein gap · 157 kcal left            │ │
│ └──────────────────────────────────────────────────────┘ │
│ ┌─ WPC 80 Protein Shake [1 scoop · 35 g] ──────────────┐ │
│ │ 135 kcal · P 27 · F 2 · C 2              [+ Plan 18] │ │
│ │ Capped to 1 serving · Quick boost                    │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

1. **Human-edible serving cap:**
   - Cap suggested single-food portions to a realistic single-sitting ceiling (`<= 2×` the food's standard serving, or `<= 50 g` protein / `<= 600 kcal` for standalone staple foods, e.g. `1 scoop / 35 g` whey instead of `220 g`), prioritizing the user's own frequent/saved meals before raw staples.
2. **Culinary / raw baking ingredient exclusion:**
   - Exclude standalone raw baking and cooking ingredients (e.g., dry/instant yeast, flour, baking powder, pure cooking oils, salt, vinegar, dry spices) from `MacroGapSheet` standalone food recommendations.
3. **Explicit `Log Eaten` vs. `Plan HH:00` based on selected hour:**
   - When the selected `Time` chip is in the past or within `+60 minutes` of now, commit as `status: "eaten"` with CTA **`+ Log`**.
   - When the selected `Time` chip is `> 60 minutes` in the future (e.g., `18:00` when it is `14:00`), show an inline amber hint (`"18:00 is later today — adds as Planned"`) and label the button **`+ Plan 18:00`**, committing with `status: "planned"` so eaten totals stay accurate until confirmed with `✓`.
4. **Single-row scrollable filter bar:**
   - Render filter pills (`Best Fit`, `High Protein`, `High Fiber`, `Saved Meals`, `Foods`) in a horizontal scrollable strip so they never wrap into an orphan second row on `390px` screens.

### What it costs

No material cost. Pure client-side ranking/filtering and UI update (`apps/mobile`); no API or sync schema changes required.

## Requirements

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
