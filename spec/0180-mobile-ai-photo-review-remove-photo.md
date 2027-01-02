---
id: 0180-mobile-ai-photo-review-remove-photo
title: AI Photo Review — Remove Photo from Per-Photo Overflow Menu
status: release
build: 79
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
     - Removes the photo from `viewState.batchPhotos`, `batchPhotos`, and `viewState.photoMetaById`, re-indexing remaining `photoMetaById` entries (`1..batchPhotos.length`, including failed photos) and `failedPhotos[].index` by batch position so `Photo N` headers, failed-photo retry indices, and gallery indices stay consistent.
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

1. **Remove photo action inside the per-photo `•••` tray (multi-photo Review):**
   - When `reviewPhotoGroups.length > 1` and a photo's `•••` tray is expanded, render a destructive **Remove photo** action row (trash icon + danger label, separated from the scale controls by a hairline divider) inside that tray.
   - Single-photo reviews (`reviewPhotoGroups.length === 1`) continue to omit the per-photo `•••` menu; discarding the sole photo remains handled by **Retake**.
2. **Pure removal & undo-restore state helpers:**
   - Removing a photo by `batchPhotoId` removes all `EditableAiFoodItem` rows with that `batchPhotoId`, removes the photo from `batchPhotos` and `photoMetaById`, re-indexes remaining `photoMetaById` entries (`1..batchPhotos.length`) and `failedPhotos[].index` by batch position, and removes that photo's entries from `groupScales` and `appliedGroupScales`.
   - Recomputes `mealTitle` from the remaining items/metadata (`buildSelectedBatchMealTitle`) and returns a `RemovedReviewPhoto` payload capturing the removed photo, its original `batchPhotos` index, its original `photoMeta`, its removed items with their original indices, and its `groupScale` / `appliedGroupScale`.
   - Restoring from `RemovedReviewPhoto` reinserts the photo at its original `batchPhotos` index (clamped), restores its `photoMeta` and re-numbers all `photoMetaById` entries (`1..N`) in original order, reinserts all removed items at their exact previous indices (preserving edits, baselines, and selection state), and restores its `groupScale` / `appliedGroupScale` without clobbering edits on other photos.
   - Removing a photo with an unknown `batchPhotoId` is a safe no-op returning `removed: null`.
3. **Sheet UI reconciliation & timed Undo snackbar:**
   - Tapping **Remove photo** immediately updates `viewState` (items, `batchPhotos`, `photoMetaById`, `mealTitle`), syncs `batchPhotos` state, updates `groupScales` / `appliedGroupScales`, closes `openScaleMenuPhotoId` and `customScaleTarget` if targeting the removed photo, closes `reviewLightboxIndex` if open, removes deleted item IDs from `expandedItemIds`, and schedules the timed Undo snackbar (`Removed "Photo N · <mealTitle>" · Undo`).
   - Tapping **Undo** restores the photo, its items, and its scales cleanly; scaling, appending a photo, retaking, or closing clears pending undo; deleting an item or removing another photo replaces the pending undo target.
   - Logging or adding to meal plate excludes the removed photo from `storagePhotosById`, and removing a photo frees a slot against `MAX_AI_BATCH_PHOTOS` for `+ Photo`.

## Implementation plan

- [x] **Slice 1 — Pure review-photo removal & undo-restore helpers + unit tests**
  - Files: `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`
  - Interfaces: Add `RemovedReviewPhoto` type, `removeReviewPhoto` and `restoreReviewPhoto` pure helpers (handling `items`, `batchPhotos`, `photoMetaById` re-numbering, `groupScales`, `appliedGroupScales`, and `mealTitle`), plus unit tests covering multi-photo removal, contiguous re-numbering, exact-index undo restore, scale restoration, unknown-id no-op, and freeing batch slots.
- [x] **Slice 2 — `AiFoodPhotoSheet` UI wiring: `Remove photo` action in `•••` tray + unified timed Undo snackbar**
  - Files: `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`
  - Interfaces: Generalize `useTimedUndo` to a `ReviewUndoTarget` union (`item` | `photo`), add `handleRemoveReviewPhoto` and update `handleUndoReviewRemoval`, render the divider + destructive **Remove photo** row inside `groupScaleTray` when `isScaleTrayOpen`, and update the Undo snackbar copy/accessibility label for both removed items and removed photos.

## Shipped

- Added `RemovedReviewPhoto`, `removeReviewPhoto`, `restoreReviewPhoto`, and shared batch-position re-indexing (`reindexBatchPhotoPositions`) in `apps/mobile/src/features/entry/aiFoodHelpers.ts`, keeping `photoMetaById[*].photoNumber` and `failedPhotos[*].index` synchronized across photo removal, failed-photo retry, and undo restore, backed by 7 unit tests in `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`.
- Updated `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` to render a destructive **Remove photo** action row below a hairline divider inside each photo group's `•••` overflow tray on multi-photo AI Reviews (with updated `Options for photo N` accessibility label), generalized `useTimedUndo` to handle both removed items and removed photos with one-tap restoration, and saved the UI preview at [0180-ai-photo-review-remove-photo.png](./assets/0180-ai-photo-review-remove-photo.png).
