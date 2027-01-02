---
id: 0180-mobile-ai-photo-review-remove-photo
title: AI Photo Review — Remove Photo from Per-Photo Overflow Menu
status: spec
created: 2027-01-02
updated: 2027-01-02
owner: pzol
tags: [mobile, ai-photo, review, food-log, ux]
---

# AI Photo Review — Remove Photo from Per-Photo Overflow Menu

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0177-mobile-ai-photo-per-photo-portion-scaling.md](./0177-mobile-ai-photo-per-photo-portion-scaling.md), [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0166-mobile-ai-photo-review-thumbnail-and-edge-states.md](./0166-mobile-ai-photo-review-thumbnail-and-edge-states.md)

## Brief

### Why

- **Multi-photo AI snaps have no quick way to drop an unwanted photo during Review.** If the user snapped an accidental extra shot, a duplicate angle, or a dish they decided not to eat, they have to swipe-delete or uncheck every recognized item in that photo one by one.
- **Even after removing all items of a photo, the photo itself stays attached to the batch.** It continues occupying a batch photo slot (blocking `+ Photo` at the batch limit) and remains visible in the Review photo gallery.
- **The per-photo `•••` overflow menu already groups photo-level actions.** Putting **Remove photo** inside that same menu keeps headers compact while making whole-photo removal one tap away—with safe Undo recovery.

### What

Add a **Remove photo** action inside the per-photo `•••` overflow tray on `AiFoodPhotoSheet` Review (`apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` and `apps/mobile/src/features/entry/aiFoodHelpers.ts`), backed by the existing timed **Undo** snackbar (pure client-side mobile change; zero API or contract changes):

```text
┌──────────────────────────────────────────────────────────┐
│ [🌮⤢] Photo 2 · Shredded Beef Tacos [½×] 399 kcal [•••]  │
│ ┌─ SCALE PHOTO 2 · 5 ITEMS ────────────────────── Done ┐ │
│ │ [ ¼× ] [● ½× ] [ ¾× ] [ 1× ] [ 1.5× ] [ 2× ] [ ×… ]  │ │
│ │ ──────────────────────────────────────────────────── │ │
│ │ [ 🗑 Remove photo                                  ] │ │
│ └──────────────────────────────────────────────────────┘ │
│   [✓] Crispy corn taco shells 27.5 g · 130 kcal   [Ed ▾] │
│   [✓] Shredded beef in chili    85 g · 155 kcal   [Ed ▾] │
├──────────────────────────────────────────────────────────┤
│ Removed "Photo 2 · Shredded Beef Tacos"         [ Undo ] │
│ [ 📷 Retake ]  [        + Add to Meal Plate            ] │
│ [             ✓ Log Now (5 · 523 kcal)                 ] │
└──────────────────────────────────────────────────────────┘
```

1. **Remove photo action inside the `•••` tray (multi-photo Review):**
   - Whenever `reviewPhotoGroups.length > 1` (the `•••` overflow menu is shown), render a destructive **Remove photo** action row (trash icon + danger text) below a subtle hairline divider inside that photo's open `•••` tray.
   - Single-photo reviews (`reviewPhotoGroups.length === 1`) continue to omit the per-photo `•••` menu; discarding the only photo remains handled by the existing **Retake** action in the footer.
2. **Immediate removal with clean state reconciliation:**
   - Tapping **Remove photo** immediately:
     - Removes all `EditableAiFoodItem` rows belonging to that photo from Review.
     - Removes the photo from `viewState.batchPhotos`, `batchPhotos`, and `viewState.photoMetaById`, re-numbering remaining `photoMetaById` entries (`1..N`) so `Photo N` headers and gallery indices stay contiguous.
     - Removes that photo's scale entries from `groupScales` / `appliedGroupScales`, closes the open `•••` tray (and custom scale input if open for that photo), and clears `expandedItemIds` for its removed items.
     - Updates whole-meal totals, `mealTitle`, `uniformScale` / mixed state, primary summary thumbnail, gallery photos, and frees a `+ Photo` batch slot against `MAX_AI_BATCH_PHOTOS`.
     - Excludes the removed photo from saved/synced `storagePhotosById` when the user taps **Log Now** or **Add to Meal Plate**.
3. **Timed Undo recovery (consistent with item swipe-to-delete):**
   - Removing a photo schedules the existing timed Undo snackbar directly above the Review footer (`Removed "Photo N · <mealTitle>" · [Undo]`).
   - Tapping **Undo** restores the removed photo in `batchPhotos` at its original index, restores its `photoMetaById` entry (and original `1..N` photo numbering), restores all of its removed `EditableAiFoodItem` rows at their exact previous indices (preserving edits, baselines, and selection state), and restores its `groupScales` / `appliedGroupScales`.
   - Deleting an item or removing another photo replaces the pending undo target; scaling, appending a photo, retaking, or closing clears it (matching existing Undo rules).

#### Worked Example

- User snaps 3 photos: Photo 1 (Sangria Pitcher, `314 kcal`), Photo 2 (Shredded Beef Tacos, scaled to `½×`, `399 kcal`), Photo 3 (Grilled Chicken Taco, `209 kcal`).
- User taps **`•••`** on Photo 2 → taps **Remove photo**.
- Photo 2 and its 5 items disappear immediately; Photo 3 re-numbers to **Photo 2**; the whole-meal total drops from `922 kcal` to `523 kcal`; the top Whole Meal Scale returns from `Mixed` to uniform `1×`; `+ Photo` slot count drops from `3/5` to `2/5`; the snackbar shows `Removed "Photo 2 · Shredded Beef Tacos" · [Undo]`.
- User taps **Undo** → Photo 2 and all 5 items reappear in their original positions with `½×` preserved, Photo 3 returns to **Photo 3**, and the whole-meal total returns to `922 kcal`.

### What it costs

No material cost. Pure client-side mobile UX change (`apps/mobile`); zero API, contract, database, or native dependency changes, and 100% backwards-compatible with existing AI recognition payloads and stored `FoodPhoto` records.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
