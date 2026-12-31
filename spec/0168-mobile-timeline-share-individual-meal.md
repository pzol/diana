---
id: 0168-mobile-timeline-share-individual-meal
title: Share Individual Labeled Meals & Selected Entries from Timeline
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, meal-share, sharing, ai-photo, ux]
---

# Share Individual Labeled Meals & Selected Entries from Timeline

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0164-mobile-timeline-ai-meal-header-full-row-tap.md](./0164-mobile-timeline-ai-meal-header-full-row-tap.md), [0167-mobile-timeline-nested-button-fix.md](./0167-mobile-timeline-nested-button-fix.md), [0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md](./0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md)

## Brief

### Why

- **Sharing from the Food Log currently forces sharing the entire hour.** When a user logs a standalone drink or snack (e.g., `Orange juice`) in the same hour as an AI-snapped meal (`Fresh Mixed Fruit Plate`), the only share button sits on the hour header and bundles every entry in that hour together.
- **Individual meals already have visual headers on the Timeline, but no share action.** Users expect to share just the labeled meal group (AI-snapped meal, logged saved meal, recipe, or planned meal) without manually deleting or moving unrelated items out of the hour first.
- **Sharing a custom subset of entries is not possible from multi-select.** Long-pressing entries opens the selection bar with Move, Copy, and Delete, but offers no way to share selected items when they are unlabeled or only part of a meal.

### What

Add individual meal sharing directly on labeled meal group headers in the Food Log timeline, plus a Share action in multi-select mode, reusing the existing `ShareMealSheet` (send to Diana friend / OS share link) and direct link-sharing flow without any API or contract changes.

```text
PHOTO-BACKED MEAL GROUP HEADER (two sibling Tappables — no nested buttons):
┌───────────────────────────────────────────────────────┬────┐
│ [36×36]  Fresh Mixed Fruit Plate                [🖼›] │ ↗  │
│  ◄────────── opens photo lightbox (flex: 1) ────────► │shre│
└───────────────────────────────────────────────────────┴────┘
  • Pineapple chunks        31.3 g       16 kcal
  • Honeydew & pale melon   47.5 g       17 kcal
  • Watermelon chunks       16.3 g        5 kcal

NON-PHOTO LABELED MEAL GROUP HEADER:
┌───────────────────────────────────────────────────────┬────┐
│ ( Afternoon Snack )                                   │ ↗  │
└───────────────────────────────────────────────────────┴────┘

MULTI-SELECT BAR (when 1+ entries selected):
┌────────────────────────────────────────────────────────────┐
│ [All] 3 selected            [Move] [Copy] [↗] [🗑]         │
└────────────────────────────────────────────────────────────┘
```

1. **Share button on every labeled meal group header (`group.mealLabel`):**
   - For **photo-backed meal groups** (such as AI-snapped meals), render the photo-header `Tappable` (`flex: 1`, `minHeight: 44`, preserving spec 0164's full-row lightbox tap target) and a trailing sibling share `Tappable` (`miniIconBtn` with `share` icon) side by side in a row `View`. Because the two `Tappable`s are siblings rather than nested, web nested-button invariants (spec 0167) stay intact.
   - For **non-photo labeled meal groups** (logged saved meals, recipes, planned meals, or AI meals without a stored photo), render the `mealGroupLabelPill` on the left and the same trailing share `Tappable` on the right.
   - Tapping the meal group share button builds a meal bundle from **only `group.entries`** (with the group's `mealLabel` as its title and a distinct bundle `id` scoped to the group), then runs the existing share flow: opens `ShareMealSheet` when signed in with friends, or invokes the OS share link sheet (`shareMealBundle`) otherwise.
   - Hide the meal group share button while `selectionMode` is active (matching the hour header's `!selectionMode` gating).
2. **Share action in multi-select mode (`selectionBar`):**
   - Add a `Share` icon button (`IconButton` with `share` icon, disabled when `selectedDayIds.length === 0`) to the Timeline selection bar alongside Move, Copy, and Delete.
   - Tapping Share builds a bundle from the selected entries (using their shared `mealLabel` if all selected entries share one, a single entry's name if one item is selected, or the earliest selected entry's default hour title otherwise), opens `ShareMealSheet` or the OS share link sheet, and exits selection mode cleanly.
3. **Keep existing full-hour sharing intact:**
   - The hour header's existing share button continues sharing all entries in that hour as before.
   - Share in-flight guarding generalizes from a single `sharingHour` to a `sharingKey` so rapid taps on either hour or meal-group share buttons cannot trigger overlapping direct share requests.

### What it costs

No material cost. Pure client-side mobile change in `apps/mobile` (`TimelineScreen`, meal-bundle helper, and unit tests). Zero API, contract schema, sync, or native dependency changes; 100% backwards-compatible with existing `SharedMealPayload`, `POST /api/shares`, and `POST /api/shares/send-to-friend`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be recorded in Stage 4 (`built`)._
