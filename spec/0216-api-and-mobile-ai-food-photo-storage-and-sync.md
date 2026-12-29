---
id: 0216-api-and-mobile-ai-food-photo-storage-and-sync
title: Downscaled AI food photo storage, sync, and privacy opt-out
status: spec
created: 2026-12-29
updated: 2026-12-29
owner: pzol
tags: [api, mobile, contracts, ai, camera, photos, privacy, sync, food-log]
---

# Downscaled AI food photo storage, sync, and privacy opt-out

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0206-api-and-mobile-ai-food-photo-recognition.md](./0206-api-and-mobile-ai-food-photo-recognition.md), [0132-mobile-ai-photo-post-snap-context.md](./0132-mobile-ai-photo-post-snap-context.md)

## Brief

### Why

- **Snapped meal photos vanish the moment AI finishes analyzing them.** Users cannot look back at what a logged plate actually looked like when reviewing their food log, adjusting portion estimates later, or remembering a restaurant meal.
- **Photos that live only on one device break Diana's multi-device and backup guarantee.** Switching phones, reinstalling the app, or checking history on a second device leaves meal logs without their photos unless images replicate through sync.
- **Meal photos are personal data and require explicit user control.** Some users do not want food photos stored on their device or synced to the server, so image persistence must be easy to turn off in Privacy settings and easy to clear.

### What

#### End-to-end flow: Snap → AI Review → Downscaled Storage → Record Sync → Timeline & Entry Preview

```text
apps/mobile (AiFoodPhotoSheet)
  ├─ Snap / Gallery → preview & context → Ask AI (1 credit)
  │    └─ POST /api/ai/recognize-food still discards the AI upload in memory
  ├─ User confirms items ("Log Now" or "Add to Meal Plate" → "Log Meal")
  ├─ If "Store AI Food Photos" is ON (default):
  │    ├─ Downscale captured JPEG for durable storage (≤ 480 px longest edge, JPEG q=0.65, ≤ 80 KB raw)
  │    ├─ Save one FoodPhoto record (photoId) locally + attach photoId to each logged FoodEntry
  │    └─ Enqueue food_photo + food_entry mutations into SyncEngine
  └─ If "Store AI Food Photos" is OFF (or user cancels / retakes without logging):
       └─ Discard photo in memory; log FoodEntry items with no photoId
                                     │
                                     ▼
apps/api (POST /api/sync/push & GET /api/sync/pull)
  ├─ Persists ownerId-scoped `food_photo` records in sync_records (idempotent, LWW, tombstones on delete)
  ├─ Replicates photos to other devices signed into the same ownerId on pull
  └─ Removes all `food_photo` records automatically on account deletion (0204)
```

- **Downscaled photo storage (`apps/mobile` + `@diana/contracts`):**
  - When the user logs items from an AI food photo snap (either directly via **Log Now** or after staging into the **Meal Plate**) and **Store AI Food Photos** is enabled, Diana creates a compact downscaled copy of the photo (`≤ 480 px` longest edge, JPEG quality `0.65`, hard cap `≤ 80 KB` binary / `≤ 110 KB` base64) and stores it once as a `FoodPhoto` record (`{ id, date, mimeType: "image/jpeg", width, height, imageBase64, createdAt }`).
  - Each `FoodEntry` logged from that snap carries an optional `photoId` referencing that single `FoodPhoto` record, avoiding duplicate image storage when one plate yields multiple items (e.g., chicken, rice, broccoli).
  - Photos from cancelled snaps, retakes, or failed recognitions are never stored or synced.
  - Deleting the last `FoodEntry` referencing a `photoId` cleans up the orphaned `FoodPhoto` locally and emits a `delete` tombstone through sync.

- **Bidirectional image sync (`@diana/contracts` + `apps/api` + `apps/mobile`):**
  - Adds `"food_photo"` to `SyncEntityTypeSchema` so photos flow through the existing `ownerId`-scoped `POST /api/sync/push` and `GET /api/sync/pull` pipeline with the same idempotency, last-write-wins, offline outbox, and tombstone deletion semantics as all other records.
  - `POST /api/ai/recognize-food` continues to discard uploaded images in memory; images are only persisted on the server when the user actually logs the meal and has not opted out.
  - Account deletion (`0204`) removes all `food_photo` rows alongside other `sync_records` for that `ownerId`.

- **Viewing stored photos in the Food Log (`apps/mobile`):**
  - **Timeline (`TimelineScreen`):** Meal groups / AI-logged entries with an attached photo show a compact rounded thumbnail (deduplicated per `photoId` within a meal/hour group so a 4-item plate shows one photo).
  - **Entry detail (`EntryEditSheet`):** Displays the stored photo preview at the top of the sheet when `photoId` is present, tappable to view larger, with a **Remove photo** action that deletes the photo (and syncs the deletion).

- **Privacy opt-out (`Settings → Privacy & Diagnostics`):**
  - Adds a **Store AI Food Photos** toggle in `PrivacyDiagnosticsCard` (`apps/mobile/src/app/settings/privacy.tsx`), **ON by default**.
  - Turning **Store AI Food Photos** OFF immediately stops storing and syncing any new AI food photos (and syncs the preference across devices).
  - Includes a **Delete Saved Food Photos** action (with confirmation) in Privacy settings so users who opt out—or want to clear past photos—can delete all stored photos locally and across synced devices via tombstones.
  - Updates the privacy disclosure copy inside `AiFoodPhotoSheet` to accurately reflect the user's current setting:
    - When ON: notes that a downscaled copy is saved with the logged meal and synced to their account (and can be disabled in Privacy settings).
    - When OFF: notes that photos are sent to AI for analysis and discarded immediately after (storage is off in Privacy settings).

- **Worked storage & sync size example:**
  - A camera capture at `4032 × 3024` (~3.5 MB) is already downscaled to `768 × 576` for AI recognition.
  - For durable storage, it is resized to `480 × 360` at JPEG quality `0.65`, producing ~35 KB binary (~47 KB base64).
  - 100 stored meal photos occupy ~3.5 MB binary (~4.7 MB base64) and each record fits well inside the existing `1 MB` sync push batch limit.

### What it costs

- **Database & local storage growth:** Storing ~35–60 KB per AI-logged meal adds roughly 3.5–6 MB per 100 snapped meals in both local mobile storage and the server sync database (`sync_records` on SQLite / Turso). Bounded by the `≤ 480 px` / `≤ 80 KB` cap, one-photo-per-meal deduplication, orphan cleanup, and the Privacy delete-all control.
- **Sync bandwidth:** Each new AI meal adds one ~45–80 KB record to the next sync push and pull on sibling devices. Normal non-AI logging and text-only edits are unaffected because `FoodEntry` stores only a short `photoId` reference.
- **No new native dependencies:** Reuses existing `expo-image-manipulator` (`aiPhotoPrep.ts`), existing local persistence, and the existing `SyncEngine` / `@libsql/client` sync pipeline.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be completed in Stage 4 (`built`)._
