---
id: 0132-mobile-ai-photo-post-snap-context
title: Post-snap photo preview and context step with Ask AI button
status: spec
created: 2026-12-28
updated: 2026-12-28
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
