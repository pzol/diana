---
id: 0164-mobile-timeline-ai-meal-header-full-row-tap
title: Full-Row Tap Target on Timeline AI Meal Group Header
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, ai-photo, ux]
---

# Full-Row Tap Target on Timeline AI Meal Group Header

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md)

## Brief

### Why

- **The AI meal photo tap target on the Timeline is too small and easy to miss.** On 390px phone screens, only the `36×36` thumbnail is tappable—below the 44×44pt mobile touch-target guideline—while tapping the meal title directly beside it (e.g., `Oat and Chocolate Muesli Bar` or `Feta and Hummus Bowl with Grilled C...`) does nothing.
- **The header gives no visual cue that the meal photo can be opened.** Because the meal title looks like plain static text with no trailing affordance, users have no clear signal that the row opens the full-screen photo lightbox.

### What

Expand the Timeline AI meal group header into a single full-width tappable row (`minHeight: 44`) whenever the group has a linked `FoodPhoto`, while keeping non-photo meal group pills non-interactive and preserving `selectionMode` behavior.

```text
BEFORE (only 36×36 thumbnail is tappable):
┌──────────────────────────────────────────────────────────┐
│ [36×36]  Oat and Chocolate Muesli Bar                    │
│  ▲ tap    ▲ dead zone (does nothing)                     │
└──────────────────────────────────────────────────────────┘

AFTER (full-row Tappable, minHeight: 44 + subtle cue):
┌──────────────────────────────────────────────────────────┐
│ [36×36]  Oat and Chocolate Muesli Bar               [🖼›] │
│  ◄─────────────── entire row opens lightbox ───────────► │
└──────────────────────────────────────────────────────────┘

NON-PHOTO MEAL GROUP (unchanged, non-interactive):
┌──────────────────────────────────────────────────────────┐
│ ( Afternoon Snack )                                      │
└──────────────────────────────────────────────────────────┘
```

1. **Full-row `Tappable` for photo-backed AI meal group headers:**
   - When `headerPhoto` is present, wrap the `36×36` rounded photo thumbnail, the single-line ellipsized meal title (`numberOfLines={1}`), and a compact trailing photo-zoom affordance inside a single `Tappable` row spanning the full group header width with `minHeight: 44` (meeting the 44pt minimum touch target).
   - Tapping anywhere on the row opens `FoodPhotoLightbox` for `{ photo: headerPhoto, title: group.mealLabel }`.
   - Give the row subtle press feedback (via `Tappable`) and a compact, low-contrast trailing affordance (e.g., muted expand/photo icon + chevron) so the title retains maximum horizontal width on 390px screens while clearly signaling interactivity.
   - Expose a clear accessibility label and hint on the single `Tappable` row (e.g., `label="View meal photo for <mealLabel>"`, `hint="Opens full-size meal photo"`), avoiding nested interactive elements.
2. **Non-photo meal group pills remain non-interactive:**
   - When a meal group has `group.mealLabel` without a `headerPhoto`, continue rendering the static `mealGroupLabelPill` with no `Tappable` wrapper and no zoom affordance.
3. **Clean `selectionMode` behavior:**
   - While `selectionMode` is active, disable the photo-header `Tappable` (`disabled={selectionMode}`) and hide or mute the trailing interactive affordance so taps during multi-select cannot accidentally launch the lightbox over the selection bar.

### What it costs

No material cost. Pure client-side mobile UI change confined to `apps/mobile` (`TimelineScreen` and its tests). Zero API, contract schema, sync, or native dependency changes; 100% backwards-compatible with existing `FoodEntry` and `FoodPhoto` records.

## Requirements

<!-- Filled in Stage 2 (build). -->

## Implementation plan

<!-- Filled in Stage 2 (build). -->

## Shipped

<!-- Filled in Stage 4 (built). -->
