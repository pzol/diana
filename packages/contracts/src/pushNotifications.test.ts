import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ApnsEnvironmentSchema,
  PushPlatformSchema,
  PushTokenStringSchema,
  RegisterPushTokenRequestSchema,
  RegisterPushTokenResponseSchema,
  RemotePushPayloadDataSchema,
  SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID,
  UnregisterPushTokenRequestSchema,
  UnregisterPushTokenResponseSchema,
  parseRemotePushPayloadData,
} from "./pushNotifications";

const VALID_APNS_TOKEN = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2";
const VALID_FCM_TOKEN = "fcm_token_example:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx";

describe("pushNotifications contracts", () => {
  test("exports expected Android channel id and enum schemas", () => {
    assert.equal(SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID, "diana-social-notifications");
    assert.equal(PushPlatformSchema.parse("ios"), "ios");
    assert.equal(PushPlatformSchema.parse("android"), "android");
    assert.equal(PushPlatformSchema.safeParse("web").success, false);

    assert.equal(ApnsEnvironmentSchema.parse("production"), "production");
    assert.equal(ApnsEnvironmentSchema.parse("sandbox"), "sandbox");
    assert.equal(ApnsEnvironmentSchema.safeParse("dev").success, false);
  });

  test("PushTokenStringSchema accepts trimmed valid tokens and rejects short, long, whitespace, or control chars", () => {
    assert.equal(PushTokenStringSchema.parse(`  ${VALID_APNS_TOKEN}  `), VALID_APNS_TOKEN);
    assert.equal(PushTokenStringSchema.parse(VALID_FCM_TOKEN), VALID_FCM_TOKEN);
    assert.equal(PushTokenStringSchema.parse("a".repeat(16)), "a".repeat(16));
    assert.equal(PushTokenStringSchema.parse("b".repeat(512)), "b".repeat(512));

    assert.equal(PushTokenStringSchema.safeParse("").success, false);
    assert.equal(PushTokenStringSchema.safeParse("   ").success, false);
    assert.equal(PushTokenStringSchema.safeParse("a".repeat(15)).success, false);
    assert.equal(PushTokenStringSchema.safeParse("b".repeat(513)).success, false);
    assert.equal(PushTokenStringSchema.safeParse("valid_prefix with_space_12345").success, false);
    assert.equal(PushTokenStringSchema.safeParse("valid_prefix\twith_tab_12345").success, false);
    assert.equal(PushTokenStringSchema.safeParse("valid_prefix\nwith_newline_123").success, false);
    assert.equal(PushTokenStringSchema.safeParse("valid_prefix\u0000null_12345").success, false);
    assert.equal(PushTokenStringSchema.safeParse("valid_prefix\u001fctrl_12345").success, false);
  });

  test("RegisterPushTokenRequestSchema and RegisterPushTokenResponseSchema", () => {
    const parsed = RegisterPushTokenRequestSchema.parse({
      platform: "ios",
      token: `  ${VALID_APNS_TOKEN} `,
      apnsEnvironment: "sandbox",
      deviceId: "  device-123  ",
      appVersion: "  1.2.3  ",
    });
    assert.deepEqual(parsed, {
      platform: "ios",
      token: VALID_APNS_TOKEN,
      apnsEnvironment: "sandbox",
      deviceId: "device-123",
      appVersion: "1.2.3",
    });

    const minimal = RegisterPushTokenRequestSchema.parse({
      platform: "android",
      token: VALID_FCM_TOKEN,
    });
    assert.deepEqual(minimal, {
      platform: "android",
      token: VALID_FCM_TOKEN,
    });

    assert.equal(
      RegisterPushTokenRequestSchema.safeParse({
        platform: "android",
        token: "too-short",
      }).success,
      false,
    );
    assert.equal(
      RegisterPushTokenRequestSchema.safeParse({
        platform: "ios",
        token: VALID_APNS_TOKEN,
        deviceId: "   ",
      }).success,
      false,
    );
    assert.equal(
      RegisterPushTokenRequestSchema.safeParse({
        platform: "ios",
        token: VALID_APNS_TOKEN,
        appVersion: "x".repeat(65),
      }).success,
      false,
    );

    assert.deepEqual(RegisterPushTokenResponseSchema.parse({ ok: true }), { ok: true });
    assert.equal(RegisterPushTokenResponseSchema.safeParse({ ok: false }).success, false);
  });

  test("UnregisterPushTokenRequestSchema and UnregisterPushTokenResponseSchema", () => {
    assert.deepEqual(UnregisterPushTokenRequestSchema.parse({ token: ` ${VALID_FCM_TOKEN} ` }), {
      token: VALID_FCM_TOKEN,
    });
    assert.equal(UnregisterPushTokenRequestSchema.safeParse({ token: "short" }).success, false);

    assert.deepEqual(UnregisterPushTokenResponseSchema.parse({ ok: true }), { ok: true });
    assert.equal(UnregisterPushTokenResponseSchema.safeParse({}).success, false);
  });

  test("RemotePushPayloadDataSchema validates all 3 variants", () => {
    assert.deepEqual(
      RemotePushPayloadDataSchema.parse({
        kind: "friend_invite",
        friendshipId: "  fr_123  ",
      }),
      {
        kind: "friend_invite",
        friendshipId: "fr_123",
      },
    );

    assert.deepEqual(
      RemotePushPayloadDataSchema.parse({
        kind: "shopping_list_invite",
        shareId: "  sh_123  ",
        ownerId: "  owner_456  ",
      }),
      {
        kind: "shopping_list_invite",
        shareId: "sh_123",
        ownerId: "owner_456",
      },
    );

    assert.deepEqual(
      RemotePushPayloadDataSchema.parse({
        kind: "meal_share",
        shareId: "  meal_789  ",
      }),
      {
        kind: "meal_share",
        shareId: "meal_789",
      },
    );

    assert.deepEqual(
      RemotePushPayloadDataSchema.parse({
        kind: "meal_share",
        shareId: "meal_789",
        notificationId: "  notif_123  ",
      }),
      {
        kind: "meal_share",
        shareId: "meal_789",
        notificationId: "notif_123",
      },
    );
  });

  test("parseRemotePushPayloadData returns parsed data or null for malformed payloads", () => {
    assert.deepEqual(
      parseRemotePushPayloadData({
        kind: "friend_invite",
        friendshipId: "fr_1",
      }),
      {
        kind: "friend_invite",
        friendshipId: "fr_1",
      },
    );

    assert.deepEqual(
      parseRemotePushPayloadData({
        kind: "shopping_list_invite",
        shareId: "sh_1",
        ownerId: "ow_1",
      }),
      {
        kind: "shopping_list_invite",
        shareId: "sh_1",
        ownerId: "ow_1",
      },
    );

    assert.deepEqual(
      parseRemotePushPayloadData({
        kind: "meal_share",
        shareId: "ms_1",
        notificationId: "n_1",
      }),
      {
        kind: "meal_share",
        shareId: "ms_1",
        notificationId: "n_1",
      },
    );

    assert.equal(parseRemotePushPayloadData(null), null);
    assert.equal(parseRemotePushPayloadData(undefined), null);
    assert.equal(parseRemotePushPayloadData("friend_invite"), null);
    assert.equal(parseRemotePushPayloadData({}), null);
    assert.equal(parseRemotePushPayloadData({ kind: "unknown", id: "1" }), null);
    assert.equal(parseRemotePushPayloadData({ kind: "friend_invite", friendshipId: "   " }), null);
    assert.equal(parseRemotePushPayloadData({ kind: "shopping_list_invite", shareId: "sh_1" }), null);
    assert.equal(
      parseRemotePushPayloadData({
        kind: "meal_share",
        shareId: "ms_1",
        notificationId: "   ",
      }),
      null,
    );
  });
});
