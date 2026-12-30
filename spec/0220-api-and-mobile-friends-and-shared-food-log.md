---
id: 0220-api-and-mobile-friends-and-shared-food-log
title: Friends management in Settings, read-only friend food log viewing, and copying meals/items from friends
status: release
build: 67
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, friends, sharing, food-log, timeline, settings, copy, sync, sqlite, turso, ux]
---

# Friends management in Settings, read-only friend food log viewing, and copying meals/items from friends

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0101-mobile-food-log-timeline-and-calendar.md](./0101-mobile-food-log-timeline-and-calendar.md), [0105-mobile-more-subscreens.md](./0105-mobile-more-subscreens.md), [0201-api-and-mobile-record-sync.md](./0201-api-and-mobile-record-sync.md), [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md)

## Brief

### Why

- **Couples, families, and training partners who eat the same meals have to log every ingredient twice.** Even when one person has already weighed, scanned, or AI-logged a shared dinner, the other person cannot browse their log and copy the meal or individual foods into their own day.
- **Diana has no central Friends list or per-friend sharing controls in Settings.** Live sharing currently exists only inside Plan → Shopping (`0219`), with no general friend relationship or privacy toggle for granting read-only access to a user's food log.
- **Sharing a one-off meal link does not support ongoing daily collaboration.** Exported meal bundles require the sender to manually package and send every meal, rather than letting an approved friend check today's or yesterday's log on demand and copy what they ate.

### What

Add a **Friends** management subscreen in **More & Settings** (reusing the same registered-user email invite and acceptance pattern as `0219` Shopping List live sharing) and let approved friends browse each other's **Food Log** read-only and copy single items, whole meals, or full days directly into their own log.

```text
  [ More & Settings → Account & Sync ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  ☁  Account & Server Sync         Signed in · Synced             │
  │  👥 Friends                       2 friends · 1 pending invite  ›│
  │  ✦  AI Credits                    ...                            │
  └──────────────────────────────────────────────────────────────────┘

  [ Settings → Friends ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  ADD A FRIEND                                                    │
  │  [ friend@example.com                              ]  [ Add ]    │
  │  [✓] Allow this friend to see my food log                        │
  ├──────────────────────────────────────────────────────────────────┤
  │  PENDING INVITES (1)                                             │
  │  Anna K. (a•••@example.com)                                      │
  │  [ Accept & share my log ]  [ Accept view-only ]  [ Decline ]    │
  ├──────────────────────────────────────────────────────────────────┤
  │  FRIENDS (2)                                                     │
  │  Anna K. · a•••@example.com                                      │
  │  Can see my food log                                     [ ON ]  │
  │  Shares their food log with you · [ Remove ]                     │
  │  ──────────────────────────────────────────────────────────────  │
  │  Marek Z. · m•••@example.com                                     │
  │  Can see my food log                                     [OFF ]  │
  │  Shares their food log with you · [ Remove ]                     │
  └──────────────────────────────────────────────────────────────────┘
```

```text
  [ Food Log Tab — when at least 1 friend shares their log ]
  ┌──────────────────────────────────────────────────────────────────┐
  │ [ My log ]  [ ● Anna's log ]                                     │  ← dropdown at 3+ logs
  ├──────────────────────────────────────────────────────────────────┤
  │  👁 Viewing Anna's log (read-only)                 [ Copy day ]  │
  │  <   Tue, Dec 30   >                                [ Today ]    │
  │  1,420 kcal · P 108g · C 134g · F 46g · Fiber 24g                │  ← eaten totals only
  ├──────────────────────────────────────────────────────────────────┤
  │  08:00 · 480 kcal                                 [ Copy meal ]  │
  │    Owsianka z borówkami · 320 g               340 kcal   [Copy]  │
  │    Skyr naturalny · 150 g                     140 kcal   [Copy]  │
  │  13:00 · 690 kcal                                 [ Copy meal ]  │
  │    Makaron z indykiem · 420 g                 690 kcal   [Copy]  │
  ├──────────────────────────────────────────────────────────────────┤
  │  ✓ Copied 2 items to Today 08:00                 [View] [Undo]   │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Friends Management in Settings (`More & Settings → Friends`)

- **Entry point & searchability:** Adds a **Friends** row under **Account & Sync** in `MoreHubScreen` (route `/settings/friends`), with a badge when incoming friend invites are pending, and indexes it in Settings pull-to-search (`friends`, `share log`, `invites`, `copy meals`).
- **Auth requirement:** Requires a signed-in Diana account (Google or Apple Bearer session) with cloud sync enabled. Signed-out users see an explanation and a direct button to **Account & Server Sync** to sign in.
- **Add friend by email (mirroring `0219`):**
  - Enter a registered Diana user's email (manual email entry on all platforms; optional Contacts picker deferred to avoid adding a native dependency).
  - Shows a confirmation step (*"Send friend invite to a•••@example.com?"*) before creating the invite.
  - Starts in **`Pending`** until the recipient accepts in their app, never revealing the recipient's display name or owner ID to the sender prior to acceptance.
  - **Unregistered fallback:** If no Diana account exists for that email, keeps the typed email and offers a **Send invite** button (native OS share sheet) so the person can install and sign in to Diana.
  - Applies the same per-owner rate limits and 24-hour decline cooldown as `0219`, and rejects self-invites.
- **Per-friend directional food-log permission:**
  - Friendships are mutual once accepted, while **food-log visibility is controlled independently by each user** via a per-friend **`Can see my food log`** switch.
  - Inviter chooses whether to share their food log when inviting (default **ON**); recipient chooses **Accept & share my log** (default) or **Accept (view only)** when accepting.
  - Toggling **`Can see my food log`** OFF immediately revokes that friend's read access to the user's food log without unfriending them.
  - **Remove friend** requires confirmation and immediately removes the friendship and log access in both directions.
- **Account deletion:** `DELETE /api/auth/account` purges all friendships and pending invites referencing the deleted user.

#### 2. Read-Only Friend Food Log Viewer (in Food Log Tab)

- **Log switcher:** Appears at the top of the **Food Log** tab only when at least one active friend is sharing their food log with the current user (solo users see no extra chrome). Uses pills for 2 logs (`My log` | `Anna's log`) and a compact dropdown selector at 3+ logs.
- **Clear read-only context:** When viewing a friend's log, a compact tinted banner indicates **`Viewing <Name>'s log (read-only)`**. All mutating controls (Add Food, Edit Entry, Swipe-to-Delete, Delete Meal, Bowel quick-log, Goal/Target editing) are hidden or disabled so the user can never accidentally edit a friend's day.
- **Date navigation & freshness:** Supports `<` / `>` day stepping, jumping to Today, and pull-to-refresh. Fetches the friend's synced `food_entry` records for the requested date (excluding deleted entries and optionally hiding future unlogged placeholders) from the server. Clearly displays **`Offline`**, **`No entries synced for this day`**, or **`Access removed`** if the friend turned off log sharing or unfriended them.
- **Strict privacy boundary:**
  - Exposes **only** the friend's `food_entry` records (food name, brand, serving/grams, hour, macros, extended nutrients, planned/eaten flag) for the requested date.
  - Never exposes the friend's weight/body composition, bowel entries, AI food photos, calorie/macro targets, TDEE, goal plan, health/allergen profiles, or private settings. The summary header shows **consumed totals only** (kcal, P, C, F, fiber).

#### 3. Copying Items, Meals, or Full Days from a Friend's Log

- **Three copy granularities:**
  1. **Copy single item:** Tapping an entry (or its **Copy** button) opens a compact copy sheet prefilled with **Today** and the entry's hour (editable date, hour, and gram/serving scaling) and saves a new independent `FoodEntry` into **My log**.
  2. **Copy whole meal (hour):** Tapping **`Copy meal`** on any hour header opens the copy target sheet (target date + target hour, defaulting to Today at that hour) and copies all items in that hour into **My log**.
  3. **Copy whole day:** Tapping **`Copy day`** in the friend's day banner opens a target-date picker (defaulting to Today) and copies all entries from that day into **My log**, preserving each entry's hour.
- **Local-first independence & Undo:**
  - Copied entries get fresh local IDs, `status: "planned"` when copied to a future date (matching Diana's existing copy flow) or `status: "eaten"` for today/past dates, and land in the viewer's own `foodLogStore` (updating recents and pushing via normal sync). Later edits or deletes by either user never affect the other's log.
  - Every copy shows an inline toast (**`Copied N items to Today HH:00`**) with **`View`** (switches back to `My log` on the target date) and **`Undo`** (deletes the newly created local entries).

### What it costs

- **Backend schema & authenticated routes (`apps/api`):** Adds one Turso/SQLite table (`friendships` storing bidirectional pending/active friend edges plus independent `requester_shares_log` and `recipient_shares_log` booleans, timestamps, and decline cooldown) and authenticated REST endpoints under `/api/friends/*` (list friends/invites, send invite, accept/decline, toggle log-sharing, remove friend, and `GET /api/friends/[friendOwnerId]/food-log?date=YYYY-MM-DD` reading directly from existing `sync_records` via the existing `(owner_id, entity_type, date_key)` index).
- **Zero sync-protocol or mobile-DB migration cost:** Reuses existing `sync_records` (`entity_type = 'food_entry'`) on the server — no new sync entity type is required, preserving full backwards compatibility with older mobile clients. Friend log views are fetched on demand with lightweight in-memory per-date caching.
- **No push/WebSocket infrastructure:** Invites and friend log reads use standard authenticated HTTPS REST requests (fetched on Settings/Food Log focus and pull-to-refresh).

## Requirements

- **R1 (Settings → Friends management & invites):** Signed-in users can open **More & Settings → Account & Sync → Friends** (`/settings/friends`, indexed in Settings pull-to-search, with a pending-invite badge on the hub row). Users can invite registered Diana accounts by email (confirmation dialog, hidden recipient name/ownerId until acceptance, unregistered OS-share fallback, per-owner rate limits, 24-hour directional decline cooldown, and self-invite rejection), cancel outgoing pending invites, accept or decline incoming invites, and remove active friends with confirmation. Signed-out users see a clear sign-in CTA.
- **R2 (Per-friend directional food-log permission & account deletion):** Each accepted friendship has independent per-direction `canViewMyLog` / `canViewTheirLog` flags. Inviters pick whether to share their log on invite (default ON); recipients pick **Accept & share my log** (default) or **Accept (view only)** on acceptance. Either user can toggle **`Can see my food log`** ON/OFF anytime, immediately granting or revoking access without unfriending. `DELETE /api/auth/account` purges all friendships and pending invites referencing the deleted user, and local sign-out / account wipe clears cached friend state.
- **R3 (Read-only friend food log viewer & privacy boundary):** When at least one active friend shares their food log with the current user, the **Food Log** tab displays a log switcher (`My log` | `<Friend>'s log` pills for 2 logs, compact dropdown for 3+). Viewing a friend's log shows a clear read-only banner, day navigation (`<` / `>` / `Today`), pull-to-refresh, consumed macro totals only (kcal, P, C, F, fiber), and the hourly food timeline of synced `food_entry` records. All mutating controls are hidden/disabled. Private data (weight, bowel entries, AI photos, calorie/macro targets, TDEE, goal plan, health profiles, settings) is never returned by the API or shown in the UI. Offline, empty-day, and revoked-access states are clearly surfaced.
- **R4 (Copy items, whole meals, and full days from a friend's log):** From a friend's food log, users can copy (1) a **single food item** (with editable target date, target hour, and gram/serving quantity), (2) a **whole meal (hour)** (target date + target hour, excluding planned items by default), or (3) a **whole day** (target date, preserving each entry's hour, excluding planned items by default). Copied entries are created as independent local `FoodEntry` records (`status: "planned"` for future dates, `"eaten"` for today/past, fresh IDs, updating recents and syncing normally) and show an inline toast with **`View`** (switches to `My log` on the target date) and **`Undo`** (deletes the newly created entries).

## Implementation plan

- [x] **Slice 1 — Contracts: Friends, invites, log-sharing permissions, and read-only friend food log schemas**
  - *Files:* `packages/contracts/src/friends.ts`, `packages/contracts/src/friends.test.ts`, `packages/contracts/src/index.ts`
  - *Interfaces:* `FriendshipStatusSchema`, `FriendMemberSchema`, `FriendInviteSchema`, `ListFriendsResponseSchema`, `InviteFriendRequestSchema`, `InviteFriendResponseSchema`, `RespondFriendInviteRequestSchema`, `RespondFriendInviteResponseSchema`, `UpdateFriendSharingRequestSchema`, `UpdateFriendSharingResponseSchema`, `FriendFoodLogEntrySchema`, `FriendFoodLogResponseSchema`, `sanitizeFoodEntryForFriendLog`, `buildCopiedEntriesFromFriendEntries`.
- [x] **Slice 2 — API: Friends DB table, authenticated REST routes, read-only friend food log endpoint, and account-deletion cleanup**
  - *Files:* `apps/api/src/lib/friendsDb.ts`, `apps/api/src/lib/friendsDb.test.ts`, `apps/api/src/lib/friendsRoute.ts`, `apps/api/src/lib/authDb.ts`, `apps/api/src/app/api/friends/route.ts`, `apps/api/src/app/api/friends/route.test.ts`, `apps/api/src/app/api/friends/invite/route.ts`, `apps/api/src/app/api/friends/[friendshipId]/route.ts`, `apps/api/src/app/api/friends/[friendshipId]/respond/route.ts`, `apps/api/src/app/api/friends/[friendshipId]/sharing/route.ts`, `apps/api/src/app/api/friends/[friendshipId]/food-log/route.ts`, `apps/api/src/app/api/friends/[friendshipId]/food-log/route.test.ts`
  - *Interfaces:* `ensureFriendsSchema`, `listFriendsForUser`, `inviteFriendByEmail`, `respondToFriendInvite`, `updateFriendLogSharing`, `removeFriendship`, `getFriendFoodLogForDate`, authenticated/rate-limited route handlers, and `deleteAccountByOwnerId` cleanup.
- [x] **Slice 3 — Mobile Client & Store: Friends API client, friends & friend-food-log store, and auth/account-wipe wiring**
  - *Files:* `apps/mobile/src/lib/friendsClient.ts`, `apps/mobile/src/lib/friendsClient.test.ts`, `apps/mobile/src/store/friendsStoreCore.ts`, `apps/mobile/src/store/friendsStoreCore.test.ts`, `apps/mobile/src/store/friendsStore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.ts`, `apps/mobile/src/lib/auth/deleteAccountCore.test.ts`, `apps/mobile/src/lib/auth/authStore.ts`
  - *Interfaces:* `friendsClient` (`listFriends`, `inviteFriend`, `respondToFriendInvite`, `updateFriendSharing`, `removeFriend`, `getFriendFoodLog`), `createFriendsStore` / `useFriendsStore` (session-generation guard, per-friend/date cache, offline/revoked error states), and `resetFriends` wipe integration.
- [x] **Slice 4 — Mobile Settings UI: Friends subscreen (`/settings/friends`), MoreHub entry + pending badge, and Settings search index**
  - *Files:* `apps/mobile/src/app/settings/friends.tsx`, `apps/mobile/src/features/settings/FriendsSettingsScreen.tsx`, `apps/mobile/src/features/settings/MoreHubScreen.tsx`, `apps/mobile/src/features/settings/settingsSearchIndex.ts`, `apps/mobile/src/features/settings/settingsSearchIndex.test.ts`
  - *Interfaces:* `FriendsSettingsRoute`, `FriendsSettingsScreen` (add friend by email + confirmation + unregistered OS-share fallback, pending incoming/outgoing invites, active friends list with `Can see my food log` toggle and confirmed Remove), `MoreHubScreen` Friends row + badge, and `/settings/friends` search entries.
- [x] **Slice 5 — Mobile Food Log UI: Log switcher, read-only friend timeline, and Copy-from-Friend sheet (item, meal, day)**
  - *Files:* `apps/mobile/src/features/timeline/FriendCopySheet.tsx`, `apps/mobile/src/features/timeline/FriendLogView.tsx`, `apps/mobile/src/features/timeline/friendCopyHelpers.ts`, `apps/mobile/src/features/timeline/friendCopyHelpers.test.ts`, `apps/mobile/src/features/timeline/TimelineScreen.tsx`
  - *Interfaces:* `FriendCopySheet` (single-item with portion scaling, whole-meal, and whole-day copy targets), `FriendLogView` (read-only banner, consumed-only macro summary, hourly timeline, `Copy` / `Copy meal` / `Copy day`, offline/empty/revoked states), `friendCopyHelpers`, and `TimelineScreen` log switcher + copy toast (`View` / `Undo`).

## Shipped

- Extended `@diana/contracts` (`packages/contracts/src/friends.ts`, `friends.test.ts`, `index.ts`) with Zod 4 schemas for friendships, pending invites, directional log-sharing permissions, strictly allowlisted read-only `FriendFoodLogEntry` sanitization (stripping photos, notes, and meal/plan links while truncating oversized display strings), `scaleFriendFoodLogEntry`, and `buildCopiedEntriesFromFriendEntries` (setting future target dates to `status: "planned"` and today/past to `status: "eaten"`).
- Implemented Friends management and read-only food log sharing in `@diana/api` (`apps/api/src/lib/friendsDb.ts`, `friendsRoute.ts`, shared `authedRoute.ts`, `rateLimit.ts`, `authDb.ts`, `/api/friends/*`, and unit/route tests) with unordered `pair_key` uniqueness, hidden pending recipient identity, directional 24-hour decline cooldown, concurrent `rowsAffected === 0` race handling, dedicated `friends` rate-limit bucket, privacy-sanitized reads from existing `sync_records`, and full account-deletion cleanup.
- Added `@diana/mobile` friends client, store, and auth-wipe integration (`friendsClient.ts`, shared `authedJsonClient.ts`, `friendsStoreCore.ts`, `friendsStore.ts`, `deleteAccountCore.ts`, `authStore.ts`, and unit tests) with 30-second per-date log caching, in-flight request deduplication, `mutationEpoch` and `sessionGeneration` guards, optimistic sharing toggle with rollback, and sign-out / account-deletion reset.
- Built **More & Settings → Friends** (`FriendsSettingsScreen.tsx`, `/settings/friends`, `MoreHubScreen.tsx` row + pending-invite badge, `settingsSearchIndex.ts`, `_layout.tsx`) with registered-user email invites, confirmation step, unregistered OS-share fallback, incoming/outgoing invite actions, per-friend `Can see my food log` switches, and confirmed removal.
- Built the read-only **Food Log** friend viewer and copy workflows (`TimelineScreen.tsx` log switcher, `FriendLogView.tsx`, `FriendCopySheet.tsx`, `friendCopyHelpers.ts`, `foodLogEngine.ts`, `foodLogStore.ts`, and unit tests) with consumed-only macro totals, planned-item badges, pull-to-refresh, offline/error/access-removed states, and single-item (with live gram scaling), whole-meal, and whole-day copy into `My log` with `View` and `Undo` toast.
