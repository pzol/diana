---
id: 0168-mobile-timeline-hour-header-cleanup
title: Hide Timeline health check pills and collapse hour actions into overflow menu
status: release
build: 72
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

- **R1 — Hide `MealHealthPill` on populated hour headers:** `TimelineScreen` does not render `MealHealthPill` (such as `? Check`, `? <Allergen>`, `✓ Fit`, etc.) inline in `hourPopulatedHeader`. `hourHealthSummary` remains computed and passed to `MealInsightsSheet` so users can still inspect health profile and allergen details from Meal Insights.
- **R2 — Compact hour header actions (`•••` and `+`):** In `hourTools` (when `!selectionMode`), `TimelineScreen` renders only the `•••` (`dots`) overflow button and the `+` (`plus`) add-food button on the right (plus the existing `Eaten` confirmation chip when `plannedInHour.length > 0 && !isFutureDay`). The `+` button remains anchored at the rightmost position.
- **R3 — Hour actions overflow `Sheet`:** Tapping `•••` opens a `Sheet` titled `"<HH:00> actions"` (e.g. `"08:00 actions"`) displaying tappable rows for:
  1. **Share meal** (`share`) — opens `ShareMealSheet` for the hour's meal bundle.
  2. **Save as meal** / **Edit saved meal** (`bookmark` / `bookmarkCheck`, reflecting `bundle.saved`) — opens `EditMealSheet` for the hour's meal bundle.
  3. **Copy or move meal** (`copy`) — opens `CopyMoveSheet` for the hour.
  4. **Meal insights** (`sparkle`, shown only when Nutri-Score, GL, or health summary is available) — opens `MealInsightsSheet` (defaulting to `"health"` when only health summary is available, otherwise `"primary"`).
  5. **Delete meal** (`trash`, danger tint) — runs `handleDeleteHour` (preserving single-item undo and multi-item confirmation dialog).
  Selecting any action closes the hour actions sheet first. Changing `selectedDate`, entering `selectionMode`, or switching to a friend's log also closes the sheet.
- **R4 — Pure helper tests & zero regressions:** Hour overflow menu items, labels, icons, tones, and conditional `Meal insights` visibility are driven by a pure helper covered by unit tests; swipe-to-delete on the hour header, `selectionMode`, and nested-button invariants continue passing without API or contract changes.

## Implementation plan

- [x] **Slice 1 — Add `hourActionsHelpers` pure helper and unit tests.**
  - *Files:* `apps/mobile/src/features/timeline/hourActionsHelpers.ts`, `apps/mobile/src/features/timeline/hourActionsHelpers.test.ts`
  - *Interfaces:* `HourActionItem` discriminated union (`share` | `save-meal` | `copy-move` | `insights` | `delete`) and `buildHourActionItems({ hour, itemCount, isSavedMeal, hasInsights, insightsTab })`
- [x] **Slice 2 — Hide `MealHealthPill` in `TimelineScreen` hour header, collapse `hourTools` to `•••` + `+`, and wire the hour actions `Sheet`.**
  - *Files:* `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - *Interfaces:* remove `MealHealthPill` import/render in `hourPopulatedHeader`; replace inline share/bookmark/copy/trash buttons in `hourTools` with a `dots` overflow button + `plus` button; add `hourActionsTarget` state and `Sheet` rendering `buildHourActionItems(...)` rows with danger styling on `delete`

## Shipped

- Removed inline `MealHealthPill` (`? Check`, etc.) rendering from populated Food Log hour headers in `TimelineScreen`, while keeping health profile evaluation accessible inside `MealInsightsSheet`.
- Collapsed inline populated-hour header actions to a `•••` overflow button and rightmost `+` button (preserving the `Eaten` chip for planned hours on non-future days).
- Added pure helper `hourActionsHelpers.ts` (with unit tests) and wired the `<HH:00> actions` overflow `Sheet` for **Share meal**, **Save as meal / Edit saved meal**, **Copy or move meal**, conditional **Meal insights**, and danger-tinted **Delete meal**, using `useModalHandoff` for reliable iOS sheet transitions and resetting menu state if the hour becomes empty.
