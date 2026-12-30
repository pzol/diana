---
id: 0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend
title: In-app notifications for friend invites, shopping list shares, and direct in-app meal sharing to friends
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, notifications, friends, shopping-list, meal-share, sharing, ux, sqlite, turso]
---

# In-app notifications for friend invites, shopping list shares, and direct in-app meal sharing to friends

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0202-google-auth-and-owner-binding.md](./0202-google-auth-and-owner-binding.md), [0203-apple-auth-and-owner-binding.md](./0203-apple-auth-and-owner-binding.md), [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md), [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md), [0221-api-and-mobile-friend-invite-link.md](./0221-api-and-mobile-friend-invite-link.md), [0222-api-and-mobile-shopping-share-friend-suggestions.md](./0222-api-and-mobile-shopping-share-friend-suggestions.md)

## Brief

### Why

- **Recipients do not notice incoming friend invites or shared shopping lists unless they stumble onto the right subscreen.** Friend invites only appear after manually opening **More & Settings → Friends**, and shopping list invites only appear inside **Plan → Shopping** — leaving recipients on Dashboard or Food Log completely unaware that someone invited them.
- **Sharing a meal or menu item with a Diana friend still requires leaving the app to send a raw link.** Even after adding a partner or family member as a friend, tapping Share on a meal in Food Log or Plan → Library immediately opens the OS share sheet instead of letting the user send it directly to their friend inside Diana.
- **No shared in-app notification surface exists across Diana's tabs.** Each collaboration feature polls its own endpoint only while its own screen is mounted, so there is no unified banner or tab badge alerting signed-in users to pending social actions.

### What

Add a lightweight **in-app notification system** (global top banner + tab-bar badges backed by a single unified `GET /api/notifications` endpoint) so recipients are notified anywhere in Diana when someone adds them as a friend, shares a shopping list with them, or shares a meal/menu item with them directly in-app — and add **1-tap send-to-friend** to every meal share entry point so tapping a meal notification opens the existing shared-meal import/confirm screen (`/share/[shareId]`).

```text
  [ Global In-App Notification Banner — visible on any tab ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  👥 Anna K. wants to be friends                     1 of 2  [✕] │
  │  Shares their food log                               [ Review ]  │
  └──────────────────────────────────────────────────────────────────┘

  ┌──────────────────────────────────────────────────────────────────┐
  │  🛒 Anna K. shared their shopping list                      [✕] │
  │  a***@gmail.com                       [ Accept ]    [ Decline ]  │
  └──────────────────────────────────────────────────────────────────┘

  ┌──────────────────────────────────────────────────────────────────┐
  │  🍽 Anna K. shared a meal                                   [✕] │
  │  Owsianka z borówkami · 480 kcal                       [ Open ]  │
  └──────────────────────────────────────────────────────────────────┘
  (Tapping the meal banner or [ Open ] navigates to /share/[shareId]
   — the usual SharedMealImportScreen confirm/import dialog.)
```

```text
  [ Share meal sheet — from Food Log hour header or Plan → Library ]
  ┌──────────────────────────────────────────────────────────────────┐
  │  Share meal                                                 [✕] │
  │  Owsianka z borówkami · 2 items · 480 kcal                       │
  │                                                                  │
  │  SEND TO A FRIEND                                                │
  │  ┌────────────────────────────────────────────────────────────┐  │
  │  │  Anna K.                                         [ Send ]  │  │
  │  │  a***@gmail.com                                            │  │
  │  ├────────────────────────────────────────────────────────────┤  │
  │  │  Marek Z.                                        ✓ Sent    │  │
  │  │  m***@icloud.com                                           │  │
  │  └────────────────────────────────────────────────────────────┘  │
  │                                                                  │
  │  [ ↗ Share link via... ]                                         │
  └──────────────────────────────────────────────────────────────────┘
```

#### 1. Unified In-App Notifications Feed (`GET /api/notifications`)

- **Three notification kinds in one lightweight authenticated endpoint:**
  1. `friend_invite` — derived directly from pending incoming rows in `friendships`. Every friend invite sent via `POST /api/friends/invite` anywhere in the app automatically appears here and disappears automatically once accepted, declined, or revoked.
  2. `shopping_list_invite` — derived directly from pending incoming rows in `shopping_list_shares`. Every shopping list share sent via `POST /api/shopping-lists/shared/members` (by email or `friendOwnerId` from `0222`) automatically appears here and disappears automatically once accepted, declined, or revoked.
  3. `meal_share` — stored in a new idempotent `in_app_notifications` table (`id`, `recipient_owner_id`, `sender_owner_id`, `sender_name`, `sender_email_masked`, `kind`, `ref_id` = `shareId`, `title`, `subtitle`, `created_at`, `dismissed_at`), returning undismissed items from the last 30 days.
- **Dismiss endpoint (`POST /api/notifications/[notificationId]/dismiss`):** Owner-scoped authenticated endpoint that marks a `meal_share` notification as dismissed (`dismissed_at`) so it does not reappear across restarts or devices once opened or dismissed.
- **Account deletion cleanup:** `DELETE /api/auth/account` purges all `in_app_notifications` rows where the deleted user is the recipient or sender.

#### 2. Global In-App Notification Banner, Foreground Polling & Tab Badges

- **Root foreground polling (`apps/mobile`):** While signed in, online, and `AppState === "active"`, poll `GET /api/notifications` on startup (after auth hydration), on foreground resume, on network reconnect, and on a lightweight 30-second foreground interval — pausing immediately in background or offline. Also refresh immediately after any invite accept/decline/dismiss action.
- **Global banner (`AppStack` in `_layout.tsx`):** Mounted below `ConnectivityBanner` so it is visible across Dashboard, Food Log, Plan, More, and Settings:
  - **`friend_invite`:** Displays sender name/masked email and log-sharing note; tapping the banner or **`Review`** navigates to `/settings/friends` (where the recipient chooses *Accept & share my log*, *Accept view-only*, or *Decline*); **`✕`** dismisses the banner locally for that invite ID while keeping the invite pending. Suppressed while already viewing `/settings/friends`.
  - **`shopping_list_invite`:** Displays sender name/masked email with inline **`Accept`** and **`Decline`** buttons (refreshing `sharedShoppingStore` immediately on action); tapping the banner body navigates to `/plan`; **`✕`** dismisses the banner locally while keeping the invite pending. Suppressed while already viewing `/plan` (Shopping tab).
  - **`meal_share`:** Displays sender name, meal title, and kcal summary; tapping the banner or **`Open`** dismisses the notification on the server and navigates directly to `/share/[shareId]` (`SharedMealImportScreen`, the existing confirm/import dialog where the user chooses Log vs Save to Library, date, and hour); **`✕`** dismisses on the server.
  - When multiple undismissed notifications exist, shows a compact `1 of N` indicator and advances to the next item as each is acted on or dismissed.
- **Tab-bar badges (`DianaTabBar`):**
  - Show a compact numeric badge on the **`More`** tab whenever there is at least one pending `friend_invite` (even if the top banner was dismissed).
  - Show a compact numeric badge on the **`Plan`** tab whenever there is at least one pending `shopping_list_invite` (even if the top banner was dismissed).

#### 3. Direct In-App Meal Share to a Friend

- **New authenticated endpoint (`POST /api/shares/send-to-friend`):**
  - Accepts `{ friendOwnerId, meal: SharedMealPayload }`.
  - Verifies an active mutual friendship in `friendships` and that the recipient is not in `deleted_owners` (`403` when not friends, `404` when deleted/unavailable, `400` on self-send), rate-limited under the existing `share` bucket.
  - Creates a standard `shared_meals` record (producing a `shareId`) and inserts a `meal_share` row in `in_app_notifications` referencing that `shareId` with meal title, item count, and total kcal.
- **Mobile entry points (`TimelineScreen` & `PlanScreen`):**
  - Every meal/menu-item Share button (Food Log hour header and Plan → Library meal card) opens a compact **`ShareMealSheet`** when the user is signed in and has at least one active Diana friend (refreshing `friendsStore` in the background).
  - Inside `ShareMealSheet`, active friends are listed under **SEND TO A FRIEND** with 1-tap **Send** (transitioning to **✓ Sent** per friend so one meal can be sent to multiple friends), with **`Share link via...`** right below to invoke the existing OS share sheet (`shareMealBundle`).
  - Signed-out users or users with zero active friends keep the existing 1-tap OS share sheet flow with no extra tap.

### What it costs

- **Backend schema & routes (`apps/api`):** Adds one idempotent Turso/SQLite table (`in_app_notifications`) and three additive authenticated endpoints (`GET /api/notifications`, `POST /api/notifications/[notificationId]/dismiss`, `POST /api/shares/send-to-friend`). Zero changes to sync push/pull, existing `/api/shares`, `/api/friends`, or `/api/shopping-lists/shared` contracts — 100% backwards-compatible with older mobile clients.
- **Lightweight foreground traffic:** One small authenticated `GET /api/notifications` request every ~30 seconds only while signed in, online, and foregrounded (returning an empty list when no notifications are pending). No push notification service (APNs/FCM) or WebSockets required.
- **Mobile footprint (`apps/mobile`):** Adds one notifications store, one global banner component, one `ShareMealSheet` component, and small tab-bar badge additions. No new native dependencies.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be filled in Stage 4 (`built`)._
