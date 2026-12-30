---
id: 0142-mobile-ai-multi-photo-capture-and-notes
title: Multi-photo AI food capture, gallery multi-select, and per-photo context notes
status: release
build: 65
created: 2026-12-29
updated: 2026-12-30
owner: pzol
tags: [mobile, ai, camera, gallery, photos, food-log, ux]
---

# Multi-photo AI food capture, gallery multi-select, and per-photo context notes

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0112-mobile-ai-food-photo-gallery-picker.md](./0112-mobile-ai-food-photo-gallery-picker.md), [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md), [0137-mobile-voice-dictation-ai-and-food-search.md](./0137-mobile-voice-dictation-ai-and-food-search.md), [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md), [0216-api-and-mobile-ai-food-photo-storage-and-sync.md](./0216-api-and-mobile-ai-food-photo-storage-and-sync.md), [0217-api-and-mobile-ai-credits-display-and-request.md](./0217-api-and-mobile-ai-credits-display-and-request.md)

## Brief

### Why

- **Multi-course meals, separate plates, and drinks do not fit in a single frame.** Users eating a soup plus main course, a plate plus a cocktail, or logging several photos they took earlier at a restaurant currently have to run the entire capture → analyze → review → stage loop from scratch for each photo.
- **Gallery selection is locked to one photo at a time.** Users who snap several meal photos during lunch and log them later have to reopen the photo library repeatedly instead of selecting all of them in one pick.
- **Each dish needs its own context note.** A single shared note cannot cleanly distinguish `"broth with 1 tsp olive oil"` for photo 1 from `"zero-sugar tonic"` for photo 2; each photo needs its own editable (and dictatable) description before AI analyzes it.

### What

Extend `AiFoodPhotoSheet` (`apps/mobile`) to support capturing or selecting up to **5 photos** in one session, writing or dictating a **separate context note for each photo**, analyzing them in a single **Ask AI** batch, and reviewing/logging all recognized items together with each item linked to its originating stored photo (`0216`).

```text
  [ Camera Viewfinder ]
     Snap Photo (adds to tray, up to 5)   ·   Gallery (multi-select, up to 5)
     ┌────────────────────────────────────────┐
     │ [img1 ×] [img2 ×]  │  Describe (2) →   │   (tray appears once ≥ 1 photo snapped)
     └────────────────────────────────────────┘
                         │
                         ▼
  [ Preview & Per-Photo Context (stacked list) ]
  ┌────────────────────────────────────────────┐
  │ ┌────────────────────────────────────────┐ │
  │ │ Photo 1 of 2                 [Remove]  │ │
  │ │ [           Photo 1 Preview          ] │ │
  │ │ Optional context note                  │ │
  │ │ [ e.g. broth with 1 tsp oil     🎤  ]  │ │
  │ └────────────────────────────────────────┘ │
  │ ┌────────────────────────────────────────┐ │
  │ │ Photo 2 of 2                 [Remove]  │ │
  │ │ [           Photo 2 Preview          ] │ │
  │ │ Optional context note                  │ │
  │ │ [ e.g. zero-sugar tonic         🎤  ]  │ │
  │ └────────────────────────────────────────┘ │
  │ [ + Snap ]                   [ + Gallery ] │
  │ [         ✦ Ask AI (2 credits)           ] │
  │ 12 AI credits remaining                    │
  └────────────────────────────────────────────┘
                         │
                         ▼
  [ Analyzing photo 2 of 3... ]
                         │
                         ▼
  [ Combined Review & Log ]
  ├─ Photo 1: Tomato soup — 300 g · 145 kcal      (linked to Photo 1)
  ├─ Photo 2: Grilled salmon — 180 g · 374 kcal   (linked to Photo 2)
  ├─ Photo 2: Roasted potatoes — 150 g · 130 kcal (linked to Photo 2)
  └─ "Add to Meal Plate" or "Log Now" → commits all selected items + their stored photos
```

#### 1. Multi-Snap Camera Tray (`camera`)

- Tapping **Snap Photo** prepares the photo (`≤ 768 px` for AI + `≤ 480 px` storage copy when `storeAiFoodPhotos` is enabled, immediately deleting temporary camera files) and appends it to the active batch (up to `MAX_AI_BATCH_PHOTOS = 5`).
- Once at least 1 photo is in the tray, a compact thumbnail strip appears at the bottom of the camera view showing each snapped photo (with a small `×` remove button) alongside a primary **`Next (N)`** / **`Describe (N)`** CTA to enter the **Preview & Context** step.
- Users can snap 1 photo and tap **Describe (1)**, or snap 2–5 plates in rapid succession without leaving the viewfinder.
- When the batch reaches 5 photos, **Snap Photo** disables with a clear `5 / 5 max` indicator and prompts the user to proceed to **Describe (5)**.

#### 2. Multi-Select Gallery Picker (`camera` & `preview`)

- Configures `ImagePicker.launchImageLibraryAsync` with `allowsMultipleSelection: true` and `selectionLimit: remainingSlots` (capped at `5 - currentBatch.length`).
- Prepares each selected asset sequentially (cleaning up every temporary gallery cache copy in `cacheDirUri`), appends them to the batch, and transitions straight to the **Preview & Context** step showing all photos stacked vertically.
- Partial preparation failures (e.g., 1 corrupted/oversized image out of 3) keep the valid photos and show a non-blocking notice explaining how many were skipped.

#### 3. Stacked Per-Photo Preview & Separate Context Notes (`preview`)

- Renders each photo in the batch one after another vertically inside its own `Card` (`resizeMode="contain"`), with a compact header showing `Photo k of N` (or `"Photo ready"` when only 1 photo is queued) and a per-photo **`Remove`** button (removing the last photo returns cleanly to `camera`).
- Directly below each photo sits its own independent **`Optional context note`** input (capped at `AI_PHOTO_MAX_NOTE_LENGTH`) with its own voice dictation button and status line; tapping dictation on another photo cleanly aborts the previous photo's dictation before starting on the new one.
- Below the stacked photo cards, users can tap **`+ Snap`** to return to Camera (preserving existing batch photos and notes) or **`+ Gallery`** to pick additional photos up to the 5-photo limit.
- Primary CTA shows the exact credit cost: **`Ask AI (1 credit)`** for 1 photo, **`Ask AI (N credits)`** for `N` photos.
- If `creditsRemaining !== null && creditsRemaining < photos.length`, disables **Ask AI** with an inline shortfall message (e.g., `"Need 3 credits (2 remaining) — remove 1 photo or request more credits"`), reusing the existing **Request more** flow from Spec 0217.

#### 4. Batch AI Analysis & Partial-Failure Recovery (`analyzing` → `review`)

- Calls the existing `POST /api/ai/recognize-food` endpoint sequentially for each photo with its own `imageBase64` and `note`, showing live progress (`Analyzing photo 2 of 3...`) and updating the cached AI credit balance after each response.
- **Partial-failure resilience:** If photo 2 fails (network hiccup, timeout, or unrecognizable image) while photos 1 and 3 succeed, the review screen shows the recognized items from photos 1 and 3 alongside an amber banner listing the failed photo(s) with a **Retry failed (1 credit)** action—so credits already spent on successful photos are never wasted.
- If all photos fail (or return 0 items), returns to `retry` preserving the full photo batch and every per-photo note so the user can edit notes or retry without re-snapping.

#### 5. Combined Review & Per-Photo Storage Linking (`review` → `AddFoodSheet`)

- Displays recognized items grouped under compact photo headers (`Photo 1` thumbnail + meal title, `Photo 2` thumbnail + meal title) so users can verify, toggle, and edit weights/macros per dish.
- Each staged/logged item carries the `photoId` of the specific photo it came from. When `storeAiFoodPhotos` is enabled, **Log Now** (or **Log Meal** from the Meal Plate) commits one `FoodPhoto` per photo that still has at least one selected item, and attaches each `FoodEntry` to its own `photoId` (so the Timeline shows all distinct meal photos and **Edit Entry** shows the exact photo for that dish).

#### Worked Example

- User selects 3 photos from Gallery (soup, chicken plate, espresso) with 10 credits remaining.
- User adds note `"with 1 tbsp cream"` to Photo 1, leaves Photo 2 blank, and adds `"oat milk"` to Photo 3.
- Taps **Ask AI (3 credits)** → 3 sequential calls to `POST /api/ai/recognize-food` (1 credit each, balance updates `10 → 9 → 8 → 7`).
- Photo 1 yields 1 item (`photo-1`), Photo 2 yields 2 items (`photo-2`), Photo 3 yields 1 item (`photo-3`).
- User unchecks espresso (Photo 3) and taps **Log Now** → commits 3 `FoodEntry` rows and 2 `FoodPhoto` records (`photo-1` and `photo-2`; `photo-3` is not stored because none of its items were selected).

### What it costs

- **Credit usage scales linearly with batch size (1 credit per photo).** Shown explicitly on the **Ask AI (N credits)** CTA and guarded against insufficient credits before submission.
- **Sequential recognition latency:** Analyzing `N` photos sequentially takes `~N × single-photo latency` (capped at `N ≤ 5`, staying safely inside the existing `10 req/min` AI rate-limit bucket without server changes).
- **Zero API, contract, or native dependency changes:** Reuses existing `POST /api/ai/recognize-food`, `expo-image-picker` (`allowsMultipleSelection`), `expo-camera`, `aiPhotoPrep.ts`, and `logMealBatch(..., photos)` from Spec 0216.

## Requirements

- **Multi-photo batch helpers (`aiFoodHelpers.ts` + `aiFoodHelpers.test.ts`):**
  - Defines `MAX_AI_BATCH_PHOTOS = 5`, `AiBatchPhoto` (`id`, `imageBase64`, `note`, optional `storagePhoto`), and optional `batchPhotoId` on `EditableAiFoodItem`.
  - Provides pure, tested helpers for batch manipulation (`remainingBatchPhotoSlots`, `appendBatchPhotos`, `removeBatchPhoto`, `updateBatchPhotoNote`), credit gating (`hasEnoughCreditsForBatch`), combined review grouping & title synthesis (`buildMultiPhotoEditableItems`, `groupEditableItemsByPhoto`, `buildBatchMealTitle`), and filtering storage photos to only those with at least one selected item (`collectSelectedBatchStoragePhotos`).

- **Camera multi-snap & Gallery multi-select (`AiFoodPhotoSheet.tsx`):**
  - **Snap Photo** prepares each captured photo (AI JPEG + optional storage JPEG when `storeAiFoodPhotos` is on, cleaning up temp files) and appends it to the batch tray (capped at `MAX_AI_BATCH_PHOTOS = 5`).
  - Once ≥ 1 photo is in the tray, Camera renders a compact bottom thumbnail strip (with `×` remove per photo) and a **`Describe (N)`** CTA to enter `preview`.
  - **Gallery** opens `ImagePicker.launchImageLibraryAsync` with `allowsMultipleSelection: true` and `selectionLimit: remainingSlots`, prepares all picked assets sequentially (cleaning up every cache copy in `cacheDirUri`), appends valid photos (showing a non-blocking notice if any asset failed preparation), and transitions to `preview` showing the stacked photo list.

- **Stacked per-photo preview & independent context notes (`AiFoodPhotoSheet.tsx`):**
  - Renders each queued photo vertically one after another in its own `Card` (`Photo k of N` or `"Photo ready"` header, a **`Remove`** button that returns to `camera` when the last photo is removed, `resizeMode="contain"` preview image, and that photo's own **`Optional context note`** input with `DictationButton` and `DictationStatusLine`), followed by `+ Snap` (returns to Camera preserving the batch) and `+ Gallery` (appends more photos up to 5).
  - Each photo maintains its own independent `note` (capped at `AI_PHOTO_MAX_NOTE_LENGTH`); starting dictation on another photo aborts any active dictation on the previous photo before binding to the new photo's note.
  - Primary CTA displays **`Ask AI (1 credit)`** / **`Ask AI (N credits)`** and guards against `creditsRemaining < photos.length` with an inline shortfall message and **Request more** shortcut.

- **Sequential batch analysis, partial-failure recovery & combined review (`AiFoodPhotoSheet.tsx` + `AddFoodSheet.tsx`):**
  - Submits each photo sequentially to `POST /api/ai/recognize-food` with its own `imageBase64` and trimmed `note`, displaying `Analyzing photo k of N...` and updating the cached credit balance after each call.
  - On partial failure, enters `review` with all succeeded items plus an amber banner listing failed photo(s) and a **Retry failed** action (never losing succeeded items or double-charging succeeded photos). On total failure, enters `retry` preserving the full batch and all per-photo notes.
  - Groups items in `review` under compact per-photo headers (thumbnail + meal title).
  - `AddFoodSheet.tsx` commits one `FoodPhoto` per photo that still has ≥ 1 selected item (linking each `FoodEntry` to its own `photoId` in one atomic `logMealBatch` call on **Log Now**, or staging into `pendingStagedPhotosRef` on **Add to Meal Plate**).

## Implementation plan

### Slice 1: Pure multi-photo batch helpers & unit tests (`@diana/mobile`)
**Files:** `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`
**Interfaces:** `MAX_AI_BATCH_PHOTOS`, `AiBatchPhoto`, `AiBatchFailedPhoto`, `AiBatchFailureReason`, `EditableAiFoodItem.batchPhotoId`, `remainingBatchPhotoSlots`, `appendBatchPhotos`, `removeBatchPhoto`, `updateBatchPhotoNote`, `hasEnoughCreditsForBatch`, `buildMultiPhotoEditableItems`, `groupEditableItemsByPhoto`, `buildBatchMealTitle`, `buildSelectedBatchMealTitle`, `mergeBatchRecognitionResults`, `mapStagedItemsToCanonicalPhotos`, `collectSelectedBatchStoragePhotos`
- [x] Add pure multi-photo batch state, credit-gating, grouping, and storage-photo filtering helpers to `aiFoodHelpers.ts` with comprehensive unit tests in `aiFoodHelpers.test.ts`.

### Slice 2: Multi-photo capture, gallery multi-select, per-photo notes, batch analysis & AddFoodSheet wiring (`@diana/mobile`)
**Files:** `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
**Interfaces:** `AiFoodPhotoSheetProps.onConfirmItems` (`storagePhotosById?: Readonly<Record<string, PreparedStoragePhoto>>`), Camera multi-snap tray, Gallery `allowsMultipleSelection`, stacked per-photo Preview cards with Remove & dictation-safe notes, sequential batch submission with partial-failure retry, combined grouped Review, and per-photo `AddFoodSheet` logging/staging
- [x] Implement multi-snap Camera tray, Gallery multi-select, per-photo Preview & independent notes, sequential batch AI submission with partial-failure recovery, grouped Review, and per-photo storage linking in `AiFoodPhotoSheet.tsx` and `AddFoodSheet.tsx`.

## Shipped

- Added pure multi-photo batch helpers in `apps/mobile/src/features/entry/aiFoodHelpers.ts` (`MAX_AI_BATCH_PHOTOS = 5`, `AiBatchPhoto`, `AiBatchFailedPhoto`, `AiBatchFailureReason`, `remainingBatchPhotoSlots`, `appendBatchPhotos`, `removeBatchPhoto`, `updateBatchPhotoNote`, `hasEnoughCreditsForBatch`, `buildMultiPhotoEditableItems`, `groupEditableItemsByPhoto`, `buildBatchMealTitle`, `buildSelectedBatchMealTitle`, `mergeBatchRecognitionResults`, `mapStagedItemsToCanonicalPhotos`, `collectSelectedBatchStoragePhotos`) with unit tests in `aiFoodHelpers.test.ts`.
- Updated `AiFoodPhotoSheet.tsx` with a multi-snap camera tray (up to 5 photos with `×` remove and **Describe (N)**), multi-select Gallery picking (`allowsMultipleSelection: true`, `selectionLimit` capped to remaining slots, temp cache cleanup), vertically stacked per-photo preview cards (each with its own **Remove** button, **Optional context note**, and race-free per-photo voice dictation via `dictationHelpers.ts`), sequential batch AI recognition with partial-failure retry + mid-batch 402 credit request/refresh recovery, and grouped combined review.
- Updated `AddFoodSheet.tsx` to link each logged or staged item to its own stored `FoodPhoto` (`0216`) via `mapStagedItemsToCanonicalPhotos` in a single atomic `logMealBatch` commit, excluding photos whose items were all unchecked.
