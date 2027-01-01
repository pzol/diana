---
id: 0177-mobile-ai-photo-per-photo-portion-scaling
title: AI Photo Review — Per-Photo Overflow Scaling, Swipe-to-Delete & Photo Gallery
status: release
build: 77
created: 2027-01-01
updated: 2027-01-01
owner: pzol
tags: [mobile, ai-photo, review, food-log, scaling, gallery, ux]
---

# AI Photo Review — Per-Photo Overflow Scaling, Swipe-to-Delete & Photo Gallery

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0165-mobile-ai-photo-review-compact-rows-and-polish.md](./0165-mobile-ai-photo-review-compact-rows-and-polish.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0170-mobile-timeline-share-individual-meal.md](./0170-mobile-timeline-share-individual-meal.md)

## Brief

### Why

- **Multi-photo AI reviews only allow scaling the entire meal at once, not an individual dish.** When a meal includes several photos—such as a shared pitcher of sangria (Photo 1), a plate of two shredded beef tacos (Photo 2), and a single grilled chicken taco (Photo 3)—eating one of the two beef tacos (`½×`) or a third of the pitcher (`⅓×`) forces the user to manually recalculate and edit grams on every ingredient row one by one.
- **Current preset multipliers top out at `1.25×` and omit common dish multiples and fractions.** Users who eat two of a photographed dish (`2×`) or split a pitcher three ways (`0.33×`) have no quick way to scale a whole dish without manual per-ingredient math.
- **Always-visible per-photo scale bars would clutter multi-photo reviews, item removal lacks fast swipe-to-delete with undo, and group photo thumbnails cannot open a gallery.** Users need compact headers that hide per-photo scaling behind a `•••` menu, fast swipe-left deletion with an Undo snackbar on unwanted items, and a tappable swipeable photo gallery when tapping any photo thumbnail in Review.

### What

Upgrade `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` and `apps/mobile/src/features/entry/aiFoodHelpers.ts`) with four tightly integrated, client-side UX improvements (zero API or contract changes):

```text
┌──────────────────────────────────────────────────────────┐
│ ┌─ WHOLE MEAL SCALE ────────────────── Mixed · 10 items┐ │
│ │ [ ¼× ] [ ½× ] [ ¾× ] [ 1× ] [ 1.5× ] [ 2× ] [ ×… ]   │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [🍷⤢] Photo 1 · Red Sangria Pitcher     314 kcal  [•••]  │
│   [✓] Red sangria          350 g · 263 kcal       [Ed ▾] │
│   [✓] Orange & Lemon Slices 50 g ·  21 kcal       [Ed ▾] │
│   [✓] Mixed Berries         60 g ·  30 kcal       [Ed ▾] │
│                                                          │
│ [🌮⤢] Photo 2 · Shredded Beef Tacos [½×] 399 kcal [•••]  │
│ ┌─ SCALE PHOTO 2 · 5 ITEMS ────────────────────── Done ┐ │
│ │ [ ¼× ] [● ½× ] [ ¾× ] [ 1× ] [ 1.5× ] [ 2× ] [ ×… ]  │ │
│ └──────────────────────────────────────────────────────┘ │
│   [✓] Crispy corn taco shells 27.5 g · 130 kcal   [Ed ▾] │
│   [✓] Shredded beef in chili    85 g · 155 kcal   [Ed ▾] │
│   [← swiped row: Mexican crema …       ][ 🗑 Delete ]    │
│                                                          │
│ [🌯⤢] Photo 3 · Grilled Chicken Taco    209 kcal  [•••]  │
│   [✓] Corn Tortilla             35 g ·  76 kcal   [Ed ▾] │
│   [✓] Grilled Seasoned Chicken  70 g · 133 kcal   [Ed ▾] │
├──────────────────────────────────────────────────────────┤
│ Removed "Mexican crema / sour cream dip"        [ Undo ] │
│ [ 📷 Retake ]  [        + Add to Meal Plate            ] │
│ [             ✓ Log Now (10 · 922 kcal)                ] │
└──────────────────────────────────────────────────────────┘
```

1. **Per-photo portion scaler hidden behind `•••` menu:**
   - Whenever Review contains more than one photo group (`reviewPhotoGroups.length > 1`), each photo group header stays a single compact row showing:
     - Tappable photo thumbnail (`Photo N`).
     - `Photo N · <mealTitle>` (`numberOfLines={1}`).
     - Right-aligned live checked-item calorie subtotal (e.g. `314 kcal`), prefixed by a tappable emerald active-scale pill (`½×`, `2×`, `0.33×`, etc.) whenever that group's scale is not `1×`.
     - Compact **`•••`** overflow button.
   - Tapping **`•••`** (or the active scale pill) toggles a sleek collapsible scale tray directly below that photo group header (`Scale Photo N · K items` + `Done` + `¼× · ½× · ¾× · 1× · 1.5× · 2× · ×…`). Opening one group's menu closes any other open group menu so the list stays tidy.
   - Single-photo reviews (`reviewPhotoGroups.length === 1`) keep only the top Whole Meal Scale card (upgraded with the same expanded presets and custom `×…` chip).
2. **Expanded multipliers (`¼× · ½× · ¾× · 1× · 1.5× · 2×` + custom `×…`) & lossless baseline math:**
   - Presets across both Whole Meal Scale and per-photo scale trays are `0.25`, `0.5`, `0.75`, `1`, `1.5`, `2`, plus an inline `×…` custom multiplier chip accepting `0.1`–`10` (`.` or `,` decimals, e.g. `0.33` or `3`).
   - Each photo group tracks its own scale independently, computing grams losslessly from each item's `1×` `baselineGrams` (`round(baselineGrams × scale, 1)`, clamped `[0.1, 5000]`).
   - Tapping Whole Meal Scale applies uniformly to all photo groups; scaling an individual group leaves other groups untouched and clears the Whole Meal Scale active highlight while groups have mixed scales (`Mixed · N items`).
   - Manually editing an item's grams updates its `baselineGrams` normalized by its own photo group's active scale and clears only that group's preset highlight.
   - Re-checking an unchecked item re-applies its own photo group's active scale; groups with 0 checked items disable their scale chips with muted styling.
   - Appending a new photo via `+ Photo` initializes the new photo group at `1×` (or the uniform whole-meal scale if all existing groups share one).
3. **Swipe-to-delete on AI Review item rows with Undo:**
   - Swiping an item row left reveals a red **Delete** action (using `react-native-gesture-handler` `ReanimatedSwipeable` / `Swipeable` consistent with existing swipe-to-delete rows in Diana).
   - Deleting an item removes it from Review immediately (updating group subtotals, whole-meal totals, and `Log Now` count) and shows an **Undo** bar directly above the footer (`Removed "<name>" · [Undo]`).
   - Tapping **Undo** restores the item at its exact previous index with its exact edited grams, baseline, and selection state intact. Deleting another item replaces the undo target; closing or retaking clears it.
4. **Tap any photo thumbnail to open a swipeable photo gallery:**
   - Tapping the top Review summary thumbnail OR any `Photo N` group header thumbnail opens the full-screen swipeable `FoodPhotoLightbox` starting at the tapped photo (`N / M` counter, meal title, swipe left/right between all captured batch photos, dot indicators, and close button).

#### Worked Example

- User scans 3 photos: Photo 1 (Sangria Pitcher, `314 kcal`), Photo 2 (2 Shredded Beef Tacos, `797 kcal`), Photo 3 (Grilled Chicken Taco, `209 kcal`).
- User taps **`•••`** on Photo 2 → taps **`½×`** → Photo 2's 5 rows halve losslessly (`55→27.5g`, `170→85g`, `60→30g`, `70→35g`, `50→25g`), header shows `½× · 399 kcal`, top scaler reads `Mixed · 10 items`.
- User swipes left on *Mexican crema / sour cream dip* and taps **Delete** → item disappears, Photo 2 subtotal drops to `337 kcal`, bottom snackbar shows `Removed "Mexican crema / sour cream dip" · [Undo]`. Tapping **Undo** restores it in place (`30 g · 62 kcal`, Photo 2 back to `399 kcal`).
- User taps the thumbnail on **Photo 2** → swipeable gallery opens at `2 / 3`, allowing left/right swipes to inspect Photo 1 and Photo 3.

### What it costs

No material cost. Pure client-side mobile UX change (`apps/mobile`); zero API, contract, database, or native dependency changes, and 100% backwards-compatible with existing AI recognition payloads and stored `FoodPhoto` records.

## Requirements

1. **Expanded portion multipliers & custom `×…` input:**
   - `AI_PORTION_SCALE_PRESETS` contains `0.25` (`¼×`), `0.5` (`½×`), `0.75` (`¾×`), `1` (`1×`), `1.5` (`1.5×`), and `2` (`2×`).
   - A custom multiplier parser accepts decimal values in `[0.1, 10]` (`.` or `,` decimal separators, rounded to 2 decimal places) and rejects invalid/out-of-range inputs cleanly.
   - Both the top Whole Meal Scale card and per-photo scale trays support all 6 presets plus the inline `×…` custom chip (displaying the active custom multiplier like `0.33×` when active).
2. **Per-photo lossless scaling hidden behind `•••` menu:**
   - When `reviewPhotoGroups.length > 1`, each photo group header stays a single compact row displaying the photo thumbnail, `Photo N · <mealTitle>`, live checked-item kcal subtotal, a tappable active-scale pill (`½×`, `2×`, `0.33×`) whenever that group's scale ≠ `1`, and a compact `•••` button.
   - Tapping `•••` (or the active scale pill) toggles a collapsible scale tray directly beneath that photo group header; opening one group's tray closes any other open group tray.
   - Scaling a photo group updates only checked items in that group losslessly from their `1×` `baselineGrams`; other photo groups remain unchanged.
   - Tapping Whole Meal Scale applies uniformly to all photo groups; scaling an individual group clears the top Whole Meal Scale highlight (`Mixed · N items`) until all groups share the same scale again.
   - Manually editing an item's grams normalizes its `baselineGrams` using its own group's active scale and clears only that group's preset highlight. Re-checking an item re-applies its own group's active scale. Groups with 0 checked items disable their scale chips.
   - Single-photo reviews (`reviewPhotoGroups.length === 1`) keep only the top Whole Meal Scale card.
3. **Swipe-to-delete item rows with timed Undo:**
   - Each AI Review item card is wrapped in `SwipeToDeleteRow` (disabled only while that row is expanded for editing so text selection isn't fought by horizontal gestures).
   - Deleting an item removes it immediately from Review, updates group & whole-meal totals, and triggers a timed Undo snackbar (`useTimedUndo`) directly above the Review footer (`Removed "<name>" · Undo`).
   - Tapping **Undo** restores the item at its exact previous index with its exact edited grams, baseline, and selection state. Retaking, closing, or switching views clears pending undo state.
4. **Tap any photo thumbnail to open swipeable photo gallery:**
   - Tapping the top Review summary thumbnail OR any `Photo N` group header thumbnail opens `FoodPhotoLightbox` in inline multi-photo gallery mode (`photos` = all Review batch photos with image data, `initialIndex` = tapped photo's index), supporting left/right swiping between all photos in the batch.

## Implementation plan

- [x] **Slice 1 — Pure scaling, custom multiplier, group subtotal, swipe-delete/undo, and gallery helpers + unit tests**
  - Files: `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`
  - Interfaces: Update `AI_PORTION_SCALE_PRESETS` (6 presets: `0.25..2`), add `parseCustomPortionScale`, `formatPortionScaleLabel`, `isCustomPortionScale`, `applyGroupPortionScale`, `deriveUniformGroupScale`, `summarizePhotoGroup`, `formatWholeMealScaleHelper` (mixed-state support), `removeEditableAiItemAt` / `restoreEditableAiItem`, and `buildReviewGalleryPhotos`. Keep `applyWholeMealPortionScale` backwards-compatible.
- [x] **Slice 2 — `AiFoodPhotoSheet` UI wiring: `•••` per-photo scale tray, custom `×…` bar, `SwipeToDeleteRow` + `useTimedUndo`, and multi-photo `FoodPhotoLightbox` gallery**
  - Files: `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`
  - Interfaces: Replace single `appliedScale`/`portionScale` with per-group scale state (`groupScales`, `openScaleMenuPhotoId`, `customScaleTarget` + input text), wire `•••` overflow button + collapsible scale tray + live group kcal subtotal + active scale pill on multi-photo headers, wrap collapsed item cards in `SwipeToDeleteRow` with `useTimedUndo` snackbar above `reviewFooter`, and make every photo thumbnail open multi-photo `FoodPhotoLightbox` at that photo's index.

## Shipped

- Expanded `AI_PORTION_SCALE_PRESETS` in `apps/mobile/src/features/entry/aiFoodHelpers.ts` to 6 presets (`¼×`, `½×`, `¾×`, `1×`, `1.5×`, `2×`) and added lossless per-group scaling, custom multiplier parsing (`0.1`–`10`), uniform/mixed scale derivation, group subtotal summaries, uniform scale map builder, swipe-delete/undo restore helpers, and multi-photo gallery builders, backed by 74 unit tests in `aiFoodHelpers.test.ts`.
- Updated `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` to add per-photo `•••` overflow scale trays (with tappable emerald active-scale pills and live kcal subtotals) on multi-photo headers, inline `×…` custom multiplier inputs, `SwipeToDeleteRow` (`cornerRadius={radius.lg}`, opaque card surface) with timed `Undo` snackbar above the footer, and tappable photo thumbnails opening inline multi-photo `FoodPhotoLightbox` at the tapped photo.
