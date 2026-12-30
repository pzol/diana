---
id: 0216-api-and-mobile-ai-food-photo-storage-and-sync
title: Downscaled AI food photo storage, sync, and privacy opt-out
status: release
build: 65
created: 2026-12-29
updated: 2026-12-30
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

- **Shared contracts (`@diana/contracts`):**
  - Defines `FOOD_PHOTO_MAX_EDGE = 480`, `FOOD_PHOTO_STORAGE_QUALITY = 0.65`, `FOOD_PHOTO_MAX_BASE64_LENGTH = 110_000`, `DEFAULT_STORE_AI_FOOD_PHOTOS = true`, and `FoodPhotoSchema` (`id`, `date`, `mimeType: "image/jpeg"`, `width`, `height`, `imageBase64` bounded by `FOOD_PHOTO_MAX_BASE64_LENGTH`, `createdAt`).
  - Adds optional `photoId: z.string().min(1).optional()` to `FoodEntrySchema` (backward-compatible with existing entries and older builds).
  - Adds `"food_photo"` to `SyncEntityTypeSchema`.

- **Server sync & account deletion (`@diana/api`):**
  - `POST /api/sync/push` validates every `food_photo` upsert payload against `FoodPhotoSchema` (rejecting oversized or non-JPEG payloads with `400`).
  - `syncDb.ts` persists `food_photo` upserts and delete tombstones in `sync_records` scoped to `owner_id`, replicates them via `GET /api/sync/pull`, and `deleteOwnerAccount` (`authDb.ts`) deletes all `food_photo` records alongside other `sync_records`.
  - `POST /api/ai/recognize-food` continues to discard uploaded images in memory without writing them to disk or SQLite.

- **Mobile local storage, state actions & sync (`@diana/mobile`):**
  - `FoodLogState` includes `foodPhotos: FoodPhoto[]` and `storeAiFoodPhotos: boolean` (default `true`).
  - `foodLogEngine.ts` and `foodLogStore.ts` support attaching `photoId` to logged entries, adding/removing a `FoodPhoto`, deleting all `FoodPhoto`s (clearing `photoId` references), toggling `storeAiFoodPhotos`, and automatically removing orphaned `FoodPhoto` records when the last referencing `FoodEntry` is deleted.
  - `foodLogSqliteCore.ts` persists `foodPhotos` in a dedicated `food_photos` SQLite table (with differential upserts/deletes so `kv_meta` stays compact), migrates `photo_id TEXT` onto `entries`, and persists `storeAiFoodPhotos` in `kv_meta` (and AsyncStorage/JSON fallback via `foodLogRuntime.ts`).
  - `syncDiff.ts` and `syncPull.ts` diff, snapshot, and merge `"food_photo"` records and `storeAiFoodPhotos` in `preferences`.

- **Mobile photo capture, timeline/detail viewing & privacy opt-out (`@diana/mobile`):**
  - `aiPhotoPrep.ts` provides `preparePhotoForStorage` that downscales a photo to `≤ 480 px` longest edge JPEG (`q = 0.65`, stepping down quality/edge if needed to fit `≤ 110_000` base64 chars) and cleans up temporary files.
  - `AiFoodPhotoSheet.tsx` dynamically reflects `storeAiFoodPhotos` in its privacy disclosure copy and passes a downscaled storage photo on confirm only when `storeAiFoodPhotos` is `true` (discarding on cancel, retake, or when opted out).
  - `AddFoodSheet.tsx` persists one `FoodPhoto` per AI snap and attaches its `photoId` to all logged entries (both for **Log Now** and when committing a staged **Meal Plate**).
  - `TimelineScreen.tsx` renders a compact deduplicated thumbnail per unique `photoId` in a meal/hour group; tapping it opens `FoodPhotoLightbox`.
  - `EntryEditSheet.tsx` displays the stored photo preview when `entry.photoId` resolves to a `FoodPhoto`, supports tapping to expand in `FoodPhotoLightbox`, and offers **Remove photo** (deleting the photo and clearing `photoId` on referencing entries).
  - `PrivacyDiagnosticsCard.tsx` exposes the **Store AI Food Photos** toggle (ON by default) and a **Saved AI Photos** summary + **Delete All** button (with confirmation) that removes all stored photos locally and queues delete tombstones for sync.

## Implementation plan

### Slice 1: Shared photo & sync contracts (`@diana/contracts`)
**Files:** `packages/contracts/src/schemas.ts`, `packages/contracts/src/sync.ts`, `packages/contracts/src/sync.test.ts`
**Interfaces:** `FOOD_PHOTO_MAX_EDGE`, `FOOD_PHOTO_STORAGE_QUALITY`, `FOOD_PHOTO_MAX_BASE64_LENGTH`, `DEFAULT_STORE_AI_FOOD_PHOTOS`, `FoodPhotoSchema`, `FoodPhoto`, `FoodEntry.photoId`, `SyncEntityType` (`"food_photo"`)
- [x] Add `FoodPhotoSchema` (with JPEG `/9j/` base64 validation), size/default constants, optional `FoodEntry.photoId`, and `"food_photo"` in `SyncEntityTypeSchema`, with unit tests.

### Slice 2: Server sync validation, capability gating & deletion tests (`@diana/api`)
**Files:** `apps/api/src/app/api/sync/push/route.ts`, `apps/api/src/app/api/sync/push/route.test.ts`, `apps/api/src/app/api/sync/pull/route.ts`, `apps/api/src/lib/syncDb.ts`, `apps/api/src/lib/syncDb.test.ts`, `apps/api/src/lib/authDb.test.ts`, `apps/api/src/lib/mcpServer.ts`, `apps/api/src/lib/mcpServer.test.ts`
**Interfaces:** `POST /api/sync/push` (`food_photo` payload validation via `FoodPhotoSchema`), `GET /api/sync/pull` (`food_photo` `syncCaps` gating + `MAX_PULL_PAGE_BYTES`), `applySyncPush` (`storeAiFoodPhotos` preservation on legacy preference writes), `delete_food_entry` (orphan photo tombstoning), `deleteOwnerAccount` (`food_photo` cleanup)
- [x] Validate `food_photo` upsert payloads in `POST /api/sync/push`, add `food_photo` capability gating + pull byte budget + opt-out preservation + MCP orphan photo cleanup, and add API tests.

### Slice 3: Mobile store, SQLite/Web persistence & bidirectional sync (`@diana/mobile`)
**Files:** `apps/mobile/src/store/foodLogEngine.ts`, `apps/mobile/src/store/foodLogEngine.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/store/foodLogSqliteCore.ts`, `apps/mobile/src/store/foodLogSqliteCore.test.ts`, `apps/mobile/src/store/foodLogSqlite.web.ts`, `apps/mobile/src/store/foodLogWebPersistence.ts`, `apps/mobile/src/store/foodLogWebPersistence.test.ts`, `apps/mobile/src/lib/sync/syncDiff.ts`, `apps/mobile/src/lib/sync/syncPull.ts`, `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncQueue.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
**Interfaces:** `FoodLogState.foodPhotos`, `FoodLogState.storeAiFoodPhotos`, `StagedMealItem.photoId`, `addFoodPhoto`, `removeFoodPhoto`, `deleteAllFoodPhotos`, `setStoreAiFoodPhotos`, `logMealBatch(..., photos?)`, `restoreEntries(..., photos?)`, orphan photo GC on local & pulled deletes, `food_photos` SQLite table + web IndexedDB persistence, `food_photo` sync capability & byte-bounded outbox chunking
- [x] Extend `FoodLogState`, engine actions, SQLite/web IndexedDB persistence, and `syncDiff`/`syncPull`/`syncEngine`/`syncQueue` to store, sync, and clean up `food_photo` records and `storeAiFoodPhotos`, with unit tests.

### Slice 4: Mobile downscaling, capture/staging wiring, Timeline/Entry UI & Privacy opt-out (`@diana/mobile`)
**Files:** `apps/mobile/src/features/entry/aiPhotoPrepCore.ts`, `apps/mobile/src/features/entry/aiPhotoPrep.ts`, `apps/mobile/src/features/entry/aiPhotoPrep.test.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`, `apps/mobile/src/features/shared/FoodPhotoLightbox.tsx`, `apps/mobile/src/features/shared/confirmDestructiveAction.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`, `apps/mobile/src/features/timeline/EntryEditSheet.tsx`, `apps/mobile/src/features/settings/PrivacyDiagnosticsCard.tsx`, `apps/mobile/src/features/settings/settingsSearchIndex.ts`
**Interfaces:** `preparePhotoForStorage`, `AiFoodPhotoSheet` (dynamic disclosure + storage photo callback), `AddFoodSheet` (atomic photo + meal commit), `FoodPhotoLightbox`, `TimelineScreen` deduplicated meal thumbnails + undo photo restore, `EntryEditSheet` photo preview + inline lightbox + Remove photo, `PrivacyDiagnosticsCard` Store AI Food Photos toggle + Delete All, `SETTINGS_SEARCH_ITEMS`
- [x] Implement downscaled storage photo preparation, wire capture/staging/logging, render thumbnails and lightbox in Timeline & EntryEditSheet, and add the Privacy opt-out toggle, Delete All control, and settings search entries.

## Shipped

- Added `FoodPhotoSchema` (with strict JPEG `/9j/` base64 validation and `480 px` / `q = 0.65` / `110_000` base64 char caps), `DEFAULT_STORE_AI_FOOD_PHOTOS`, optional `FoodEntry.photoId`, and `"food_photo"` in `SyncEntityTypeSchema` (`@diana/contracts`).
- Added server-side `food_photo` payload validation on `POST /api/sync/push`, `food_photo` `syncCaps` gating on `GET /api/sync/pull`, two-step SQL byte-bounded pagination (`2 MB`/page) in `pullSyncRecords`, server-side preservation of `storeAiFoodPhotos` across legacy client preference writes, MCP `delete_food_entry` orphan photo tombstoning, and verified account-deletion cleanup (`@diana/api`).
- Extended `FoodLogState`, engine actions (`logMealBatch` with atomic `photos`, `removeFoodPhoto`, `deleteAllFoodPhotos`, `setStoreAiFoodPhotos`, `restoreEntries` with undo photo restore, `copyEntries` photo stripping, and local/pulled orphan photo GC), native SQLite `food_photos` table + `entries.photo_id` migration, web IndexedDB photo persistence with degraded-load safety, and deferred `__deferredPhoto` sync outbox hydration with chunk write rollback, orphan chunk sweep, and failed-read recovery (`@diana/mobile`).
- Implemented downscaled storage photo preparation (`preparePhotoForStorage`), wired `AiFoodPhotoSheet` (with dynamic disclosure text) and `AddFoodSheet` (atomic commit on **Log Now** and **Meal Plate**), rendered deduplicated meal photo thumbnails on `TimelineScreen` and photo preview + inline `FoodPhotoLightbox` + **Remove photo** in `EntryEditSheet`, and added **Store AI Food Photos** toggle + **Saved AI Photos** (`Delete All`) in **Settings → Privacy & Diagnostics** and settings search (`@diana/mobile`).
