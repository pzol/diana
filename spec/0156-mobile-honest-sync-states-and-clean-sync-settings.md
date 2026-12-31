---
id: 0156-mobile-honest-sync-states-and-clean-sync-settings
title: Honest Sync States, In-Sheet AI Photo Sign-In, and Clean Sync Settings
status: release
build: 71
created: 2026-12-31
updated: 2026-12-31
owner: pzol
tags: [mobile, sync, auth, ai-photo, settings, ux]
---

# Honest Sync States, In-Sheet AI Photo Sign-In, and Clean Sync Settings

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md)

## Brief

### Why

- **Signed-out and expired sessions masquerade as `"Offline"` and spam 401 sync errors.** Production analytics show 220 `auth_error` retry attempts across 21 signed-out installs (`logged_in=0`), yet `MoreHubScreen` displays `"Offline · N queued"` (or `"Sync error"`) for any sync failure, tricking users into waiting for cell signal instead of signing in.
- **49% of AI photo scans hit an auth wall that destroys user context.** In `AiFoodPhotoSheet`, tapping `"Sign In / Account Settings"` closes both `AiFoodPhotoSheet` and `AddFoodSheet` (silently dropping any staged Meal Plate) and navigates away to `/settings/sync` with no return path to the camera; an expired token (401) during analysis traps users in a generic `"Try Again"` loop with no Sign In action.
- **`/settings/sync` exposes developer internals and truncates its primary CTA on 390px screens.** `"Sync Now"` clips to `"Sync N..."`, raw `SERVER URL` / `OWNER ID` / `HTTP 200 · Seq #N` metadata clutters the main card, and destructive `"Delete Account"` sits directly beside `"Sign out"` at equal prominence.

### What

Deliver **Mockup 4 (WF1 + WF5)** across three coordinated mobile UX upgrades (no API contract changes required; 100% backwards-compatible with existing `apps/api`):

```text
┌──────────────────────────────────────────────────────────┐
│ ← Account & Sync                              ● Synced   │
│                                                          │
│ ┌─ Signed-out / Expired Banner (More tab & Sync) ──────┐ │
│ │ Local only · Sign in to back up          [ Sign In ] │ │
│ │ (or: Session expired · Sign in)                      │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ Account ────────────────────────────────────────────┐ │
│ │ Diana Tester                             [ Sign out ]│ │
│ │ Google · tester@diana.app                            │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ Sync Status ────────────────────────────────────────┐ │
│ │ LAST SYNCED                               Up to date │ │
│ │ Today, 07:09 · 0 pending                             │ │
│ │ [                 ↻ Sync Now                       ] │ │
│ │ [      ⬇ Restore      ]  [      ⤴ Backfill         ] │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ Technical diagnostics (URL, Owner ID, Seq) ─────── ▸┐ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ ┌─ DANGER ZONE ────────────────────────────────────────┐ │
│ │ [        🗑 Delete Account & Cloud Data            ] │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

1. **Stop unauthenticated sync loops & distinguish sync states:**
   - Gate `SyncEngine` automatic push/pull when no active auth session token is present (while preserving local-first AsyncStorage writes and the durable `SyncQueue`).
   - Replace the conflated `"Offline · N queued"` / `"Sync error"` badge on `MoreHubScreen` and `SyncStatusCard` with distinct, honest states:
     - **Signed out (`!sessionToken`):** `"Local only · Sign in to back up"` (neutral/info badge + 1-tap sign-in).
     - **Session expired (401/403):** `"Session expired · Sign in"` (amber warning badge + 1-tap sign-in).
     - **Network offline:** `"Offline · N queued"` (only when connectivity is actually offline).
     - **Other server/network error:** `"Sync error · Retry"`.
2. **In-sheet Sign-In inside `AiFoodPhotoSheet` (Auth Gate & 401 Preview recovery):**
   - Render Google / Apple Sign-In buttons directly inside `AiFoodPhotoSheet`'s auth gate instead of closing sheets and navigating to `/settings/sync`. Keep `AddFoodSheet` and its staged Meal Plate mounted underneath; on sign-in success, automatically advance straight to `CameraView`.
   - When AI analysis fails with `AUTH_REQUIRED` (401/403) on the Preview view, display a **`"Sign in to analyze"`** primary CTA (triggering in-sheet sign-in) rather than a generic `"Try Again"` card, keeping all captured photos and context notes intact.
3. **Clean `/settings/sync` (`SyncStatusCard`) layout:**
   - Give **`Sync Now`** a full-width primary button above a 2-column secondary row (`Restore` | `Backfill`) so no CTA truncates at `390px` width.
   - Collapse `SERVER URL`, `OWNER ID`, and `HTTP status · Seq #` inside a default-closed **`Technical diagnostics`** accordion.
   - Move **`Delete Account`** out of the Account card into a separate bottom **Danger Zone** card with clear visual separation from `Sign out`.

### What it costs

No material cost. Pure client-side mobile UX and sync-gating change (`apps/mobile`); no new dependencies, no API/database migrations, and zero impact on backwards compatibility.

## Requirements

1. **Unauthenticated sync gating & 401/403 loop prevention:**
   - When `requireAuth` is enabled (`syncClient.ts`) and no auth token (`authToken` or configured `syncToken`) is present, `SyncEngine` skips automatic and manual `flush`, `pullIfNewer`, `handleOnline`, `init` flush scheduling, `enqueue` flush scheduling, and app-state/visibility flushes without firing HTTP requests, setting `lastError`, or emitting `sync_error` analytics.
   - Local-first `AsyncStorage` writes and durable `SyncOutboxQueue` enqueueing continue uninterrupted while signed out; once authenticated (`adoptAuthenticatedOwner` / `setAuthToken`), queued records flush normally.
   - When a signed-in session receives `401` or `403` from push or pull, `SyncEngine` retains all queued records, records `lastStatus` (`401`/`403`), and stops automatic backoff retry loops and unforced background pulls until auth is refreshed or the user manually retries.
   - `clearAuthToken()` detaches in-flight sync work, clears timers and stale error/status flags, and preserves `ownerId`, `lastServerSeq`, and queued records.

2. **Honest sync state presentation (`MoreHubScreen` & `SyncStatusCard`):**
   - A single pure state resolver (`resolveSyncDisplayState`) classifies sync state in priority order:
     - Signed out (`!hasSessionToken`): `"Local only · Sign in to back up"` (neutral badge `"Local only"`).
     - Session expired (`lastStatus === 401 || lastStatus === 403`, ranked above background syncing so sign-in controls never unmount): `"Session expired · Sign in"` (amber warning badge `"Session expired"`).
     - Syncing (`flushing || pulling || busy`): `"Syncing…"` (primary badge).
     - Network offline (`!isOnline`): `"Offline · N queued"` when `queueSize > 0` or `"Offline"` when empty (amber warning badge `"Offline"`).
     - Other server/network error (`lastError`): `"Sync error · Retry"` (danger badge `"Sync error"`).
     - Pending (`queueSize > 0`): `"N pending"` (warning badge).
     - Synced: `"Up to date"` / `"Synced"` (success badge when `lastSyncAt` present).
   - `MoreHubScreen` displays the honest subtitle and badge on the `Account & Server Sync` row and surfaces a 1-tap Sign In banner when signed out or session expired.

3. **In-sheet Sign-In inside `AiFoodPhotoSheet`:**
   - Shared `AuthSignInButtons` renders Google and Apple (on iOS when available) sign-in buttons directly inside `AiFoodPhotoSheet`'s auth gate without closing `AiFoodPhotoSheet` or `AddFoodSheet` and without dropping any staged Meal Plate.
   - Upon successful sign-in in the auth gate, `AiFoodPhotoSheet` stays mounted and automatically transitions to `CameraView` (and refreshes credits/camera permission).
   - `aiFoodClient` maps both HTTP `401` and `403` to `AUTH_REQUIRED`.
   - When AI analysis fails with `AUTH_REQUIRED` on the Preview view, `AiFoodPhotoSheet` displays a `"Session Expired"` warning and a `"Sign in to analyze"` primary CTA that triggers in-sheet sign-in while keeping all captured photos and context notes intact; signing in clears the auth error so analysis can proceed immediately.

4. **Clean `/settings/sync` (`SyncStatusCard`) layout at 390px:**
   - Separate cards for status banner (when signed out / expired / offline / error), Account (identity + `Sign out` + optional link provider), Sync Status (last synced summary + status pill + full-width primary `Sync Now` button above a 2-column `Restore` | `Backfill` row), default-closed `Technical diagnostics` accordion (`SERVER URL`, `OWNER ID`, `DEVICE ID`, queue stats, `HTTP status · Seq #`), and bottom `DANGER ZONE` card (`Delete Account & Cloud Data`).
   - No primary CTA truncates on a `390px` viewport, and `Delete Account` is never placed beside `Sign out`.

## Implementation plan

- [x] **Slice 1 — SyncEngine auth gating & pure honest sync state resolver**
  - **Files:** `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/sync/syncStatusCore.ts`, `apps/mobile/src/lib/sync/syncStatusCore.test.ts`, `apps/mobile/src/lib/sync/sync.test.ts`
  - **Interfaces:** `SyncEngineOptions.requireAuth?: boolean`, `resolveSyncDisplayState(input: SyncDisplayStateInput): SyncDisplayState`, `formatSyncLastSyncedSummary(lastSyncAt: string | null, queueSize: number, now?: Date, lastServerSeq?: number): string`
- [x] **Slice 2 — Shared `AuthSignInButtons`, honest `MoreHubScreen`, and clean `SyncStatusCard`**
  - **Files:** `apps/mobile/src/features/shared/AuthSignInButtons.tsx`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/app/settings/sync.tsx`
  - **Interfaces:** `AuthSignInButtons`, `AppleSignInButton`, `GoogleSignInButton`, `hasConfiguredGoogleClientId`, `SyncStatusCard`, `MoreHubScreen`
- [x] **Slice 3 — In-sheet Sign-In & 401/403 recovery in `AiFoodPhotoSheet`**
  - **Files:** `apps/mobile/src/lib/aiFoodClient.ts`, `apps/mobile/src/lib/aiFoodClient.test.ts`, `apps/mobile/src/lib/auth/authHelpers.ts`, `apps/mobile/src/lib/auth/authHelpers.test.ts`, `apps/mobile/src/lib/auth/authStore.ts`, `apps/mobile/src/features/entry/AiFoodPhotoSheet.tsx`, `apps/mobile/src/features/entry/AddFoodSheet.tsx`
  - **Interfaces:** `buildAuthExchangeHeaders(sessionToken, { includeSessionAuth })`, `checkReauthOwnerMismatch(previousOwnerId, nextOwnerId, mode)`, `AiFoodPhotoSheet` in-sheet sign-in & expired-session recovery

## Verification Screenshots (390×844)

- Before (`/settings/sync` signed in): [0156-sync-settings-before.png](./assets/0156-sync-settings-before.png)
- After (`/settings/sync` signed in): [0156-sync-settings-after.png](./assets/0156-sync-settings-after.png)
- After (`/settings/sync` signed out): [0156-sync-settings-signed-out-after.png](./assets/0156-sync-settings-signed-out-after.png)
- After (`More` tab signed out): [0156-more-signed-out-after.png](./assets/0156-more-signed-out-after.png)

## Shipped

- Gated `SyncEngine` automatic and manual push/pull, reconnect, and lifecycle flushes behind active authentication (`requireAuth: true` in `syncClient.ts`) while preserving local-first `AsyncStorage` writes and durable `SyncOutboxQueue` storage, and stopped automatic retry/pull loops on HTTP `401`/`403` until re-authentication or explicit manual sync.
- Added a shared pure sync display state resolver (`syncStatusCore.ts`) used by both `MoreHubScreen` and `SyncStatusCard` to clearly separate `Local only · Sign in to back up`, `Session expired · Sign in`, `Offline · N queued`, `Sync error · Retry`, `Pending`, `Syncing…`, and `Up to date` states.
- Extracted shared `AuthSignInButtons` (Google + Apple on iOS) and embedded in-sheet sign-in directly inside `AiFoodPhotoSheet`'s auth gate, `401`/`403` Preview recovery (`"Sign in to analyze"`), and partial-failure Review recovery without closing `AddFoodSheet` or dropping staged Meal Plate items, captured photos, or context notes.
- Fixed expired-session re-authentication in `authStore.ts` / `authHelpers.ts` by omitting stale Bearer tokens during `signin` exchanges (preserving them for provider linking), guarding against owner mismatch before adopting a session, and restricting expired re-auth to the active account's provider.
- Redesigned `/settings/sync` (`SyncStatusCard`) with a full-width primary `Sync Now` button above a 2-column `Restore` | `Backfill` row, a default-closed `Technical diagnostics` accordion (`SERVER URL`, `OWNER ID`, `DEVICE ID`, HTTP status & sequence metadata), and a separated bottom `DANGER ZONE` card for `Delete Account & Cloud Data`.
