---
id: 0203-apple-auth-and-owner-binding
title: Sign in with Apple authentication and ownerId binding alongside Google Sign-In
status: release
build: 41
created: 2026-12-27
updated: 2026-12-27
owner: pzol
tags: [api, mobile, contracts, auth, apple, ios, sync]
---

# Sign in with Apple authentication and ownerId binding alongside Google Sign-In

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md)

## Brief

### Why

- **iOS sign-in parity and App Store compliance.** Diana offers Google Sign-In ([0202](./0202-google-auth-and-owner-binding.md)), and Apple App Store Review Guidelines (4.8) require apps with third-party sign-in on iOS to also offer Sign in with Apple as an equivalent option.
- **Native Face ID / Touch ID sign-in with privacy.** iOS users expect one-tap native Sign in with Apple — including Hide My Email support — without leaving the app for an external browser OAuth flow.
- **Same local-first owner binding and cross-device recovery.** Signing in with Apple should claim an active device's unbound `ownerId` on first sign-in or recover the canonical `ownerId` and synced history on reinstall / a second iOS device, with the same per-owner server authorization as Google.

### What

- **Shared auth contracts (`@diana/contracts`):**
  - Extend `AuthUserSchema` with `provider: "google" | "apple"` (defaulting to `"google"` for backward compatibility with existing stored sessions), keeping `email` optional for Apple accounts that omit email on later sign-ins, and exposing provider subject metadata without breaking existing `GoogleAuthExchangeResponse` consumers.
  - Add `AppleAuthExchangeRequestSchema` (`identityToken`, optional `rawNonce`, optional first-sign-in `fullName` / `email`, `currentOwnerId`, `deviceId`, `platform`) and `AppleAuthExchangeResponseSchema` (same session shape as Google: `{ ok: true, sessionToken, expiresAt, user, adoptedExistingOwner }`).
- **Backend Apple token verification & multi-provider owner binding (`apps/api`):**
  - Native Node `crypto` RS256 Apple identity token verifier (`appleAuth.ts`) against Apple's JWKS (`https://appleid.apple.com/auth/keys`, cached by `kid` with refresh cooldown and fetch timeout, reusing shared JWKS/JWT primitives with `googleAuth.ts`).
  - Validates `iss === "https://appleid.apple.com"`, `aud` against `DIANA_APPLE_CLIENT_IDS` (comma-separated, e.g. `app.diana.calories`), `exp`, `nbf`, `sub`, optional SHA-256 `nonce` check when `rawNonce` is supplied, and `email_verified` (handling Apple's boolean `true` or string `"true"`).
  - Generalize `authDb.ts` storage with a provider-keyed `owner_identities` table (`PRIMARY KEY (provider, provider_sub)`, indexed by `owner_id`) and provider-aware `auth_sessions`, idempotently migrating existing `owner_accounts` rows on schema init so existing Google sessions and bindings remain intact.
  - Preserve stored `email` and `name` on subsequent Apple sign-ins when Apple omits them (Apple only supplies `fullName` on first authorization).
  - Add `POST /api/auth/apple` using the same claim-if-unbound / recover-existing `ownerId` semantics as `POST /api/auth/google`, issuing the same 90-day SHA-256-hashed `diana_sess_...` bearer token that authorizes `/api/sync/*`, `/api/auth/me`, and `/api/auth/logout`.
  - Allow an already-authenticated session (`Authorization: Bearer diana_sess_...`) calling `/api/auth/apple` or `/api/auth/google` to link the second provider to the same `ownerId` (so a user on both Android and iOS can share one `ownerId` across Google and Apple without unsafe auto-merging by email).
- **Mobile native Sign in with Apple (`apps/mobile`):**
  - Install `expo-apple-authentication` via `npx expo install` and enable `ios.usesAppleSignIn: true` + the `expo-apple-authentication` config plugin in `apps/mobile/app.json` (adding the `com.apple.developer.applesignin` entitlement).
  - Add `exchangeAppleIdentityToken(...)` and provider-agnostic `signOutAccount()` (keeping `signOutGoogleAccount` as an alias or replacing cleanly) in `authStore.ts`, generating a cryptographic nonce per Apple sign-in request.
  - Update the Account section in `SyncStatusCard.tsx` from `GOOGLE ACCOUNT` to `ACCOUNT`:
    - When signed out: show the native **Sign in with Apple** button on iOS (when `AppleAuthentication.isAvailableAsync()` is true) alongside **Sign in with Google**.
    - When signed in: show the provider badge (`Apple` or `Google`), display name / email (or `"Apple Account"` fallback when hidden), and **Sign out**.

### What it costs

- Adds `expo-apple-authentication` to `apps/mobile` and requires a native iOS prebuild (`expo prebuild` / new TestFlight build) so the `com.apple.developer.applesignin` entitlement and Apple Developer App ID capability are included.
- Requires enabling the **Sign in with Apple** capability for `app.diana.calories` in Apple Developer Portal and setting `DIANA_APPLE_CLIENT_IDS=app.diana.calories` on the API server; server degrades cleanly with HTTP `503` if unconfigured.
- Scope note: v1 covers native Sign in with Apple on **iOS** (Android and Web continue using Google Sign-In). Adding Apple web OAuth via an Apple Services ID + HTTPS callback can follow later if needed.

## Requirements

1. First Sign in with Apple on an unbound device binds `("apple", sub)` to `currentOwnerId` so existing synced records remain owned by that user without duplication.
2. Signing in with the same Apple account on a second device or after reinstall returns the canonical `ownerId`, adopts it locally, pulls all server records, and pushes any local outbox items under the canonical `ownerId`.
3. Subsequent Apple sign-ins that omit `fullName` or `email` preserve the previously stored `name` and `email` rather than overwriting them with empty values.
4. Apple identity tokens are verified against Apple's JWKS (`https://appleid.apple.com/auth/keys`) for RS256 signature, `iss === "https://appleid.apple.com"`, `aud` in `DIANA_APPLE_CLIENT_IDS`, `exp`, `nbf`, `sub`, optional SHA-256 `nonce` match when `rawNonce` is supplied, and `email_verified` (`true` or `"true"`) when `email` is present.
5. Existing `owner_accounts` rows and Google sessions migrate idempotently into `owner_identities` without logging out or breaking existing Google users, and `AuthUserSchema` remains backward-compatible with stored v1 sessions.
6. An authenticated user calling `/api/auth/apple` or `/api/auth/google` with their active `Authorization: Bearer diana_sess_...` token links the second provider to their existing `ownerId` (unless that provider identity is already bound to a different `ownerId`).
7. On iOS where `AppleAuthentication.isAvailableAsync()` is true, `SyncStatusCard` displays a native Sign in with Apple button alongside Google Sign-In; signed-in state shows the provider badge (`Apple` or `Google`) and signs out cleanly without deleting local logs.

## Implementation plan

### Task 1: Shared Apple and multi-provider auth contracts
**Files:** `packages/contracts/src/auth.ts`, `packages/contracts/src/auth.test.ts`, `packages/contracts/src/index.ts`
**Interfaces:** `AuthProviderSchema`, updated `AuthUserSchema` (backward-compatible `provider` defaulting to `"google"`, optional `email`, optional `googleSub` / `appleSub` / `providerSub`), `AppleAuthExchangeRequestSchema`, `AppleAuthExchangeResponseSchema`
- [x] Deliver Zod 4 schemas and unit tests for multi-provider `AuthUser` and Apple auth exchange requests/responses while preserving backward compatibility with existing Google auth payloads and stored v1 sessions.

### Task 2: Server Apple JWT verification, multi-provider owner binding, and `/api/auth/apple`
**Files:** `apps/api/src/lib/jwksAuth.ts`, `apps/api/src/lib/googleAuth.ts`, `apps/api/src/lib/appleAuth.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/app/api/auth/apple/route.ts`, `apps/api/src/app/api/auth/google/route.ts`, `apps/api/src/lib/authDb.test.ts`
**Interfaces:** shared JWKS/JWT RS256 verifier, `verifyAppleIdentityToken`, `AppleAuthError`, `VerifiedAppleIdentity`, `owner_identities` table with idempotent migration from `owner_accounts`, `bindProviderAccountAndCreateSession`, `POST /api/auth/apple`, and authenticated second-provider linking
- [x] Deliver Apple RS256 JWKS verification, provider-keyed `owner_identities` + `auth_sessions` migration, `POST /api/auth/apple`, authenticated provider linking on `/api/auth/apple` and `/api/auth/google`, and Vitest tests covering verification, binding, second-device recovery, preserved name/email, nonce checks, and provider linking.

### Task 3: Mobile native Sign in with Apple, auth store, and Account UI
**Files:** `apps/mobile/package.json`, `apps/mobile/app.json`, `apps/mobile/src/lib/auth/authStore.ts`, `apps/mobile/src/lib/auth/authStore.test.ts`, `apps/mobile/src/features/settings/SyncStatusCard.tsx`
**Interfaces:** `expo-apple-authentication` dependency and iOS entitlement config, `exchangeAppleIdentityToken`, `signOutAccount` (with `signOutGoogleAccount` alias), `AppleSignInButton` using `expo-crypto` nonce + SHA-256 hash, and updated `ACCOUNT` section in `SyncStatusCard`
- [x] Install `expo-apple-authentication`, enable `ios.usesAppleSignIn: true` and its config plugin, wire Apple Sign-In + nonce exchange in `authStore.ts`, update `SyncStatusCard.tsx` to show Sign in with Apple alongside Google on iOS, and add unit tests.

## Shipped

- Delivered multi-provider `@diana/contracts` auth schemas (`AuthProvider`, backward-compatible `AuthUser` with `provider` defaulting to `"google"` and optional `email`, `AppleAuthExchangeRequest`, and shared `AuthExchangeResponse`) plus unit tests.
- Delivered `@diana/api` shared RS256 JWKS/JWT verification (`jwksAuth.ts`), Apple identity token verification (`appleAuth.ts` validating `iss`, `aud` via `DIANA_APPLE_CLIENT_IDS`, `exp`/`nbf`/`sub`, `email_verified`, and SHA-256 `nonce`), shared bounded-body auth exchange handler (`authRoute.ts` with 32 KB cap, rate limiting, and strict 401 on invalid/expired bearer tokens), provider-keyed `owner_identities` + provider-aware `auth_sessions` with idempotent migration from `owner_accounts`, `POST /api/auth/apple`, authenticated second-provider linking, `mcpOAuth.ts` migration to `owner_identities`, and Vitest tests.
- Delivered `@diana/mobile` native iOS Sign in with Apple (`expo-apple-authentication` with `ios.usesAppleSignIn: true` and cryptographic SHA-256 nonce), `exchangeAppleIdentityToken` and `signOutAccount` in `authStore.ts`, pure auth helpers + tests (`authHelpers.ts` / `authHelpers.test.ts`), and updated `ACCOUNT` controls in `SyncStatusCard.tsx` supporting native Apple Sign-In, Google Sign-In, provider badges, and in-app second-provider account linking.
