---
id: 0204-api-and-mobile-account-deletion
title: Account deletion API endpoint and in-app Delete Account flow in More
status: spec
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
    - Returns HTTP `200` with `DeleteAccountResponse` and `Cache-Control: no-store`.
  - Any other signed-in device immediately receives HTTP `401` on its next `/api/auth/me` or `/api/sync/*` call.
- **Mobile Delete Account flow in More (`apps/mobile`):**
  - Add `deleteAccount()` in `authStore.ts` + a full local reset helper in `syncClient.ts` / `foodLogStore.ts`:
    - Calls `DELETE /api/auth/account` with the active `Bearer` session token.
    - If the server request fails (offline, timeout, or `5xx`), keeps local state intact and surfaces an actionable error so the user can retry without losing their session.
    - On HTTP `200` success: clears the stored auth session (`diana.auth.session.v1`), wipes the local sync outbox/cursor, rotates `ownerId` to a fresh anonymous UUID (preventing any sync back to the deleted `ownerId`), and resets local food log state (entries, recents, custom foods, weights, body composition, goal plan, and targets) to a clean empty state.
  - Add **Delete Account** to the **Account & Server Sync** subscreen (`/settings/sync`, per [0105](./0105-mobile-more-subscreens.md)) in a dedicated Danger Zone card below `SyncStatusCard`:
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
    - **Signed out:** shows a clear note that no cloud account is signed in (sign in to delete a cloud account, or use **Clear All Logs** to wipe local-only device data).

### What it costs

- **No new dependencies or infrastructure.** Uses existing SQLite/Turso tables, Next.js route handlers, `@diana/contracts` Zod schemas, and `@/ui` primitives (`Sheet`, `Button`, `TextField`).
- **Irreversible hard delete.** Account deletion is immediate and permanent with no soft-delete grace window or recovery; the typed `DELETE` confirmation step in the sheet protects against accidental deletion.
- **Future Sign in with Apple revocation hook.** Once [0203](./0203-apple-auth-and-owner-binding.md) is built and Apple server credentials are configured, Apple Guideline 5.1.1(v) also requires revoking the user's Sign in with Apple token via Apple's `/auth/revoke` endpoint during account deletion; `deleteAccountByOwnerId` should stay structured so that hook plugs in cleanly.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
