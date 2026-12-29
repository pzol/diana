---
id: 0132-mobile-ai-photo-post-snap-context
title: Post-snap photo preview and context step with Ask AI button
status: release
build: 61
created: 2026-12-28
updated: 2026-12-29
owner: pzol
tags: [mobile, ai, camera, gallery, food-log, ux]
---

# Post-snap photo preview and context step with Ask AI button

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0112-mobile-ai-food-photo-gallery-picker.md](./0112-mobile-ai-food-photo-gallery-picker.md), [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md)

## Brief

### Why

- **Adding meal context before snapping is awkward and easy to forget.** In `AiFoodPhotoSheet`, the optional context note sits beneath the live camera viewfinder and tapping `Snap & Analyze (1 credit)` (or picking a photo from Gallery) immediately uploads the image and spends a credit — forcing users to either type while aiming the phone over their plate or miss their chance to clarify ingredients (such as cooking oil, sauces, or exact weights).
- **Users cannot inspect a captured photo before spending a credit.** Blurry, misframed, or accidental shots are sent directly to the AI recognition endpoint without a confirmation step, wasting credits and producing worse macro estimates.

### What

Split AI food photo capture and analysis in `AiFoodPhotoSheet` (`apps/mobile`) into a two-step flow: **Capture** → **Preview & Context** → **Analyzing** → **Review**, so users snap first, review the photo and optionally add context comfortably, and then explicitly tap **Ask AI (1 credit)**.

```text
  [ Camera / Gallery ]
     "Snap Photo" / "Gallery"
            │
            ▼  (downscale ≤ 768 px, no credit spent)
  ┌──────────────────────────────────────┐
  │ AI Food Photo            [12 credits]│
  │ Add optional context before asking AI│
  ├──────────────────────────────────────┤
  │ ┌──────────────────────────────────┐ │
  │ │                                  │ │
  │ │       Captured Photo Preview     │ │
  │ │                                  │ │
  │ └──────────────────────────────────┘ │
  │                                      │
  │ Optional context note                │
  │ [ e.g. cooked in olive oil, 180g... ]│
  │                                      │
  │ [ Retake ] [ Gallery ]               │
  │ [        ✦ Ask AI (1 credit)       ] │
  └──────────────────────────────────────┘
            │
            ▼  (1 credit)
  [ Analyzing... ] ──▶ [ Review & Log ]
```

#### 1. Capture Step (`camera`)

- Remove the `Optional context note` input from the live camera view so the viewfinder has more breathing room.
- Relabel the primary shutter button from `Snap & Analyze (1 credit)` to **`Snap Photo`** (alongside **`Gallery`**).
- Both camera capture and Gallery selection run the existing `preparePhotoForAiUpload` pipeline (`≤ 768 px` JPEG, immediate cleanup of temporary files) and transition to the new **`preview`** step without calling `/api/ai/recognize-food` or spending a credit.

#### 2. Post-Snap Preview & Context Step (`preview`)

- Displays the captured photo preview from the prepared in-memory JPEG (`data:image/jpeg;base64,...`) — no extra temp files retained on disk.
- Displays the **`Optional context note`** `TextField` (same `AI_PHOTO_MAX_NOTE_LENGTH` cap, clearable, keyboard-safe scrolling so the input and CTA stay reachable when the keyboard opens).
- Displays secondary **`Retake`** (returns to live camera) and **`Gallery`** (replaces the preview with another library photo) actions alongside the primary **`Ask AI (1 credit)`** CTA.
- Tapping **`Ask AI (1 credit)`** submits the already-prepared JPEG and trimmed context note to `recognizeFoodPhoto`, transitioning to `analyzing` → `review`.
- Closing the sheet or retaking discards the preview with zero credits spent.

#### 3. Error Recovery (`retry`)

- If analysis fails (network error, timeout, or no recognizable food) while a prepared photo is in memory, the retry view keeps the photo context available so the user can adjust the note and tap **`Ask AI (1 credit)`** again, or choose **`Retake`** / **`Gallery`** to replace the photo.

#### 4. Unchanged Guarantees

- Auth gating, `creditsRemaining === 0` (`out_of_credits`), privacy disclosure, gallery cache cleanup (`shouldDeleteSourcePhotoUri`), and the itemized review/logging flow remain unchanged.

### What it costs

- **No material cost.** Mobile-only UI state transition in `apps/mobile` (`AiFoodPhotoSheet.tsx` and `aiFoodHelpers.ts`); no API, contract schema, database, or native dependency changes.

## Requirements

- **View state machine (`aiFoodHelpers.ts`):**
  - Adds `"preview"` to `AiSheetStep` and `AiSheetView`.
  - `resolveAiSheetView("preview", isSignedIn, creditsRemaining)` returns `"auth_gate"` when signed out, `"out_of_credits"` when `creditsRemaining === 0`, and `"preview"` otherwise.
  - Unit tests in `aiFoodHelpers.test.ts` cover `"preview"` across signed-out, 0-credit, and positive-credit states.
- **Capture step (`AiFoodPhotoSheet.tsx`):**
  - Removes the `Optional context note` `TextField` from the live camera capture bar.
  - Labels the camera shutter button **`Snap Photo`** (with `camera` icon, or `Processing...` while preparing).
  - Both camera capture and Gallery selection run `preparePhotoForAiUpload` (cleaning up temporary camera/gallery cache files immediately) and transition to `{ kind: "preview", imageBase64, source }` without calling `recognizeFoodPhoto` or spending a credit.
- **Post-snap preview & context step (`AiFoodPhotoSheet.tsx`):**
  - Renders the captured JPEG preview (`data:image/jpeg;base64,${imageBase64}`, `resizeMode="contain"` so portrait shots are not cropped) inside a bounded preview container, plus a clear `"Photo ready"` indicator.
  - Renders the **`Optional context note`** `TextField` (capped at `AI_PHOTO_MAX_NOTE_LENGTH`, clearable, keyboard-safe inside a `ScrollView` with `keyboardShouldPersistTaps="handled"`).
  - Renders **`Retake`** (returns to live camera and clears the captured photo), **`Gallery`** (replaces the preview with a picked photo), and a primary full-width **`Ask AI (1 credit)`** CTA (disabled when `creditsRemaining === 0` or while capturing).
  - Tapping **`Ask AI (1 credit)`** calls `recognizeFoodPhoto` with the prepared `imageBase64` and trimmed `note`, transitioning through `analyzing` → `review`.
  - Updates the sheet subtitle to `"Add optional context before asking AI"` when on the `preview` step and hides the camera `Flash` button outside `camera`.
- **Retry recovery (`AiFoodPhotoSheet.tsx`):**
  - When `recognizeFoodPhoto` fails with a recoverable error or returns 0 items, `retry` preserves the prepared `imageBase64` (when present) and allows either editing the context note + tapping **`Ask AI (1 credit)`** again, or tapping **`Retake`** / **`Gallery`** to choose a new photo.
  - Preserves existing auth gating, `out_of_credits` handling, privacy disclosure, and analytics events.

## Implementation plan

### Slice 1: Post-snap preview & context step (`@diana/mobile`)
**Files:** `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`
**Interfaces:** `AiSheetStep`, `AiSheetView`, `resolveAiSheetView`, `AiFoodPhotoSheet` (`preparePhotoToPreview`, `submitPreparedPhotoForAi`, `preview` view + retry-with-context)
- [x] Add `"preview"` step to `aiFoodHelpers.ts` (with unit tests in `aiFoodHelpers.test.ts`), split capture/gallery preparation from AI submission in `AiFoodPhotoSheet.tsx`, render the post-snap photo preview + context note + **Retake** / **Gallery** / **Ask AI (1 credit)** controls, and preserve the prepared photo on recoverable retry.

## Shipped

- Added `"preview"` to `AiSheetStep` and `AiSheetView` in `apps/mobile/src/features/entry/aiFoodHelpers.ts` (gated on sign-in and `creditsRemaining === 0`), with unit tests in `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`.
- Split photo preparation (`preparePhotoToPreview`) from AI submission (`submitPreparedPhotoForAi`) in `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx` so camera snaps (**Snap Photo**) and **Gallery** picks prepare the `≤ 768 px` JPEG and clean up temp files without spending a credit.
- Added the post-snap **Preview & Context** view (`resizeMode="contain"` photo preview, keyboard-safe **Optional context note** input, **Retake** / **Gallery** actions, synchronous double-submit guard, and primary **Ask AI (1 credit)** CTA), and preserved the prepared photo on recoverable retry errors (and failed replacement picks) while clearing stale notes when retaking from `review`.
