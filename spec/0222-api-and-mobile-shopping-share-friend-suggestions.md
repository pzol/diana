---
id: 0222-api-and-mobile-shopping-share-friend-suggestions
title: Suggest Diana friends first when sharing the live shopping list
status: release
build: 69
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

- **R1 (Additive friend-invite contract):** `InviteShoppingMemberRequestSchema` accepts either `{ email }` (existing) or `{ friendOwnerId }` (new, non-empty string up to 200 chars), rejecting requests that supply neither or both, while keeping all existing response schemas backwards-compatible with older mobile clients.
- **R2 (Server-side friend verification & member metadata):** `POST /api/shopping-lists/shared/members` accepts `{ friendOwnerId }`, verifies an active mutual friendship exists in `friendships` and the friend is not in `deleted_owners` (returning `403` when not friends and `404` when the friend's account is unavailable/deleted), resolves the friend's current email and display name from `owner_identities`, and reuses existing share creation, `already-shared`, and declined-cooldown behavior. Both `POST /api/shopping-lists/shared/members` and `GET /api/shopping-lists/shared` include `memberOwnerId` and `memberName` on pending `ownedMembers` entries whose recipient is an active friend of the owner, while continuing to omit them for non-friend pending email invites.
- **R3 (Friends-first shopping share sheet):** When a signed-in user opens **Share shopping list**, `ShoppingListView` refreshes friends from `friendsStore` and passes active friends plus an `onInviteFriend` handler into `ShoppingShareSheet`. `ShoppingShareSheet` displays a **SUGGESTED FRIENDS** card above the email input listing active friends not already present in `members` (matched by `memberOwnerId`), each with name/masked email and an **Invite** button that opens the existing inline permanent-sharing confirmation card and submits by `friendOwnerId`. When there are no unshared friends, the **SUGGESTED FRIENDS** card is hidden and the email input is shown directly without the *"Or invite by email"* divider label.

## Implementation plan

- [x] **Slice 1 — Contracts: Additive `friendOwnerId` invite request schema**
  - *Files:* `packages/contracts/src/sharedShoppingList.ts`, `packages/contracts/src/sharedShoppingList.test.ts`
  - *Interfaces:* `InviteShoppingMemberRequestSchema`, `InviteShoppingMemberRequest` (union of `{ email }` and `{ friendOwnerId }`).
- [x] **Slice 2 — API: Friend-verified shopping list invite and friend-aware pending member metadata**
  - *Files:* `apps/api/src/lib/sharedShoppingDb.ts`, `apps/api/src/lib/sharedShoppingDb.test.ts`, `apps/api/src/app/api/shopping-lists/shared/members/route.ts`, `apps/api/src/app/api/shopping-lists/shared/route.test.ts`
  - *Interfaces:* `InviteShoppingListMemberParams` (`targetEmail` | `friendOwnerId`), `inviteShoppingListMember`, `listSharedShoppingLists` (attaching `memberOwnerId` and `memberName` for active-friend pending shares), `POST /api/shopping-lists/shared/members`.
- [x] **Slice 3 — Mobile: Friends-first suggestions in `ShoppingShareSheet` and store/client wiring**
  - *Files:* `apps/mobile/src/lib/sharedShoppingClient.ts`, `apps/mobile/src/lib/sharedShoppingClient.test.ts`, `apps/mobile/src/store/sharedShoppingStoreCore.ts`, `apps/mobile/src/store/sharedShoppingStoreCore.test.ts`, `apps/mobile/src/features/plan/ShoppingShareSheet.tsx`, `apps/mobile/src/features/plan/ShoppingShareSheetHelpers.ts`, `apps/mobile/src/features/plan/ShoppingShareSheetHelpers.test.ts`, `apps/mobile/src/features/plan/ShoppingListView.tsx`
  - *Interfaces:* `InviteShoppingMemberOptions` (`email` | `friendOwnerId`), `inviteShoppingMember`, `sharedShoppingStoreCore.inviteFriend`, `filterSuggestedFriendsForShoppingShare`, `ShoppingShareSheetProps` (`friends`, `onInviteFriend`).

## Shipped

- Extended `@diana/contracts` (`packages/contracts/src/sharedShoppingList.ts`, `sharedShoppingList.test.ts`) so `InviteShoppingMemberRequestSchema` additively accepts either `{ email }` or `{ friendOwnerId }` (non-strict, backwards-compatible with older mobile clients).
- Updated `@diana/api` (`apps/api/src/lib/inviteConstants.ts`, `friendsDb.ts`, `sharedShoppingDb.ts`, `sharedShoppingDb.test.ts`, `apps/api/src/app/api/shopping-lists/shared/members/route.ts`, `apps/api/src/app/api/shopping-lists/shared/route.test.ts`) to support `friendOwnerId` invites with active-friendship verification (`403` for non-friends, `404` for deleted/missing accounts, `400` for self, `429` for 24h decline cooldown) and to include `memberOwnerId` and `memberName` on pending `ownedMembers` entries whose recipient is an active friend while keeping non-friend pending invites anonymous.
- Updated `@diana/mobile` (`apps/mobile/src/lib/sharedShoppingClient.ts`, `sharedShoppingClient.test.ts`, `apps/mobile/src/store/sharedShoppingStoreCore.ts`, `sharedShoppingStore.ts`, `sharedShoppingStoreCore.test.ts`, `apps/mobile/src/features/plan/ShoppingShareSheetHelpers.ts`, `ShoppingShareSheetHelpers.test.ts`, `ShoppingShareSheet.tsx`, `ShoppingListView.tsx`) to refresh friends on sheet open, surface unshared active Diana friends first in a **SUGGESTED FRIENDS** card above **"Or invite by email"** with 1-tap **Invite** + inline confirmation, and map `403`/`404`/`429` errors cleanly with automatic friends refresh on `403`/`404`.
