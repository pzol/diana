---
id: 0166-mobile-ai-photo-review-thumbnail-and-edge-states
title: AI Photo Review — Summary Photo Thumbnail & Edge-State Polish
status: release
build: 71
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, ai-photo, review, food-log, ux]
---

# AI Photo Review — Summary Photo Thumbnail & Edge-State Polish

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0142-mobile-ai-multi-photo-capture-and-notes.md](./0142-mobile-ai-multi-photo-capture-and-notes.md), [0160-mobile-ai-photo-review-scaler-hidden-calories.md](./0160-mobile-ai-photo-review-scaler-hidden-calories.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md)

## Brief

### Why

- **Single-photo AI reviews detach users from what they photographed.** On single-photo meals, the Review summary card shows only text and macros with no photo thumbnail, forcing users to guess or remember portion sizes without a visual anchor back to the snapped plate.
- **Unchecking every item leaves the whole-meal scaler in a misleading active state.** When `checkedItemCount === 0`, the scaler card reads `"Scales all 0"` and still lets users tap and highlight `¼×–1.25×` chips that have no effect on any row.
- **Disappearing `+ Photo` controls hide why adding another photo is blocked.** When the 5-photo batch limit is reached or the user has `0` AI credits left, the `+ Photo` button silently vanishes and is replaced by an unrelated `"N selected"` badge, leaving users unsure whether the limit or their credit balance stopped them.

### What

Polish the AI Photo Review header and edge states in `AiFoodPhotoSheet` (pure client-side mobile UX; no API or contract changes):

```text
Normal Review (single photo, 4 checked, credits > 0):
┌──────────────────────────────────────────────────────────┐
│ ┌──────┐ Breakfast Plate (Eggs & Veg)       [+ Photo]    │
│ │ [🍽] │                                                 │
│ │  AI  │ 487 kcal                        320 g · 4 items │
│ └──────┘ [P 27g] [F 29g] [C 31g] [Fi 2g]                 │
└──────────────────────────────────────────────────────────┘
┌─ SHARED PLATE / WHOLE MEAL SCALE ───────── Scales all 4 ─┐
│  [ ¼× ]  [ ½× ]  [ ¾× ]  [● 1× Full ]  [ 1.25× ]         │
└──────────────────────────────────────────────────────────┘

Edge State (0 checked, batch full 5/5 OR 0 credits):
┌──────────────────────────────────────────────────────────┐
│ ┌──────┐ Breakfast Plate (Eggs & Veg)       (5/5 max)    │
│ │ [🍽] │                                 or (0 credits)  │
│ │  AI  │ 0 kcal                            0 g · 0 items │
│ └──────┘ [P 0g] [F 0g] [C 0g]                            │
└──────────────────────────────────────────────────────────┘
┌─ SHARED PLATE / WHOLE MEAL SCALE ─ Check an item to scale┐
│  [ ¼× ]  [ ½× ]  [ ¾× ]  [ 1× Full ]  [ 1.25× ] (muted)  │
└──────────────────────────────────────────────────────────┘
```

1. **Compact `40×40` photo thumbnail with `AI` badge in the Review summary card:**
   - Whenever at least one captured photo succeeded in the current review, render a `40×40` rounded thumbnail of the primary (first succeeded) photo on the left of the Review summary header row with a compact `AI` corner badge.
   - Tapping the thumbnail opens an inline photo preview lightbox (reusing `FoodPhotoLightbox` in inline mode) so the user can inspect/zoom the snapped plate while adjusting grams, then close back to Review without losing edits.
   - On multi-photo batches, the existing per-photo group headers remain intact; the summary thumbnail anchors the overall meal card to the first succeeded photo.
2. **Disabled whole-meal scaler with clear helper copy when `checkedItemCount === 0`:**
   - Replace `"Scales all 0"` with `"Check an item to scale"` whenever no items are checked (`checkedItemCount === 0`).
   - Disable all `¼×–1.25×` scale chips (`disabled={checkedItemCount === 0}`) with muted styling so tapping them does nothing and does not visually toggle an active preset while zero items are checked.
   - As soon as the user checks at least one item, the helper copy returns to `"Scales all N"` and the scale chips re-enable with the active preset preserved.
3. **Explicit muted status pill when `+ Photo` is unavailable:**
   - When `canAppendPhoto` is `false`, replace the vanishing `+ Photo` button (and the redundant `"N selected"` badge) with a muted, non-interactive status pill explaining why:
     - **`5/5 max`** (using `MAX_AI_BATCH_PHOTOS`) when the batch is full (`batchPhotos.length >= MAX_AI_BATCH_PHOTOS`).
     - **`0 credits`** when batch slots remain but `creditsRemaining === 0`.
   - Precedence: if both the batch is full (`5/5`) and `creditsRemaining === 0`, display **`5/5 max`** because the batch cap is the immediate hard limit for this meal (and the sheet header already shows the `0 credits` warning badge).

### What it costs

No material cost. Pure client-side mobile UX polish in `apps/mobile`; zero API, contract, database, or native dependency changes.

## Requirements

1. **Review summary photo thumbnail with `AI` badge and tap-to-preview:**
   - When at least one photo succeeded in the current review (`photoMetaById` has an entry with non-empty `imageBase64`), the Review summary card displays a compact `40×40` rounded photo thumbnail of the first succeeded photo on the left of the header row with an `AI` corner badge.
   - Tapping the thumbnail opens an inline `FoodPhotoLightbox` preview of that photo (showing the meal title, without rendering `0×0` if dimensions are unavailable), and closing the lightbox or pressing the sheet close button dismisses the lightbox without losing any review edits.
   - When no photo has `imageBase64`, the thumbnail is omitted cleanly.
2. **Disabled whole-meal scaler when `checkedItemCount === 0`:**
   - When `checkedItemCount === 0`, the scaler header helper reads `"Check an item to scale"` instead of `"Scales all 0"`.
   - All `¼×–1.25×` scale chips are disabled (`disabled={checkedItemCount === 0}`), rendered in a muted style with no active primary fill, and tapping them does not change state or trigger scaling.
   - Re-checking any item immediately restores `"Scales all N"` and re-enables the scale chips with the active preset preserved.
3. **Explicit muted status pill when `+ Photo` is unavailable:**
   - When `batchPhotos.length < MAX_AI_BATCH_PHOTOS` and `creditsRemaining` is `null` or `> 0`, the Review summary card renders the interactive `+ Photo` button as before.
   - When `batchPhotos.length >= MAX_AI_BATCH_PHOTOS`, the summary card renders a muted, non-interactive `5/5 max` pill (using `MAX_AI_BATCH_PHOTOS`) instead of `+ Photo` or `"N selected"`.
   - When batch slots remain (`batchPhotos.length < MAX_AI_BATCH_PHOTOS`) and `creditsRemaining === 0`, the summary card renders a muted, non-interactive `0 credits` pill.
   - If both batch-full and `0 credits` apply simultaneously, `5/5 max` takes precedence.

## Implementation plan

- [x] **Slice 1 — Pure review header & scaler edge-state helpers + unit tests**
  - **Files:** `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`
  - **Interfaces:** `pickPrimaryReviewPhoto(batchPhotos, photoMetaById)`, `getReviewAppendPhotoStatus(batchPhotoCount, creditsRemaining, max?)`, `formatWholeMealScaleHelper(checkedItemCount)`
- [x] **Slice 2 — AI Review summary thumbnail, inline lightbox preview, disabled scaler & muted status pill**
  - **Files:** `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/shared/FoodPhotoLightbox.tsx`
  - **Interfaces:** `AiFoodPhotoSheet` Review summary card (`40×40` thumbnail + `AI` badge + inline `FoodPhotoLightbox` state, `getReviewAppendPhotoStatus` pill, disabled `AI_PORTION_SCALE_PRESETS` chips + `formatWholeMealScaleHelper`), `FoodPhotoLightbox` optional dimension caption when `width <= 0 || height <= 0`

## Shipped

- Added `pickPrimaryReviewPhoto`, `getReviewAppendPhotoStatus`, and `formatWholeMealScaleHelper` in `apps/mobile/src/features/entry/aiFoodHelpers.ts` with unit tests in `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`.
- Added a tappable `40×40` rounded photo thumbnail (`hitSlop={4}`) with an `AI` corner badge to the Review summary card in `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, dismissing the keyboard and opening an inline `FoodPhotoLightbox` preview without losing edits.
- Disabled whole-meal `¼×–1.25×` scale chips with muted styling and `"Check an item to scale"` helper copy when `checkedItemCount === 0`, restoring `"Scales all N"` and active preset highlight on re-check.
- Replaced the disappearing `+ Photo` / `"N selected"` fallback with a muted status pill (`5/5 max` when batch full, taking precedence over `0 credits` when out of credits).
- Updated `apps/mobile/src/features/shared/FoodPhotoLightbox.tsx` to omit `0×0 · ` from the metadata caption when explicit dimensions are absent.
