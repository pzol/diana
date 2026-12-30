import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiVersionUnsupportedError } from "./dianaApiFetch";
import { PushNotificationsClientError } from "./pushNotificationsClient";
import {
  PUSH_TOKEN_RESYNC_INTERVAL_MS,
  PUSH_UNSUPPORTED_BACKOFF_MS,
  extractRemotePushTap,
  isInUnsupportedBackoff,
  isPushApiUnsupportedError,
  shouldShowForegroundBannerForNotificationData,
  shouldSyncPushTokenRegistration,
  withTimeout,
} from "./remotePushCore";

describe("extractRemotePushTap", () => {
  it("extracts friend_invite payload", () => {
    assert.deepEqual(
      extractRemotePushTap({
        kind: "friend_invite",
        friendshipId: "fr-123",
      }),
      {
        kind: "friend_invite",
        route: "/settings/friends",
      },
    );
  });

  it("extracts shopping_list_invite payload", () => {
    assert.deepEqual(
      extractRemotePushTap({
        kind: "shopping_list_invite",
        shareId: "sh-456",
        ownerId: "owner-anna",
      }),
      {
        kind: "shopping_list_invite",
        route: "/(tabs)/plan",
        openShoppingTab: true,
      },
    );
  });

  it("extracts meal_share payload with and without notificationId and encodes shareId", () => {
    assert.deepEqual(
      extractRemotePushTap({
        kind: "meal_share",
        shareId: "meal/abc 123",
        notificationId: "notif-789",
      }),
      {
        kind: "meal_share",
        route: "/share/meal%2Fabc%20123",
        notificationId: "notif-789",
      },
    );

    assert.deepEqual(
      extractRemotePushTap({
        kind: "meal_share",
        shareId: "AbCdEfGh",
      }),
      {
        kind: "meal_share",
        route: "/share/AbCdEfGh",
      },
    );
  });

  it("ignores local reminders and invalid payloads", () => {
    assert.equal(
      extractRemotePushTap({
        dianaReminder: true,
        kind: "meal_log",
        route: "/food-log",
      }),
      null,
    );
    assert.equal(extractRemotePushTap(null), null);
    assert.equal(extractRemotePushTap(undefined), null);
    assert.equal(extractRemotePushTap({ kind: "unknown_kind" }), null);
    assert.equal(extractRemotePushTap({ kind: "friend_invite", friendshipId: "   " }), null);
  });
});

describe("shouldShowForegroundBannerForNotificationData", () => {
  it("suppresses OS banner for remote social push payloads", () => {
    assert.equal(
      shouldShowForegroundBannerForNotificationData({
        kind: "friend_invite",
        friendshipId: "fr-123",
      }),
      false,
    );
    assert.equal(
      shouldShowForegroundBannerForNotificationData({
        kind: "shopping_list_invite",
        shareId: "sh-456",
        ownerId: "owner-anna",
      }),
      false,
    );
    assert.equal(
      shouldShowForegroundBannerForNotificationData({
        kind: "meal_share",
        shareId: "AbCdEfGh",
      }),
      false,
    );
  });

  it("shows OS banner for local reminders and non-social payloads", () => {
    assert.equal(
      shouldShowForegroundBannerForNotificationData({
        dianaReminder: true,
        kind: "meal_log",
        route: "/food-log",
      }),
      true,
    );
    assert.equal(shouldShowForegroundBannerForNotificationData(null), true);
    assert.equal(shouldShowForegroundBannerForNotificationData(undefined), true);
    assert.equal(shouldShowForegroundBannerForNotificationData({ kind: "unknown_kind" }), true);
  });
});

describe("shouldSyncPushTokenRegistration", () => {
  const nowMs = 1_700_000_000_000;

  it("returns false when ownerId or token is missing", () => {
    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "",
        token: "token-1",
        lastSyncedOwnerId: null,
        lastSyncedToken: null,
        lastSyncedAtMs: null,
        nowMs,
      }),
      false,
    );
    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "owner-1",
        token: "   ",
        lastSyncedOwnerId: null,
        lastSyncedToken: null,
        lastSyncedAtMs: null,
        nowMs,
      }),
      false,
    );
  });

  it("skips when same ownerId and token were synced within 6 hours", () => {
    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "owner-1",
        token: "token-1",
        lastSyncedOwnerId: "owner-1",
        lastSyncedToken: "token-1",
        lastSyncedAtMs: nowMs - (PUSH_TOKEN_RESYNC_INTERVAL_MS - 1_000),
        nowMs,
      }),
      false,
    );
  });

  it("syncs when 6 hours have elapsed, owner changed, or token rotated within 6 hours", () => {
    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "owner-1",
        token: "token-1",
        lastSyncedOwnerId: "owner-1",
        lastSyncedToken: "token-1",
        lastSyncedAtMs: nowMs - PUSH_TOKEN_RESYNC_INTERVAL_MS,
        nowMs,
      }),
      true,
    );

    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "owner-2",
        token: "token-1",
        lastSyncedOwnerId: "owner-1",
        lastSyncedToken: "token-1",
        lastSyncedAtMs: nowMs - 1_000,
        nowMs,
      }),
      true,
    );

    assert.equal(
      shouldSyncPushTokenRegistration({
        ownerId: "owner-1",
        token: "token-2",
        lastSyncedOwnerId: "owner-1",
        lastSyncedToken: "token-1",
        lastSyncedAtMs: nowMs - 1_000,
        nowMs,
      }),
      true,
    );
  });
});

describe("isInUnsupportedBackoff", () => {
  const nowMs = 1_700_000_000_000;

  it("returns false when backoff is unset or invalid", () => {
    assert.equal(isInUnsupportedBackoff(null, nowMs), false);
    assert.equal(isInUnsupportedBackoff(undefined, nowMs), false);
    assert.equal(isInUnsupportedBackoff(Number.NaN, nowMs), false);
  });

  it("returns true while nowMs is before backoffUntilMs and false at or after expiry", () => {
    const until = nowMs + PUSH_UNSUPPORTED_BACKOFF_MS;
    assert.equal(isInUnsupportedBackoff(until, nowMs), true);
    assert.equal(isInUnsupportedBackoff(until, until - 1), true);
    assert.equal(isInUnsupportedBackoff(until, until), false);
    assert.equal(isInUnsupportedBackoff(until, until + 1_000), false);
  });
});

describe("isPushApiUnsupportedError", () => {
  it("returns true for ApiVersionUnsupportedError and 426 PushNotificationsClientError", () => {
    assert.equal(
      isPushApiUnsupportedError(new ApiVersionUnsupportedError({ requiredApiVersion: 2, serverApiVersion: 1 })),
      true,
    );
    assert.equal(isPushApiUnsupportedError(new PushNotificationsClientError(426, "Upgrade required")), true);
  });

  it("returns false for other errors", () => {
    assert.equal(isPushApiUnsupportedError(new PushNotificationsClientError(401, "Unauthorized")), false);
    assert.equal(isPushApiUnsupportedError(new PushNotificationsClientError(500, "Server error")), false);
    assert.equal(isPushApiUnsupportedError(new Error("Network error")), false);
    assert.equal(isPushApiUnsupportedError(null), false);
  });
});

describe("withTimeout", () => {
  it("resolves to null when a push token fetch promise never settles", async () => {
    const neverResolves = new Promise<string>(() => {});
    const result = await withTimeout(neverResolves, 20);
    assert.equal(result, null);
  });

  it("returns the resolved value when the promise settles before the timeout", async () => {
    const result = await withTimeout(Promise.resolve("apns-token-123"), 500);
    assert.equal(result, "apns-token-123");
  });

  it("propagates rejection when the promise rejects before the timeout", async () => {
    await assert.rejects(() => withTimeout(Promise.reject(new Error("no entitlement")), 500), /no entitlement/);
  });
});
