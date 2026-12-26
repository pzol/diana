---
id: 0202-google-auth-and-owner-binding
title: Google Sign-In authentication and binding ownerId to Google accounts
status: built
created: 2026-12-25
updated: 2026-12-25
owner: pzol
tags: [api, mobile, contracts, auth, google, sync]
---

# Google Sign-In authentication and binding ownerId to Google accounts

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md)

## Shipped

- Delivered `@diana/contracts` auth schemas (`AuthUser`, `GoogleAuthExchangeRequest/Response`, `AuthMeResponse`) and unit tests.
- Delivered `@diana/api` RS256 Google JWKS verifier (`googleAuth.ts` requiring non-empty `DIANA_GOOGLE_CLIENT_IDS`, `nbf`/`exp`/`iss`/`aud` checks, JWKS cooldown & timeout), `owner_accounts` + `auth_sessions` tables (`authDb.ts`), `/api/auth/{google,me,logout}`, per-owner authorization across `/api/sync/*` and `/api/mcp`, and Vitest tests.
- Delivered `@diana/mobile` Google Sign-In (`expo-auth-session` + `expo-web-browser`), `authStore.ts` (instant local sign-out), epoch-guarded `SyncEngine.adoptAuthenticatedOwner` with per-owner `lastServerSeq`, Android `app.diana.calories` redirect scheme, and Google Account controls in `SyncStatusCard.tsx`.

## Brief

### Why

- **One identity across Android, iOS, and Web.** Currently each device generates an independent anonymous UUIDv4 `ownerId`. Binding `ownerId` to a Google account (`google_sub → owner_id`) lets a second device or reinstall automatically recover the exact same `ownerId` and pull all synced food logs, weights, body fat %, and goals.
- **Keep existing data intact on first sign-in.** Signing in with Google on an already-active device claims that device's existing `ownerId` (and all records already synced under it) rather than creating an empty account.
- **Per-owner server authorization.** Once an `ownerId` is bound to a Google account, only a valid session belonging to that owner (or the server's admin/MCP token) can push or pull that owner's records.
- **Local-first stays frictionless.** Users can keep logging locally without signing in; Google sign-in upgrades sync to an authenticated session.

### What

- **Shared auth contracts (`@diana/contracts`):**
  - `AuthUserSchema`, `GoogleAuthExchangeRequestSchema`, `GoogleAuthExchangeResponseSchema`, `AuthMeResponseSchema`.
- **Backend auth & owner-binding (`apps/api`):**
  - New tables in the `@libsql/client` sync DB (`owner_accounts` and `auth_sessions`).
  - Native Node `crypto` RS256 Google ID token verifier against Google's JWKS (`https://www.googleapis.com/oauth2/v3/certs`, cached by `kid`), checking `iss`, `aud` (against `DIANA_GOOGLE_CLIENT_IDS`), `exp`, and `email_verified`.
  - `POST /api/auth/google` — verifies Google `idToken`, binds `google_sub → owner_id` (claiming `currentOwnerId` if unbound, or returning the existing canonical `owner_id` for returning accounts), issues a 90-day opaque bearer session token (stored hashed via SHA-256), and returns `{ sessionToken, expiresAt, user, adoptedExistingOwner }`.
  - `GET /api/auth/me` — returns the authenticated `AuthUser` for a valid session token.
  - `POST /api/auth/logout` — revokes the current session token.
  - Upgraded `/api/sync/*` auth:
    - Session bearer tokens (`diana_sess_...`) authorize ONLY their own bound `ownerId` (`403` on cross-owner access).
    - Static `DIANA_SYNC_TOKEN` continues to work for MCP / admin access.
    - Unauthenticated requests are rejected (`401`) if the target `ownerId` is already bound to a Google account (or if `DIANA_REQUIRE_AUTH=true`), while remaining allowed for unbound anonymous devices during rollout.
- **Mobile Google Sign-In & account binding (`apps/mobile`):**
  - Cross-platform Google Sign-In using `expo-auth-session` + `expo-web-browser` (Android, iOS, Web) configured via `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, and `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (embedded via `app.config.ts`).
  - `authStore.ts` persisting the Diana session token + Google user profile in `AsyncStorage`.
  - `SyncEngine.adoptAuthenticatedOwner(ownerId, sessionToken)` which binds the session token, adopts the canonical `ownerId`, rewrites any queued outbox records to that `ownerId`, resets `lastServerSeq` if switching owners (e.g. second device), and triggers immediate pull + push.
  - **Account & Sync** controls inside `SyncStatusCard.tsx` in More & Settings: **Sign in with Google**, signed-in account pill (email + bound `ownerId`), and **Sign out**.

### What it costs

- Adds `expo-auth-session` and `expo-web-browser` to `apps/mobile` (installed via `npx expo install` for SDK 58 compatibility).
- Requires Google OAuth Client IDs (from Google Cloud Console) configured via env vars before live sign-in works on device; server and mobile degrade gracefully with a clear configuration message until set.

## Requirements

1. First Google sign-in on an existing device binds `google_sub` to `currentOwnerId` (when unbound) so existing synced records remain owned by that user without duplication.
2. Signing in with the same Google account on a second device returns the canonical `ownerId`, adopts it locally, pulls all server records, and pushes any local outbox items under the canonical `ownerId`.
3. Bound `ownerId`s reject unauthenticated sync requests (`401`) and cross-owner session tokens (`403`).
4. Session tokens are stored only as SHA-256 hashes on the server and expire after 90 days.
5. Signing out clears the session token without deleting local food logs or weights.

## Implementation plan

### Task 1: Shared auth contracts
**Files:** `packages/contracts/src/auth.ts`, `packages/contracts/src/auth.test.ts`, `packages/contracts/src/index.ts`
- [x] Deliver Zod 4 schemas and unit tests for `AuthUser`, `GoogleAuthExchangeRequest`, `GoogleAuthExchangeResponse`, and `AuthMeResponse`.

### Task 2: Server Google token verification, owner binding, and per-owner sync auth
**Files:** `apps/api/src/lib/authDb.ts`, `apps/api/src/lib/authDb.test.ts`, `apps/api/src/lib/googleAuth.ts`, `apps/api/src/lib/syncDb.ts`, `apps/api/src/app/api/auth/google/route.ts`, `apps/api/src/app/api/auth/me/route.ts`, `apps/api/src/app/api/auth/logout/route.ts`, `apps/api/src/app/api/sync/push/route.ts`, `apps/api/src/app/api/sync/pull/route.ts`, `apps/api/src/app/api/sync/status/route.ts`
- [x] Deliver `owner_accounts` + `auth_sessions` tables, RS256 JWKS Google ID token verification, `/api/auth/google`, `/api/auth/me`, `/api/auth/logout`, per-owner authorization on `/api/sync/*`, and Vitest tests covering binding, second-device adoption, bound-owner 401/403 enforcement, and logout.

### Task 3: Mobile Google Sign-In, auth store, and SyncEngine owner adoption
**Files:** `apps/mobile/package.json`, `apps/mobile/app.config.ts`, `apps/mobile/src/lib/auth/authStore.ts`, `apps/mobile/src/lib/sync/syncEngine.ts`, `apps/mobile/src/lib/sync/syncClient.ts`, `apps/mobile/src/lib/sync/sync.test.ts`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`, `apps/mobile/src/app/_layout.tsx`
- [x] Install `expo-auth-session` and `expo-web-browser`, wire Google Sign-In + `authStore` + `SyncEngine.adoptAuthenticatedOwner`, update `SyncStatusCard` with Sign in with Google / account status / Sign out, and add unit tests.
