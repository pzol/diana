---
id: 0168-mobile-timeline-hour-header-cleanup
title: Hide Timeline health check pills and collapse hour actions into overflow menu
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, ux, health]
---

# Hide Timeline health check pills and collapse hour actions into overflow menu

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0150-mobile-timeline-single-top-bar.md](./0150-mobile-timeline-single-top-bar.md), [0128-mobile-meal-health-profiles-and-allergens.md](./0128-mobile-meal-health-profiles-and-allergens.md), [0146-mobile-delete-whole-meal.md](./0146-mobile-delete-whole-meal.md)

## Brief

### Why

- **Noisy `? Check` health pills clutter populated hour headers.** When health profiles or allergens are enabled, generic and AI-logged foods frequently have unverified ingredients, causing a `? Check` warning pill (`MealHealthPill`) to appear on almost every meal slot in the Food Log timeline.
- **Five inline action buttons crowd the right side of every populated hour header.** Showing `Share`, `Save/Bookmark`, `Copy/Move`, `Delete`, and `+` side by side leaves little horizontal room for the calorie badge, Nutri-Score, GL pill, and macro summary, forcing multi-line wrapping on mobile screens and giving destructive/infrequent actions equal prominence with adding food.

### What

Clean up the populated hour header in `TimelineScreen` so it shows only the primary signals on the left and two compact action buttons (`...` and `+`) on the right, moving secondary hour actions into a `Sheet` matching the Day actions menu pattern from Spec 0150.

```text
BEFORE:
┌──────────────────────────────────────────────────────────┐
│ [541 kcal] [C] [~GL 16.2]       [↗] [🔖] [📋] [🗑] [+]   │
│ [? Check]  P 28 · F 31 · C 37 · Fi 4g                    │
└──────────────────────────────────────────────────────────┘

AFTER:
┌──────────────────────────────────────────────────────────┐
│ [541 kcal] [C] [~GL 16.2]                      [•••] [+] │
│ P 28 · F 31 · C 37 · Fi 4g                               │
└──────────────────────────────────────────────────────────┘

"•••" Hour actions sheet (e.g. "08:00 actions"):
┌──────────────────────────────────────────────────────────┐
│  08:00 actions                                      [✕]  │
│  ──────────────────────────────────────────────────────  │
│  ↗   Share meal               Share this meal            │
│  🔖  Save as meal             Save 08:00 to My Meals     │  (or "Edit saved meal")
│  📋  Copy or move meal        Copy or move all items     │
│  🛡  Meal insights            Nutri-Score, GL & health   │  (when insights available)
│  🗑  Delete meal              Remove all items from 08:00│  (danger tint)
└──────────────────────────────────────────────────────────┘
```

1. **Remove `MealHealthPill` from populated hour headers in `TimelineScreen`:**
   - Do not render `MealHealthPill` (`? Check`, `? <Allergen>`, `✓ Fit`, etc.) inline in `hourPopulatedHeader`.
   - Keep `hourHealthSummary` computed and passed into `MealInsightsSheet` so the full Health & Allergies breakdown remains accessible whenever the user opens meal insights (via Nutri-Score badge, GL pill, or the hour `•••` menu).
2. **Collapse secondary hour actions into a `•••` overflow menu, keeping `+` visible:**
   - In `hourTools`, show only the `•••` (`dots`) overflow button and the `+` (`plus`) button (plus the existing `Eaten` confirmation chip when the hour has planned items on today or a past day).
   - Keep `+` anchored at the rightmost position, matching the `+` alignment of empty hour slots.
   - Tapping `•••` opens a `Sheet` (modeled on the `"Day actions"` `Sheet`) containing the secondary hour actions:
     - **Share meal** (`share`) — opens `ShareMealSheet` for the hour's meal bundle.
     - **Save as meal** / **Edit saved meal** (`bookmark` / `bookmarkCheck`) — opens `EditMealSheet` for the hour's meal bundle.
     - **Copy or move meal** (`copy`) — opens `CopyMoveSheet` for the hour.
     - **Meal insights** (when Nutri-Score, GL, or health summary is available) — opens `MealInsightsSheet` so health profiles remain reachable even if Nutri-Score and GL pills are disabled.
     - **Delete meal** (`trash`, danger accent) — triggers `handleDeleteHour` (confirmation/undo flow unchanged).
   - Selecting any action closes the hour actions sheet before triggering the target sheet or action.
   - Swipe-to-delete on the hour header and `selectionMode` behavior remain unchanged.

### What it costs

- **One extra tap for secondary hour actions:** `Share`, `Save/Edit meal`, `Copy/Move`, and `Delete` move from 1 tap to 2 taps (`•••` → action) in exchange for a calmer, less crowded timeline header and lower risk of accidental taps on Delete.
- **Mobile UI-only change:** Confined to `apps/mobile` (`TimelineScreen` and a pure helper + unit tests). No API, sync, database, or `@diana/contracts` changes.

## Requirements

TBD in Stage 2 (`build`).

## Implementation plan

TBD in Stage 2 (`build`).

## Shipped

TBD in Stage 4 (`built`).
