---
id: 0221-api-and-mobile-friend-invite-link
title: Shareable friend invite link via OS share sheet, deep-link acceptance, and clean HTML error handling
status: release
build: 68
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, friends, sharing, deep-link, settings, ux, sqlite, turso]
---

# Shareable friend invite link via OS share sheet, deep-link acceptance, and clean HTML error handling

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md)

## Brief

### Why

- **Adding a friend by email breaks when users do not know each other's sign-in email.** Couples, family members, and training partners normally communicate over WhatsApp, iMessage, or Telegram and often sign in with different Google accounts or Apple "Hide My Email" relay addresses.
- **Settings → Friends has no 1-tap way to share a friend invite via the OS share sheet.** Today users must type an email address manually, confirm, and wait for the recipient to navigate to Settings → Friends.
- **Non-JSON server errors leak raw HTML into mobile error banners.** When an endpoint returns an HTML 404 or gateway error page, `authedJsonClient` renders raw `<!DOCTYPE html>...` markup in the UI instead of a plain-language message.

### What

Add a **Share invite link** flow to **More & Settings → Friends** that creates a single-use, 7-day friend invite link and opens the native OS share sheet, paired with a deep-link acceptance screen (`diana://friends/invite/<token>`) and clean HTML error sanitization in `authedJsonClient`.

```text
  [ Settings → Friends → ADD A FRIEND ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  [ friend@example.com                              ]  [ Add ]    │
  │  Allow this friend to see my food log                    [ ON ]  │
  │  ──────────────────────────────────────────────────────────────  │
  │  [ ↗ Share friend invite link ]                                  │
  │  Creates a single-use link (expires in 7 days) to send via       │
  │  WhatsApp, Messages, or any app.                                 │
  └──────────────────────────────────────────────────────────────────┘

  [ Recipient taps link → diana://friends/invite/<token> ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  Friend Invite                                                   │
  │  Piotr invited you to be friends on Diana                        │
  │  • Piotr is sharing their food log with you (read-only)          │
  │                                                                  │
  │  [ Accept & share my food log ]                                  │
  │  [ Accept (view only) ]                                          │
  │  [ Cancel ]                                                      │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Create & Share a Friend Invite Link (`Settings → Friends`)

- Inside **More & Settings → Friends → Add a friend**, add a **`Share friend invite link`** button that uses the current **`Allow this friend to see my food log`** switch value (default **ON**).
- Tapping it calls `POST /api/friends/invite-link` (authenticated, rate-limited under the `friends` bucket), which mints a cryptographically random, single-use, 7-day token stored in a new `friend_invite_links` table (capped at 5 active unused links per user to prevent abuse).
- Immediately opens the native OS share sheet (or copies to clipboard on web via `deliverShareText`) with a short invite message containing both the clickable web redirect link (`<apiUrl>/friends/invite/<token>`) and deep-link support (`diana://friends/invite/<token>`).
- **Web landing redirect (`/friends/invite/[token]` on `apps/api`):** Serves a lightweight HTML page that attempts to open `diana://friends/invite/<token>` immediately, with an **"Open in Diana"** button and brief instructions if Diana is not yet installed.
- **Active links & account deletion:** `DELETE /api/auth/account` purges all invite links created or redeemed by the deleted user.

#### 2. Preview & Accept Invite Link in Diana (`/friends/invite/[token]`)

- Opening `diana://friends/invite/<token>` navigates to `/friends/invite/[token]` in `@diana/mobile`.
- Fetches invite metadata (`GET /api/friends/invite-link/[token]`, returning only inviter display name, masked email, whether they are sharing their log, and expiration — never leaking internal IDs or food data).
- **Signed-out handling:** If the recipient is not signed in, shows the invite summary with a **"Sign in to accept"** button that routes to `/settings/sync` and returns cleanly once signed in.
- **Acceptance:** Tapping **`Accept & share my food log`** or **`Accept (view only)`** calls `POST /api/friends/invite-link/[token]/accept`, which atomically marks the link redeemed (single-use) and creates or activates the mutual `friendships` row (rejecting self-redemption, expired, or already-used tokens with clear messages). On success, refreshes the friends store and navigates to **Settings → Friends** (or **Food Log**) with a confirmation banner.

#### 3. Clean Non-JSON Error Handling (`authedJsonClient`)

- Update `parseErrorDetail` in `apps/mobile/src/lib/authedJsonClient.ts` to detect HTML responses (`content-type: text/html` or body starting with `<!doctype` / `<html`) and return a clean human-readable message (e.g. `"Server endpoint not found (HTTP 404)"` or `"Server returned an unexpected response (HTTP 502)"`) instead of raw HTML markup.

### What it costs

- **Backend schema & routes (`apps/api`):** Adds one idempotent Turso/SQLite table (`friend_invite_links`) plus 3 authenticated/public endpoints (`/api/friends/invite-link`, `/api/friends/invite-link/[token]`, `/api/friends/invite-link/[token]/accept`) and one lightweight Next.js landing page (`/friends/invite/[token]`). Strictly additive — zero changes to sync push/pull or existing mobile clients.
- **Mobile route & helpers (`apps/mobile`):** Adds one Expo Router deep-link route (`apps/mobile/src/app/friends/invite/[token].tsx`), one screen component, and small additions to `friendsClient` / `FriendsSettingsScreen` / `authedJsonClient`. No new native dependencies.

## Requirements

- **R1 (Create & share friend invite link):** Signed-in users on **More & Settings → Friends** can tap **Share friend invite link** (using the current **Allow this friend to see my food log** switch) to mint a single-use, 7-day invite token via `POST /api/friends/invite-link` (rate-limited, capped at 5 active unused links per user by pruning oldest) and open the native OS share sheet (or clipboard fallback on web) with a friendly message containing the shareable redirect URL (`<apiUrl>/friends/invite/<token>`). `DELETE /api/auth/account` purges all invite links created or redeemed by the deleted user.
- **R2 (Web landing redirect & deep-link acceptance):** Opening `<apiUrl>/friends/invite/<token>` renders a lightweight landing page that redirects to `diana://friends/invite/<token>` with an **Open in Diana** CTA. Opening `diana://friends/invite/<token>` in Diana loads `/friends/invite/[token]`, previews inviter name, masked email, and log-sharing flag (`GET /api/friends/invite-link/[token]`), prompts signed-out users to sign in and return, and lets signed-in recipients tap **Accept & share my food log**, **Accept (view only)**, or **Cancel**. Acceptance (`POST /api/friends/invite-link/[token]/accept`) atomically claims the single-use link, creates or activates the mutual friendship, rejects self-redemption, expired, and already-used tokens cleanly, refreshes the friends store, and navigates to Friends.
- **R3 (Clean HTML error handling):** `parseErrorDetail` in `apps/mobile/src/lib/authedJsonClient.ts` detects HTML error bodies (`text/html` content-type or `<!doctype`/`<html` markup) and returns a clean plain-language message (e.g. `"Server endpoint not found (HTTP 404)"` or `"Server returned an unexpected response (HTTP 502)"`) rather than raw HTML markup.

## Implementation plan

- [x] **Slice 1 — Contracts: Friend invite link token, create/preview/accept schemas**
  - *Files:* `packages/contracts/src/friends.ts`, `packages/contracts/src/friends.test.ts`
  - *Interfaces:* `FriendInviteTokenSchema`, `CreateFriendInviteLinkRequestSchema`, `CreateFriendInviteLinkResponseSchema`, `GetFriendInviteLinkResponseSchema`, `AcceptFriendInviteLinkRequestSchema`, `AcceptFriendInviteLinkResponseSchema`.
- [x] **Slice 2 — API: `friend_invite_links` DB table, invite-link endpoints, web redirect page, and account-deletion cleanup**
  - *Files:* `apps/api/src/lib/friendsDb.ts`, `apps/api/src/lib/friendsDb.test.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/app/api/friends/invite-link/route.ts`, `apps/api/src/app/api/friends/invite-link/[token]/route.ts`, `apps/api/src/app/api/friends/invite-link/[token]/accept/route.ts`, `apps/api/src/app/api/friends/invite-link/route.test.ts`, `apps/api/src/app/friends/invite/[token]/page.tsx`
  - *Interfaces:* `createFriendInviteLink`, `getFriendInviteLinkInfo`, `acceptFriendInviteLink`, `deleteAccountByOwnerId` cleanup, REST route handlers, and `/friends/invite/[token]` web redirect page.
- [x] **Slice 3 — Mobile: Share Invite Link button, deep-link acceptance screen, and HTML-safe `authedJsonClient`**
  - *Files:* `apps/mobile/src/lib/authedJsonClient.ts`, `apps/mobile/src/lib/authedJsonClient.test.ts`, `apps/mobile/src/lib/friendsClient.ts`, `apps/mobile/src/lib/friendsClient.test.ts`, `apps/mobile/src/store/friendsStoreCore.ts`, `apps/mobile/src/store/friendsStoreCore.test.ts`, `apps/mobile/src/features/settings/FriendsSettingsScreen.tsx`, `apps/mobile/src/features/settings/FriendInviteAcceptScreen.tsx`, `apps/mobile/src/app/friends/invite/[token].tsx`, `apps/mobile/src/app/_layout.tsx`
  - *Interfaces:* HTML-safe `parseErrorDetail`, `createFriendInviteLink` / `getFriendInviteLink` / `acceptFriendInviteLink` client methods, `Share friend invite link` CTA in `FriendsSettingsScreen`, and `/friends/invite/[token]` acceptance screen.

## Shipped

- Extended `@diana/contracts` (`packages/contracts/src/friends.ts`, `friends.test.ts`) with `FriendInviteTokenSchema` and Zod 4 schemas for creating, previewing, and accepting shareable friend invite links.
- Implemented single-use, 7-day friend invite links in `@diana/api` (`apps/api/src/lib/friendsDb.ts`, `friendsDb.test.ts`, `friendsRoute.ts`, `authDb.ts`, `otel.ts`, `otel.test.ts`, `/api/friends/invite-link/*`, and `/friends/invite/[token]/page.tsx`) with a 5-link per-user active cap, atomic write-transaction claim + friendship activation (with rollback on error and idempotent same-user retry), deleted-creator checks, account-deletion cleanup, log/span token redaction (`sanitizeLoggedPath`), and a mobile-friendly web redirect page to `diana://friends/invite/<token>`.
- Added mobile invite-link sharing, deep-link acceptance, and clean HTML error handling in `@diana/mobile` (`authedJsonClient.ts`, `authedJsonClient.test.ts`, `friendsClient.ts`, `friendsClient.test.ts`, `friendsStoreCore.ts`, `friendsStoreCore.test.ts`, `friendsStore.ts`, `FriendsSettingsScreen.tsx`, `FriendInviteAcceptScreen.tsx`, `/friends/invite/[token]`, `_layout.tsx`) with shared `requestJson`, loopback-origin fallback to `getSyncApiUrl()`, OS share sheet integration, signed-out sign-in prompt, and post-accept confirmation banner.
