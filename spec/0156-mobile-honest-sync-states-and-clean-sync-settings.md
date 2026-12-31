---
id: 0156-mobile-honest-sync-states-and-clean-sync-settings
title: Honest Sync States, In-Sheet AI Photo Sign-In, and Clean Sync Settings
status: spec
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

*To be filled in during Stage 2 (`build`).*

## Implementation plan

*To be filled in during Stage 2 (`build`).*

## Shipped

*To be filled in during Stage 4 (`built`).*
