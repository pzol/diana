---
id: 0222-api-and-mobile-shopping-share-friend-suggestions
title: Suggest Diana friends first when sharing the live shopping list
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, plan, shopping-list, friends, sharing, ux]
---

# Suggest Diana friends first when sharing the live shopping list

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md), [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md)

## Brief

### Why

- **Sharing the live shopping list forces users to re-type an email they already connected with in Friends.** Users who already added a partner or family member as a Diana friend must still remember and type their sign-in email (including Apple Hide My Email relays) in the Share shopping list sheet.
- **Friends are invisible from the shopping share sheet.** Because `ShoppingShareSheet` only surfaces a raw email input, users cannot see which of their Diana friends they can invite with a single tap.
- **Mobile clients do not hold friends' raw email addresses.** For privacy, `FriendMember` exposes only `friendOwnerId`, `friendName`, and `friendEmailMasked`, so the mobile app cannot invite a friend through the existing email-only shopping share endpoint.

### What

Surface the user's Diana friends at the top of the **Share shopping list** sheet's **PERMANENT LIVE SHARING (ALL WEEKS)** section so they can invite a friend with one tap before falling back to typing an email address.

```text
  [ Share shopping list ]                                       [ X ]
  ───────────────────────────────────────────────────────────────────
  PERMANENT LIVE SHARING (ALL WEEKS)

  SUGGESTED FRIENDS
  ┌─────────────────────────────────────────────────────────────────┐
  │  Anna K.                                           [ Invite ]   │
  │  a***@gmail.com                                                 │
  ├─────────────────────────────────────────────────────────────────┤
  │  Marek Z.                                          [ Invite ]   │
  │  m***@icloud.com                                                │
  └─────────────────────────────────────────────────────────────────┘

  Or invite by email
  [ partner@email.com                                ] [ Invite ]

  [ Active / Pending members card, if any ]
  ───────────────────────────────────────────────────────────────────
  EXPORT AS TEXT (Wed 30 – Sun 3)
  [ ↗ Share remaining items (1) ]
  [ ↗ Share full list (1) ]
```

#### 1. Suggested Friends First in `ShoppingShareSheet`

- When a signed-in user opens **Share shopping list**, refresh the friends list from `friendsStore` (using cached friends immediately while refreshing in the background).
- Under **PERMANENT LIVE SHARING (ALL WEEKS)**, display a **Suggested friends** card above the email input listing active Diana friends who are not already in `ownedMembers` (neither `active` nor `pending`).
- Each friend row displays the friend's name (falling back to masked email), masked email subtitle when a name is present, and an **Invite** button.
- Tapping **Invite** on a friend opens the same inline confirmation card used for email invites (*"Share every week's list permanently with \<friend\>? They must accept before seeing your list."*) so permanent sharing stays deliberate without requiring any typing.
- Confirming sends the invite by `friendOwnerId`, moves the friend out of the suggestions list into the shared members card as **Pending**, and shows the standard success feedback banner.
- When the user has no unshared friends (either zero friends or every friend is already pending/active), hide the **Suggested friends** card and show the email input directly so the sheet stays compact.
- Keep the existing `partner@email.com` input directly beneath the suggestions (with an *"Or invite by email"* label when suggestions are shown) so users can still invite non-friends by email.

#### 2. Backwards-Compatible Friend Invite Support in API & Contracts

- Extend `InviteShoppingMemberRequestSchema` additively to accept either `{ email }` (existing) or `{ friendOwnerId }` (new). Older mobile clients sending `{ email }` remain 100% compatible.
- In `POST /api/shopping-lists/shared/members`, when `friendOwnerId` is provided:
  - Verify an active mutual friendship exists between `session.ownerId` and `friendOwnerId` (and that the friend's account is not deleted); otherwise reject with a clean `403` / `404` error so arbitrary `ownerId`s cannot be probed or spammed.
  - Resolve the friend's current email and display name server-side from `owner_identities` and reuse the existing `shopping_list_shares` creation, duplicate (`already-shared`), and declined-cooldown logic.
- When serializing `ownedMembers` in `GET /api/shopping-lists/shared` and `POST /api/shopping-lists/shared/members`, include `memberOwnerId` and `memberName` for pending shares whose recipient is already an active friend of the owner (while continuing to omit them for non-friend pending email invites to prevent user enumeration). This lets the mobile sheet reliably deduplicate pending friends out of the suggestions list and display their name in the pending row.

### What it costs

- **Zero DB migrations and zero new endpoints.** Reuses the existing `friendships`, `owner_identities`, and `shopping_list_shares` tables and the existing `POST /api/shopping-lists/shared/members` route.
- **Strictly additive contract change.** No new native dependencies, no sync push/pull changes, and full backwards compatibility with older mobile clients.

## Requirements

<!-- Filled during Stage 2 (build). -->

## Implementation plan

<!-- Filled during Stage 2 (build). -->

## Shipped

<!-- Filled during Stage 4 (built / WRAPUP). -->
