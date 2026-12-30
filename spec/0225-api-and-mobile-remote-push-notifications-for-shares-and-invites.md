---
id: 0225-api-and-mobile-remote-push-notifications-for-shares-and-invites
title: Remote push notifications (APNs & FCM) for in-app notifications and shares
status: spec
created: 2026-12-30
updated: 2026-12-30
owner: pzol
tags: [api, mobile, contracts, notifications, push, apns, fcm, friends, shopping-list, meal-share, sharing, sqlite, turso]
---

# Remote push notifications (APNs & FCM) for in-app notifications and shares

ADRs: [ADR-0001](./ADR-0001-monorepo-and-local-first-data.md)
Related specs: [0204-api-and-mobile-account-deletion.md](./0204-api-and-mobile-account-deletion.md), [0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md](./0219-api-and-mobile-shopping-list-food-search-and-live-sharing.md), [0220-api-and-mobile-friends-and-shared-food-log.md](./0220-api-and-mobile-friends-and-shared-food-log.md), [0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md](./0223-api-and-mobile-in-app-notifications-and-meal-share-to-friend.md), [0224-api-and-mobile-required-api-version-check.md](./0224-api-and-mobile-required-api-version-check.md)

## Brief

### Why

- **Recipients miss friend invites, shopping list shares, and shared meals when Diana is closed or backgrounded.** Spec `0223` only polls `GET /api/notifications` while the app is open in the foreground, so a partner or friend who is not actively looking at Diana has no idea a meal or list was shared with them.
- **Sharing a meal or shopping list is time-sensitive.** When someone shares a meal at lunch or invites a partner to a live grocery list at the store, waiting until the recipient next opens the app defeats the point of direct in-app sharing.
- **Diana already uses `expo-notifications` for local reminders, but remote push delivery is disabled.** Enabling native APNs (iOS) and FCM HTTP v1 (Android) directly from `apps/api` delivers instant OS push notifications without adding an Expo/EAS cloud relay dependency.

### What

Add end-to-end **self-hosted remote push notifications** using direct **Apple APNs (HTTP/2)** for iOS and **Google FCM HTTP v1** for Android so that whenever an in-app notification or direct share is created on `apps/api`, every registered device of the recipient immediately receives a native push notification — and tapping it opens the exact target screen inside Diana.

```text
  Sender (Diana mobile)                         apps/api (self-hosted BFF)                 Recipient device (iOS / Android)
  ─────────────────────                         ──────────────────────────                 ────────────────────────────────
  POST /api/friends/invite                ──▶   1. Commit invite / share in SQLite/Turso
  POST /api/shopping-lists/shared/members       2. Lookup recipient push_device_tokens
  POST /api/shares/send-to-friend               3. Best-effort dispatch (non-blocking):
                                                   • ios     ──▶ APNs HTTP/2 (.p8 JWT) ──▶ Native OS push banner
                                                   • android ──▶ FCM HTTP v1 (OAuth2)  ──▶ Native OS push banner
                                                4. Prune stale/unregistered tokens           │
                                                                                             ▼ (User taps push)
                                                                                           Opens target screen in Diana:
                                                                                           • friend_invite        → /settings/friends
                                                                                           • shopping_list_invite → /plan (Shopping)
                                                                                           • meal_share           → /share/[shareId]
```

#### 1. Device Push Token Registration (`@diana/contracts`, `apps/api`, `apps/mobile`)

- **Database table (`push_device_tokens`):** Idempotent SQLite/Turso table storing `(token TEXT PRIMARY KEY, owner_id TEXT NOT NULL, platform TEXT NOT NULL, apns_environment TEXT, device_id TEXT, app_version TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)` with an index on `(owner_id, updated_at DESC)`. Upserting a token that previously belonged to another `owner_id` reassigns it to the current signed-in owner so shared devices never leak notifications to a prior user.
- **Additive authenticated endpoints (`apps/api`):**
  - `POST /api/push/tokens` — registers or refreshes the current device's native push token (`platform: "ios" | "android"`, `token`, optional `apnsEnvironment: "production" | "sandbox"`, optional `deviceId`, optional `appVersion`), rate-limited and owner-scoped.
  - `DELETE /api/push/tokens` — removes a specific `token` owned by the authenticated user (called on sign-out so the device stops receiving pushes immediately).
  - `DELETE /api/auth/account` — purges all `push_device_tokens` rows for the deleted owner alongside existing account cleanup.
- **Forward-safe API version check:** Mobile token registration/unregistration calls go through the standard `dianaApiFetch` / `requestAuthedJson` wrapper (`0224`) with a bumped `requiredApiVersion`. If the server has not been updated yet (`426` / missing version header / `404`), background registration fails silently without disturbing the user, and any user-initiated push status view shows a clean "requires a newer server version" note instead of a technical error.
- **Mobile lifecycle (`apps/mobile`):**
  - When signed in on a physical iOS or Android device with notification permission granted, fetch the native device token via `Notifications.getDevicePushTokenAsync()` and register it via `POST /api/push/tokens` on startup (after auth hydration), on foreground resume when the token changes, and via `addPushTokenListener` on OS token rotation.
  - Request OS notification permission cleanly (reusing existing `expo-notifications` permission flow without nagging signed-out users or users who declined; on Android 13+, create a dedicated `diana-social-notifications` channel titled **"Friends & Shares"** at high importance).
  - On sign-out or account deletion, unregister the current device token via `DELETE /api/push/tokens` before clearing the local auth session.

#### 2. Push Dispatch on Every In-App Notification & Share (`apps/api`)

Whenever one of the three recipient-targeted events succeeds on `apps/api`, dispatch a push notification to all registered tokens of the recipient:

| Trigger endpoint | Notification `kind` | Push title | Push body | Tap route |
|---|---|---|---|---|
| `POST /api/friends/invite` (new pending invite) | `friend_invite` | `Friend invite` | `<Sender> wants to be friends on Diana` | `/settings/friends` |
| `POST /api/shopping-lists/shared/members` (new pending invite, email or `friendOwnerId`) | `shopping_list_invite` | `Shared shopping list` | `<Sender> shared their shopping list with you` | `/plan` (Shopping tab) |
| `POST /api/shares/send-to-friend` | `meal_share` | `Shared meal` | `<Sender> shared <Meal title> (<kcal> kcal)` | `/share/[shareId]` |

- **Best-effort & non-blocking:** Push delivery runs with short timeouts and never fails or delays the primary HTTP response (`invite`, `members`, `send-to-friend`). If a recipient has no registered tokens, or if APNs/FCM credentials are not configured on the server, dispatch is a clean no-op.
- **Direct native providers (zero third-party relay):**
  - **iOS (APNs HTTP/2):** Signs short-lived ES256 JWTs in Node (`node:crypto`) using `APNS_KEY_ID`, `APNS_TEAM_ID`, and `APNS_PRIVATE_KEY` (`.p8`), sends to `api.push.apple.com` (production) or `api.sandbox.push.apple.com` (sandbox, matching the token's `apns_environment` or `APNS_USE_SANDBOX` default) with `apns-topic: app.diana.calories` and `apns-push-type: alert`.
  - **Android (FCM HTTP v1):** Exchanges the Firebase service account (`FCM_SERVICE_ACCOUNT_JSON`) for a cached short-lived Google OAuth2 access token (`https://oauth2.googleapis.com/token`) and POSTs to `https://fcm.googleapis.com/v1/projects/<project_id>/messages:send` targeting `channel_id: "diana-social-notifications"`.
- **Automatic stale-token cleanup:** When APNs responds `410` (`Unregistered`) or `400` (`BadDeviceToken`) or FCM responds `UNREGISTERED` / `INVALID_ARGUMENT`, `apps/api` automatically deletes that token from `push_device_tokens`.
- **Privacy & security:** Push bodies include only the sender's display name (or masked email fallback) and meal title/kcal — never raw email addresses, auth tokens, or private health details.

#### 3. Deep-Link Routing on Push Tap (`apps/mobile`)

- Extend the root notification response listener in `apps/mobile/src/app/_layout.tsx` (alongside local reminder taps) to handle remote push payloads (`data.kind`):
  - `friend_invite` → refresh `friendsStore` and `notificationsStore`, navigate to `/settings/friends`.
  - `shopping_list_invite` → refresh `sharedShoppingStore` and `notificationsStore`, switch Plan to the Shopping tab, and navigate to `/plan`.
  - `meal_share` → dismiss the matching `meal_share` in-app notification on the server (when `notificationId` is present), refresh `notificationsStore`, and navigate directly to `/share/[shareId]`.
- Handle cold-start taps via `getLastNotificationResponse()` as well as warm/background taps via `addNotificationResponseReceivedListener`, deduplicating handled notification IDs so a tap never navigates twice.
- When a push arrives while Diana is already in the foreground, refresh `notificationsStore` immediately so the existing `InAppNotificationBanner` and tab badges update without waiting for the 30-second poll.

#### 4. Native Build Configuration (`apps/mobile`)

- Update `expo-notifications` plugin in `apps/mobile/app.json` to `"enableRemoteNotifications": true` (adds iOS `aps-environment` entitlement on prebuild).
- Add Android `POST_NOTIFICATIONS` permission in `apps/mobile/app.json` and wire `android.googleServicesFile` when `google-services.json` is present so local Android builds succeed both with and without Firebase configured.

### What it costs

- **Credentials & native setup (one-time operator setup):**
  - **iOS:** Enable Push Notifications capability on App ID `app.diana.calories` in Apple Developer, create an APNs Auth Key (`.p8`), and set `APNS_KEY_ID`, `APNS_TEAM_ID`, and `APNS_PRIVATE_KEY` in `apps/api` env.
  - **Android:** Create a Firebase project for `app.diana.calories`, place `google-services.json` in `apps/mobile/` (gitignored), and set `FCM_SERVICE_ACCOUNT_JSON` in `apps/api` env.
  - Requires one `expo prebuild` pass for iOS/Android when building the native release so the `aps-environment` entitlement and Firebase Gradle plugin are picked up.
- **Backend footprint (`apps/api`):** Adds one idempotent table (`push_device_tokens`), two small authenticated endpoints (`POST`/`DELETE /api/push/tokens`), and lightweight Node `http2`/`crypto`/`fetch` APNs + FCM HTTP v1 senders with zero new npm dependencies. 100% backwards-compatible with all older mobile clients.
- **Mobile footprint (`apps/mobile`):** Reuses the already-installed `expo-notifications` package; adds a small push registration helper and remote-tap routing in `_layout.tsx`.

## Requirements

_To be written in Stage 2 (`build`)._

## Implementation plan

_To be written in Stage 2 (`build`)._

## Shipped

_To be written in Stage 4 (`built`)._
