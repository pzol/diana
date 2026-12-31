---
id: 0168-mobile-timeline-share-individual-meal
title: Share Individual Meals & Swipeable Meal Photo Gallery on Timeline
status: spec
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, timeline, meal-share, sharing, ai-photo, gallery, ux]
---

# Share Individual Meals & Swipeable Meal Photo Gallery on Timeline

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0164-mobile-timeline-ai-meal-header-full-row-tap.md](./0164-mobile-timeline-ai-meal-header-full-row-tap.md), [0167-mobile-timeline-nested-button-fix.md](./0167-mobile-timeline-nested-button-fix.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md), [0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md](./0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md)

## Brief

### Why

- **Sharing from the Food Log currently forces sharing the entire hour.** When a user logs a standalone drink or snack (e.g., `Orange juice`) in the same hour as an AI-snapped meal (`Fresh Mixed Fruit Plate`), the only share button sits on the hour header and bundles every entry in that hour together.
- **Individual meals already have visual headers on the Timeline, but no share action.** Users expect to share just the labeled meal group (AI-snapped meal, logged saved meal, recipe, or planned meal) without manually deleting or moving unrelated items out of the hour first.
- **Multi-photo meals clutter the top of the hour with separate thumbnails.** Photos 2–5 of a multi-photo meal currently spill into a separate `hourPhotoRow` thumbnail strip above the meal entries, while tapping the meal header only opens the first photo with no way to swipe through the rest of the meal's photos.

### What

Add individual meal sharing directly on labeled meal group headers (plus multi-select Share), remove the separate photo thumbnail strip above entries in the hour block, and upgrade tapping a photo-backed meal header to open a swipeable photo gallery containing all photos for that meal.

```text
PHOTO-BACKED MEAL GROUP HEADER (two sibling Tappables — no nested buttons):
┌───────────────────────────────────────────────────────┬────┐
│ [36×36]  Fresh Mixed Fruit Plate              [🖼 3 ›] │ ↗  │
│  ◄────── opens swipeable gallery (flex: 1) ─────────► │shre│
└───────────────────────────────────────────────────────┴────┘
  • Pineapple chunks        31.3 g       16 kcal
  • Honeydew & pale melon   47.5 g       17 kcal
  • Watermelon chunks       16.3 g        5 kcal
  (no separate photo strip above the meal entries)

NON-PHOTO LABELED MEAL GROUP HEADER:
┌───────────────────────────────────────────────────────┬────┐
│ ( Afternoon Snack )                                   │ ↗  │
└───────────────────────────────────────────────────────┴────┘

SWIPEABLE GALLERY LIGHTBOX (FoodPhotoLightbox, when 2+ photos):
┌────────────────────────────────────────────────────────────┐
│ Fresh Mixed Fruit Plate                           [✕]      │
│ 1 / 3 · 1024×768 · 84 KB                                   │
│ ┌────────────────────────────────────────────────────────┐ │
│ │               ◄  swipeable photo pages  ►              │ │
│ └────────────────────────────────────────────────────────┘ │
│            [‹ Prev]      ● ○ ○      [Next ›]   [Close]     │
└────────────────────────────────────────────────────────────┘

MULTI-SELECT BAR (when 1+ entries selected):
┌────────────────────────────────────────────────────────────┐
│ [All] 3 selected            [Move] [Copy] [↗] [🗑]         │
└────────────────────────────────────────────────────────────┘
```

1. **Share button on every labeled meal group header (`group.mealLabel`):**
   - For **photo-backed meal groups** (such as AI-snapped meals), render the photo-header `Tappable` (`flex: 1`, `minHeight: 44`, preserving spec 0164's full-row tap target) and a trailing sibling share `Tappable` (`miniIconBtn` with `share` icon) side by side in a row `View`. Because the two `Tappable`s are siblings rather than nested, web nested-button invariants (spec 0167) stay intact.
   - For **non-photo labeled meal groups** (logged saved meals, recipes, planned meals, or AI meals without a stored photo), render the `mealGroupLabelPill` on the left and the same trailing share `Tappable` on the right.
   - Tapping the meal group share button builds a meal bundle from **only `group.entries`** (with the group's `mealLabel` as its title and a distinct bundle `id` scoped to the group), then runs the existing share flow: opens `ShareMealSheet` when signed in with friends, or invokes the OS share link sheet (`shareMealBundle`) otherwise.
   - Hide the meal group share button while `selectionMode` is active (matching the hour header's `!selectionMode` gating).
2. **No individual photo thumbnails above entries; swipeable gallery on meal header tap:**
   - Remove the `hourPhotoRow` thumbnail strip above entries in the Timeline hour block so meal photos are never shown individually above the meal.
   - Collect **all** distinct `FoodPhoto`s linked to a labeled meal group's entries (in `hourPhotos` order) under that meal group (`photosByGroupKey[group.key]`).
   - Show the first photo as the meal header's `36×36` thumbnail; when the meal has 2+ photos, display the photo count alongside the trailing image icon (e.g., `[🖼 3 ›]`) so multi-photo galleries are immediately recognizable.
   - Upgrade `FoodPhotoLightbox` to accept `photos?: readonly FoodPhoto[]` (while keeping single-`photo` callers backwards-compatible): when opened with 2+ photos, users can horizontally swipe/page between photos, see the current `1 / N` counter and pagination dots, and step via Prev/Next controls (for web and accessibility). Single-photo lightboxes render cleanly with no pagination chrome.
   - Any legacy unlabeled entry with a `photoId` remains viewable/removable inside `EntryEditSheet`.
3. **Share action in multi-select mode (`selectionBar`):**
   - Add a `Share` icon button (`IconButton` with `share` icon, disabled when `selectedDayIds.length === 0`) to the Timeline selection bar alongside Move, Copy, and Delete.
   - Tapping Share builds a bundle from the selected entries (using their shared `mealLabel` if all selected entries share one, a single entry's name if one item is selected, or the earliest selected entry's default hour title otherwise), opens `ShareMealSheet` or the OS share link sheet, and exits selection mode cleanly.
4. **Keep existing full-hour sharing intact:**
   - The hour header's existing share button continues sharing all entries in that hour as before.
   - Share in-flight guarding generalizes from a single `sharingHour` to a `sharingKey` so rapid taps on either hour or meal-group share buttons cannot trigger overlapping direct share requests.

### What it costs

No material cost. Pure client-side mobile change in `apps/mobile` (`TimelineScreen`, `mealGroupHelpers`, `FoodPhotoLightbox`, meal-bundle helper, and unit tests). Zero API, contract schema, sync, or native dependency changes; 100% backwards-compatible with existing `SharedMealPayload`, `FoodPhoto`, `POST /api/shares`, and `POST /api/shares/send-to-friend`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be recorded in Stage 4 (`built`)._
