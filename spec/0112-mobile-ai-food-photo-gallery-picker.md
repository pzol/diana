---
id: 0112-mobile-ai-food-photo-gallery-picker
title: Pick food photos from the device gallery for AI recognition
status: release
build: 52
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

- **Expo Image Picker integration (`apps/mobile`):**
  - Installs `expo-image-picker` via `npx expo install expo-image-picker` (Expo SDK 58 compatible) and adds the `expo-image-picker` plugin with a clear `photosPermission` string in `apps/mobile/app.json`.
  - Uses `launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsMultipleSelection: false })`.
- **Gallery entry points in `AiFoodPhotoSheet`:**
  - Shows a **"Gallery"** button alongside the live camera shutter button in `AiFoodPhotoSheet` (disabled while capturing or when `creditsRemaining === 0`).
  - Shows a **"Pick from Gallery"** button on the camera-permission prompt card so declining camera access never blocks picking an existing meal photo.
  - Cancelling the system photo picker returns cleanly to the sheet with no error message and no credit spent.
- **Shared downscaling, safety, and review pipeline:**
  - Extracts a shared helper (in `AiFoodPhotoSheet.tsx` / `aiFoodHelpers.ts`) that downscales either a camera capture or a gallery photo URI via `expo-image-manipulator` (`computeDownscaleResize` → `≤ 768 px` longest edge, JPEG `compress: 0.7`, `base64: true`), checks `AI_PHOTO_MAX_BASE64_LENGTH`, sends to `recognizeFoodPhoto`, and opens the same editable itemized review view.
  - **Never deletes the user's original gallery asset** — deletes temporary copies strictly inside the app's cache directory (`Paths.cache.uri`, including `expo-image-picker`'s cache copy and `expo-image-manipulator`'s output) and releases native manipulator refs in `finally`.
  - Unit tests cover gallery asset selection/validation helpers and cleanup policy in `aiFoodHelpers.test.ts`.

## Implementation plan

### Slice 1: Gallery picker & shared downscale pipeline (`@diana/mobile`)
**Files:** `apps/mobile/package.json`, `package-lock.json`, `apps/mobile/app.json`, `apps/mobile/src/features/entry/aiFoodHelpers.ts`, `apps/mobile/src/features/entry/aiFoodHelpers.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`
**Interfaces:** `shouldDeleteSourcePhotoUri`, `AiFoodPhotoSheet` (`handlePickFromGallery`, shared `processAndRecognizePhoto`)
- [x] Install `expo-image-picker`, configure `photosPermission` in `app.json`, add Gallery button in `AiFoodPhotoSheet` (capture bar + camera-permission fallback), share the 768 px downscale + recognition flow without deleting original gallery assets, and add unit tests.

## Shipped

- Installed `expo-image-picker` in `@diana/mobile` and configured `photosPermission` / `NSPhotoLibraryUsageDescription` in `apps/mobile/app.json`.
- Added **Gallery** / **Pick from Gallery** actions to `AiFoodPhotoSheet` alongside the camera shutter, on the camera-permission fallback card (with processing overlay), and on the retry card, sharing the `≤ 768 px` JPEG downscale, 1-credit deduction, and editable itemized review pipeline.
- Added privacy-safe cache cleanup (`shouldDeleteSourcePhotoUri`) that deletes `expo-image-picker` cache copies strictly inside `Paths.cache.uri` without touching original library photos, plus unit tests in `aiFoodHelpers.test.ts`.
