---
id: 0204-api-and-mobile-account-deletion
title: Account deletion API endpoint and in-app Delete Account flow in More
status: built
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, auth, account, privacy, sync]
---

# Account deletion API endpoint and in-app Delete Account flow in More

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md)

## Brief

### Why

- **App Store and Google Play compliance.** Apple App Store Review Guidelines (5.1.1(v)) and Google Play's Account Deletion policy require apps that support account creation or sign-in to offer an in-app way to permanently delete the account and its associated server data — signing out alone is not sufficient.
- **User privacy and right to erasure.** Signed-in Diana users currently have no way to erase their bound account identity, cloud-synced food/weight/target history, registered devices, shared meals, or active sessions and MCP OAuth tokens from the backend.
- **Clean local reset without accidental re-sync.** Clearing local logs alone leaves cloud records and account bindings intact (so the next sync restores them), while deleting server data without resetting local sync state and rotating `ownerId` risks re-uploading stale data or leaving orphaned credentials on device.

### What

- **Shared account deletion contract (`@diana/contracts`):**
  - Add `DeleteAccountResponseSchema` (`{ ok: true, deletedOwnerId, deleted: { syncRecords, syncDevices, authSessions, oauthTokens, sharedMeals } }`) so API and mobile share a validated response shape.
- **Backend account deletion endpoint (`apps/api`):**
  - Add `DELETE /api/auth/account` (with `OPTIONS` CORS preflight and request rate limiting):
    - Requires a valid user session bearer token (`Authorization: Bearer diana_sess_...`) verified via `getAuthSessionByToken`. Rejects missing, invalid, expired, or non-session tokens with HTTP `401`.
    - Runs an atomic write transaction (`deleteAccountByOwnerId(client, ownerId)`) that permanently deletes every row belonging to `owner_id` across:
      - `owner_accounts` (and `owner_identities` if present after [0203](./0203-apple-auth-and-owner-binding.md) lands)
      - `auth_sessions` (immediately invalidating sessions on all devices)
      - `sync_records` (all food logs, custom foods, weight/body-comp entries, targets, and synced settings)
      - `sync_devices`
      - `oauth_auth_codes`, `oauth_access_tokens`, and `oauth_refresh_tokens` (revoking all MCP OAuth grants)
      - `shared_meals` where `created_by_owner_id = ownerId`
      - Records an irreversible SHA-256 hash of `owner_id` in `deleted_owners` inside the same transaction so deleted owners can never be resurrected anonymously, re-adopted on sign-in, or written to by an in-flight push race.
    - Returns HTTP `200` with `DeleteAccountResponse` and `Cache-Control: no-store`.
  - Any other signed-in device immediately receives HTTP `401` on its next `/api/sync/*` or `/api/auth/account` call (and `{ authenticated: false, user: null }` on `/api/auth/me`).
- **Mobile Delete Account flow in More (`apps/mobile`):**
  - Add `deleteAccount()` in `authStore.ts` + a full local reset helper in `syncClient.ts` / `foodLogStore.ts`:
    - Records a delete-attempted marker before calling `DELETE /api/auth/account` with the active `Bearer` session token (keeping the timeout active through response body reading).
    - If the server request fails (offline, timeout, or `5xx`), keeps local state intact and surfaces an actionable error so the user can retry without losing their session. If a retry returns `401` after a prior deletion attempt, offers an explicit **Erase This Device** local-wipe recovery action in the sheet.
    - On HTTP `200` success: persists a crash-safe pending-wipe marker (replayed on startup before hydration/sync/backfill if interrupted), clears the stored auth session (`diana.auth.session.v1`), wipes the local sync outbox/cursor, rotates `ownerId` to a fresh anonymous UUID (preventing any sync back to the deleted `ownerId`), wipes persisted SQLite/AsyncStorage food log data (propagating storage errors instead of swallowing them), resets in-memory food log state to a clean empty state, and clears the pending-wipe marker last.
  - Add **Delete Account** to the **More** tab (`SyncStatusCard.tsx`, moving into `/settings/sync` when [0105](./0105-mobile-more-subscreens.md) is built):
    - **Signed in:** displays a destructive **Delete Account** button that opens a confirmation `Sheet`:
      ```text
      ┌──────────────────────────────────────────────┐
      │ Delete Account                               │
      │                                              │
      │ Signed in as user@example.com                │
      │                                              │
      │ Permanently deletes:                         │
      │ • Your Diana account & sign-in binding       │
      │ • All cloud-synced food, weight & goal data  │
      │ • All active sessions & MCP OAuth tokens     │
      │ • All local logs & data on this device       │
      │                                              │
      │ Type DELETE to confirm                       │
      │ [ DELETE                                   ] │
      │                                              │
      │ [ Cancel ]     [ Permanently Delete Account ]│
      └──────────────────────────────────────────────┘
      ```
    - **Signed out:** shows a clear note that no cloud account is signed in (sign in to delete a cloud account, or use **Clear All Logs** to clear local food log entries).

### What it costs

- **No new dependencies or external infrastructure.** Uses the existing SQLite/Turso sync DB (adding one lightweight `deleted_owners` tombstone table storing only a non-PII SHA-256 hash of deleted `owner_id`s + `deleted_at`), Next.js route handlers, `@diana/contracts` Zod schemas, and `@/ui` primitives (`Sheet`, `Button`, `TextField`).
- **Irreversible hard delete.** Account deletion is immediate and permanent with no soft-delete grace window or recovery; the typed `DELETE` confirmation step in the sheet protects against accidental deletion.
- **Future Sign in with Apple revocation hook.** Once [0203](./0203-apple-auth-and-owner-binding.md) is built and Apple server credentials are configured, Apple Guideline 5.1.1(v) also requires revoking the user's Sign in with Apple token via Apple's `/auth/revoke` endpoint during account deletion; `deleteAccountByOwnerId` should stay structured so that hook plugs in cleanly.

## Requirements

1. **Authenticated API deletion (`DELETE /api/auth/account`):**
   - Requires a valid user session bearer token (`Authorization: Bearer diana_sess_...`); missing, expired, invalid, or admin-only tokens return HTTP `401`.
   - Rate-limited and supports `OPTIONS` CORS preflight.
   - Atomically deletes all rows for the authenticated `owner_id` across `owner_accounts` (and `owner_identities` if that table exists), `auth_sessions`, `sync_records`, `sync_devices`, `oauth_auth_codes`, `oauth_access_tokens`, `oauth_refresh_tokens`, and `shared_meals` (`created_by_owner_id = owner_id`).
   - Returns HTTP `200` with `Cache-Control: no-store` and a `DeleteAccountResponseSchema`-valid JSON payload (`{ ok: true, deletedOwnerId, deleted: { syncRecords, syncDevices, authSessions, oauthTokens, sharedMeals } }`).
   - Does not affect any other `owner_id`'s records, sessions, or tokens.
   - Records a SHA-256 hash of `owner_id` in `deleted_owners` inside the same transaction so deleted owners cannot be accessed anonymously, re-adopted on sign-in, or resurrected by a concurrent push.
   - Any subsequent `/api/sync/*` or `/api/auth/account` request using a previously issued session token for the deleted account returns HTTP `401`, and `/api/auth/me` returns HTTP `200` with `{ authenticated: false, user: null }`.
2. **Mobile `deleteAccount()` and clean local reset:**
   - Calls `DELETE /api/auth/account` with the active session bearer token, keeping the request timeout active until the full response body is read.
   - If the server call fails (offline, timeout, `5xx`, or `401`), does not wipe local data and surfaces a clear error message. If a retry returns `401` after a prior delete attempt, offers an explicit local-only **Erase This Device** recovery option.
   - On HTTP `200`, writes a crash-safe pending-wipe marker (completed at startup before hydration/sync/backfill if interrupted), clears the persisted auth session (`diana.auth.session.v1`), aborts any in-flight sync, clears the sync queue and per-owner cursor/backfill flags, rotates `ownerId` to a fresh UUID before awaiting storage, wipes persisted SQLite/AsyncStorage food log storage (propagating errors), resets in-memory food log state without enqueuing outbound sync diffs, ends any active Live Activity, and clears the pending-wipe marker last.
3. **In-app Delete Account UI in More:**
   - Accessible directly in the **More** tab.
   - When signed in, tapping **Delete Account** opens a confirmation `Sheet` showing the signed-in account, summarizing everything permanently deleted, and requiring the user to type `DELETE` before the destructive confirm action is enabled.
   - Shows loading state during deletion, inline error feedback on failure (plus local-wipe recovery after an ambiguous prior deletion attempt), and a confirmation notice once complete.
   - When signed out, explains that no cloud account is signed in (sign in to delete a cloud account, or use **Clear All Logs** to clear local food log entries).

## Implementation plan

- [x] **Slice 1 — Contracts & API account deletion:** Add `DeleteAccountResponseSchema` in `@diana/contracts`, implement atomic `deleteAccountByOwnerId(client, ownerId)` in `authDb.ts`, add `DELETE /api/auth/account` (+ `OPTIONS`) route handler with session auth and rate limiting, and add unit tests covering deletion, isolation, and post-delete `401` revocation.
  - **Files:** `packages/contracts/src/auth.ts`, `packages/contracts/src/index.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/lib/authDb.test.ts`, `apps/api/src/app/api/auth/account/route.ts`, `apps/api/src/app/api/auth/account/route.test.ts`
  - **Interfaces:** `DeleteAccountResponseSchema`, `DeleteAccountResponse`, `deleteAccountByOwnerId(client, ownerId)`, `DELETE /api/auth/account`, `OPTIONS /api/auth/account`
- [x] **Slice 2 — Mobile local reset & `deleteAccount()`:** Add `resetForAccountDeletion()` to `SyncEngine` / `syncClient.ts`, `resetStateWithoutSync()` to `foodLogRuntime.ts` / `resetLocalFoodLogForAccountDeletion()` to `foodLogStore.ts`, and `deleteAccount()` to `authStore.ts` with unit tests verifying server-error preservation and post-`200` full local reset + `ownerId` rotation.
  - **Files:** `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/store/foodLogRuntime.ts`, `apps/mobile/src/store/foodLogRuntime.test.ts`, `apps/mobile/src/store/foodLogStore.ts`, `apps/mobile/src/lib/auth/authStore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.test.ts`
  - **Interfaces:** `SyncEngine.resetForAccountDeletion()`, `resetSyncForAccountDeletion()`, `FoodLogRuntime.resetStateWithoutSync()`, `resetLocalFoodLogForAccountDeletion()`, `deleteAccount()`
- [x] **Slice 3 — More tab Delete Account UI:** Add `DeleteAccountSheet` with typed `DELETE` confirmation and wire **Delete Account** into the **More** tab (`SyncStatusCard.tsx` / `SettingsScreen.tsx`) with signed-in and signed-out states, loading/error handling, and confirmation notice.
  - **Files:** `apps/mobile/src/features/settings/DeleteAccountSheet.tsx`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/features/settings/SettingsScreen.tsx`
  - **Interfaces:** `DeleteAccountSheet({ visible, user, onClose, onDeleted })`

## Shipped

- Added `DeleteAccountResponseSchema` and `DeleteAccountResponse` in `@diana/contracts` (`packages/contracts/src/auth.ts`).
- Implemented atomic `deleteAccountByOwnerId(client, ownerId)` in `apps/api/src/lib/authDb.ts` deleting all rows for `owner_id` across `owner_identities`, `owner_accounts`, `auth_sessions`, `sync_records`, `sync_devices`, `oauth_auth_codes`, `oauth_access_tokens`, `oauth_refresh_tokens`, and `shared_meals`, while recording a SHA-256 hash in `deleted_owners` inside the same write transaction.
- Added `DELETE /api/auth/account` (+ `OPTIONS` CORS preflight with `DELETE` allowed in `cors.ts`) with session bearer auth, rate limiting, and `Cache-Control: no-store`; enforced `deleted_owners` tombstone checks in `authorizeSyncRequest`, `bindProviderAccountAndCreateSession` (for both `currentOwnerId` and `authenticatedOwnerId`, returning HTTP `401`), and inside `applySyncPush`'s write transaction (`DeletedOwnerError` -> HTTP `401`).
- Implemented crash-safe mobile account deletion in `apps/mobile/src/lib/auth/deleteAccountCore.ts` and `authStore.ts` with a persistent pending-wipe marker replayed on startup (`_layout.tsx`) and before sign-in, response-body timeout enforcement, ambiguous-401 / local-wipe-failure **Erase This Device** recovery, error-propagating `SyncEngine.resetForAccountDeletion()` (with synchronous `ownerId` rotation), and `FoodLogPersistenceDriver.wipeState()` / `FoodLogRuntime.resetStateWithoutSync()` guarding concurrent commits.
- Added `DeleteAccountSheet` (with typed `DELETE` confirmation and optional-email Apple account display) wired into the **More** tab (`SyncStatusCard.tsx`) with signed-in and signed-out states, plus comprehensive unit tests across `@diana/api` and `@diana/mobile`.
