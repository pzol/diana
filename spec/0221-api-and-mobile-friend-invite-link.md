---
id: 0221-api-and-mobile-friend-invite-link
title: Shareable friend invite link via OS share sheet, deep-link acceptance, and clean HTML error handling
status: spec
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

<!-- Filled in Stage 2 (build) before coding. -->

## Implementation plan

<!-- Filled in Stage 2 (build) before coding. -->

## Shipped

<!-- Filled in Stage 4 (built) after review. -->
