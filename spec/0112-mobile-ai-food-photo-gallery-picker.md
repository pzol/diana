---
id: 0112-mobile-ai-food-photo-gallery-picker
title: Pick food photos from the device gallery for AI recognition
status: spec
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [mobile, ai, camera, gallery, food-log]
---

# Pick food photos from the device gallery for AI recognition

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md)

## Brief

### Why

- **Users often snap meal photos first and log them later.** At restaurants, with friends, or while busy, people take a quick photo with the native camera app and log their meal 10–60 minutes later — requiring a live camera viewfinder forces them to re-photograph food that is already eaten.
- **Camera permission should not block logging existing photos.** Users who decline camera permission (or want to log a photo shared in a chat) still have valid meal images in their photo library.

### What

- **Gallery button in `AiFoodPhotoSheet` (`apps/mobile`):**
  - Adds a **"Gallery"** action alongside the live camera shutter button in `AiFoodPhotoSheet`, and also exposes **"Pick from Gallery"** on the camera-permission fallback card so declining camera access does not block photo library imports.
  - Uses `expo-image-picker` (`launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsMultipleSelection: false })`) — native PHPicker on iOS and Android Photo Picker on Android 13+ (no broad media storage permissions required).
- **Same downscaling, credit, and review pipeline (`0206`):**
  - Passes the selected image URI through the existing `expo-image-manipulator` downscaling helper (`computeDownscaleResize` → `≤ 768 px` longest edge, JPEG `compress: 0.7`, `base64: true`) to keep Gemini input tokens low.
  - Sends the downscaled JPEG to the existing `POST /api/ai/recognize-food` gateway (using the same 1-credit deduction, refund-on-error, and editable itemized review flow).
  - **Never deletes the user's original gallery asset** — only cleans up temporary files created by `expo-image-manipulator`.
- **Credit & auth gating unchanged:**
  - Gallery picks respect the same sign-in check, `creditsRemaining === 0` gate, and `AI_PHOTO_MAX_BASE64_LENGTH` pre-upload check as live camera snaps.

### What it costs

- Adds `expo-image-picker` (standard Expo SDK 58 module) and its `photosPermission` config plugin description in `apps/mobile/app.json`, requiring an `expo prebuild` on the next native release build.
- No server API, contract, or database changes required.

## Requirements

_To be written in Stage 2 (build)._

## Implementation plan

_To be written in Stage 2 (build)._

## Shipped

_To be filled in Stage 4 (built)._
