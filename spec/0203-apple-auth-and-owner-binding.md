---
id: 0203-apple-auth-and-owner-binding
title: Sign in with Apple authentication and ownerId binding alongside Google Sign-In
status: spec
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

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
