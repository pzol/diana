---
id: 0142-mobile-ai-multi-photo-capture-and-notes
title: Multi-photo AI food capture, gallery multi-select, and per-photo context notes
status: spec
created: 2026-12-29
updated: 2026-12-29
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
  [ Preview & Per-Photo Context (1 of N) ]
  ┌────────────────────────────────────────────┐
  │ ┌────────────────────────────────────────┐ │
  │ │         Selected Photo Preview         │ │
  │ └────────────────────────────────────────┘ │
  │ [img1 📝] [img2*] [img3]  [+ Snap] [+ Gal] │  ← tap thumbnail to switch, × to remove
  │                                            │
  │ Photo 2 of 3 — Optional context note       │
  │ [ e.g. zero-sugar tonic, 250 ml...  🎤  ] │  ← independent note + dictation per photo
  │                                            │
  │ [         ✦ Ask AI (3 credits)           ] │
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
- Prepares each selected asset sequentially (cleaning up every temporary gallery cache copy in `cacheDirUri`), appends them to the batch, and transitions straight to the **Preview & Context** step focused on the first newly added photo.
- Partial preparation failures (e.g., 1 corrupted/oversized image out of 3) keep the valid photos and show a non-blocking notice explaining how many were skipped.

#### 3. Per-Photo Preview & Separate Context Notes (`preview`)

- Displays the currently selected photo full-width (`resizeMode="contain"`), with `Photo k of N` indicator and swipe/tap thumbnail strip below.
- Each photo owns its own independent `note` string (capped at `AI_PHOTO_MAX_NOTE_LENGTH`); switching thumbnails stops any active voice dictation cleanly and switches the input to that photo's note.
- Thumbnails with a non-empty note show a small visual note badge so users can tell at a glance which photos have already been described.
- Users can remove any photo (`×`), tap **`+ Snap`** to return to Camera (preserving existing batch photos and notes), or tap **`+ Gallery`** to pick additional photos up to the 5-photo limit.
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be completed in Stage 4 (`built`)._
