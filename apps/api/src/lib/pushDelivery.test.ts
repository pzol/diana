import crypto from "node:crypto";
import type { Client } from "@libsql/client";
import { SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFriendInvitePushMessage,
  buildMealSharePushMessage,
  buildShoppingListInvitePushMessage,
  dispatchPushNotificationBestEffort,
  getOrCreateApnsJwt,
  getOrCreateFcmAccessToken,
  loadApnsConfigFromEnv,
  loadFcmConfigFromEnv,
  normalizePemKey,
  resetPushDeliveryCachesForTests,
  sendApnsPushNotification,
  sendFcmPushNotification,
  sendPushNotificationToOwner,
  setPushDispatcherForTests,
  type ApnsConfig,
  type ApnsTransport,
  type ApnsTransportRequest,
  type FcmConfig,
} from "./pushDelivery";
import { listPushDeviceTokensForOwner, upsertPushDeviceToken } from "./pushTokensDb";
import { createSyncDbClient } from "./syncDb";

function generateTestEcKeyPair(): { privateKeyPem: string; publicKey: crypto.KeyObject } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey,
  };
}

function generateTestRsaKeyPair(): { privateKeyPem: string; publicKey: crypto.KeyObject } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey,
  };
}

describe("pushDelivery", () => {
  const ecKeys = generateTestEcKeyPair();
  const rsaKeys = generateTestRsaKeyPair();
  const apnsConfig: ApnsConfig = {
    keyId: "KEY1234567",
    teamId: "TEAM123456",
    privateKeyPem: ecKeys.privateKeyPem,
    bundleId: "app.diana.calories",
    useSandbox: false,
  };
  const fcmConfig: FcmConfig = {
    projectId: "diana-test-project",
    clientEmail: "firebase-adminsdk@diana-test-project.iam.gserviceaccount.com",
    privateKeyPem: rsaKeys.privateKeyPem,
  };

  let client: Client;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
    resetPushDeliveryCachesForTests();
    setPushDispatcherForTests(null);
  });

  afterEach(() => {
    client.close();
    resetPushDeliveryCachesForTests();
    setPushDispatcherForTests(null);
  });

  describe("message builders", () => {
    it("prefers senderName over senderEmailMasked and falls back to senderEmailMasked", () => {
      const friendWithName = buildFriendInvitePushMessage({
        senderName: "Anna K.",
        senderEmailMasked: "a***@example.com",
        friendshipId: "fr-1",
      });
      expect(friendWithName).toEqual({
        title: "Friend invite",
        body: "Anna K. wants to be friends on Diana",
        data: { kind: "friend_invite", friendshipId: "fr-1" },
      });

      const friendWithoutName = buildFriendInvitePushMessage({
        senderName: "   ",
        senderEmailMasked: "a***@example.com",
        friendshipId: "fr-2",
      });
      expect(friendWithoutName.body).toBe("a***@example.com wants to be friends on Diana");

      const shoppingMsg = buildShoppingListInvitePushMessage({
        senderName: "Piotr",
        senderEmailMasked: "p***@example.com",
        shareId: "sh-1",
        ownerId: "owner-piotr",
      });
      expect(shoppingMsg).toEqual({
        title: "Shared shopping list",
        body: "Piotr shared their shopping list with you",
        data: { kind: "shopping_list_invite", shareId: "sh-1", ownerId: "owner-piotr" },
      });

      const mealMsg = buildMealSharePushMessage({
        senderEmailMasked: "p***@example.com",
        shareId: "meal-sh-1",
        notificationId: "notif-1",
        mealTitle: "Kurczak z ryżem",
        mealKcal: 542.6,
      });
      expect(mealMsg).toEqual({
        title: "Shared meal",
        body: "p***@example.com shared Kurczak z ryżem (543 kcal)",
        data: { kind: "meal_share", shareId: "meal-sh-1", notificationId: "notif-1" },
      });
    });

    it("masks email-shaped senderName so raw email addresses never appear in push bodies", () => {
      const msg = buildFriendInvitePushMessage({
        senderName: "anna.secret@example.com",
        senderEmailMasked: "a***@example.com",
        friendshipId: "fr-email-name",
      });
      expect(msg.body).not.toContain("anna.secret@example.com");
      expect(msg.body).toBe("a•••@example.com wants to be friends on Diana");
    });
  });

  describe("config loading & key normalization", () => {
    it("parses PEM and escaped-newline PEM for APNs and raw JSON for FCM", () => {
      const escapedPem = ecKeys.privateKeyPem.replace(/\n/g, "\\n");

      expect(normalizePemKey(ecKeys.privateKeyPem)).toBe(ecKeys.privateKeyPem.trim());
      expect(normalizePemKey(escapedPem)).toBe(ecKeys.privateKeyPem.trim());

      const loadedApns = loadApnsConfigFromEnv({
        APNS_KEY_ID: "K1",
        APNS_TEAM_ID: "T1",
        APNS_PRIVATE_KEY: escapedPem,
        APNS_USE_SANDBOX: "1",
      });
      expect(loadedApns).toEqual({
        keyId: "K1",
        teamId: "T1",
        privateKeyPem: ecKeys.privateKeyPem.trim(),
        bundleId: "app.diana.calories",
        useSandbox: true,
      });

      expect(loadApnsConfigFromEnv({})).toBeNull();

      const saJson = JSON.stringify({
        project_id: "proj-1",
        client_email: "sa@proj-1.iam.gserviceaccount.com",
        private_key: rsaKeys.privateKeyPem,
      });
      const loadedFcm = loadFcmConfigFromEnv({
        FCM_SERVICE_ACCOUNT_JSON: saJson,
      });
      expect(loadedFcm?.projectId).toBe("proj-1");
      expect(loadedFcm?.clientEmail).toBe("sa@proj-1.iam.gserviceaccount.com");
      expect(loadedFcm?.privateKeyPem).toBe(rsaKeys.privateKeyPem.trim());
      expect(loadFcmConfigFromEnv({ FCM_SERVICE_ACCOUNT_JSON: "not-json" })).toBeNull();
      expect(loadFcmConfigFromEnv({})).toBeNull();
    });
  });

  describe("APNs sender", () => {
    it("signs verifiable ES256 JWTs, caches them for 50 minutes, and selects sandbox vs production host", async () => {
      const t0 = Date.parse("2026-12-30T12:00:00.000Z");
      const jwt1 = getOrCreateApnsJwt(apnsConfig, t0);
      const jwt2 = getOrCreateApnsJwt(apnsConfig, t0 + 49 * 60 * 1000);
      const jwt3 = getOrCreateApnsJwt(apnsConfig, t0 + 51 * 60 * 1000);

      expect(jwt1).toBe(jwt2);
      expect(jwt3).not.toBe(jwt1);

      const parts = jwt1.split(".");
      expect(parts).toHaveLength(3);
      const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
      const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as Record<string, unknown>;
      const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as Record<string, unknown>;
      expect(header).toEqual({ alg: "ES256", kid: "KEY1234567" });
      expect(payload).toEqual({ iss: "TEAM123456", iat: Math.floor(t0 / 1000) });

      const verified = crypto.verify(
        "sha256",
        Buffer.from(`${headerB64}.${payloadB64}`, "utf8"),
        { key: ecKeys.publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(sigB64, "base64url"),
      );
      expect(verified).toBe(true);

      const captured: ApnsTransportRequest[] = [];
      const transport: ApnsTransport = vi.fn(async (req) => {
        captured.push(req);
        return { status: 200, body: "" };
      });

      const msg = buildFriendInvitePushMessage({
        senderName: "Piotr",
        senderEmailMasked: "p***@example.com",
        friendshipId: "f-123",
      });

      const prodRes = await sendApnsPushNotification(
        {
          token: "apns-prod-token-0001",
          ownerId: "owner-anna",
          platform: "ios",
          apnsEnvironment: "production",
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
        msg,
        apnsConfig,
        { apnsTransport: transport, nowMs: t0 },
      );
      expect(prodRes).toEqual({ ok: true, invalidToken: false, status: 200 });
      expect(captured[0]?.host).toBe("api.push.apple.com");
      expect(captured[0]?.path).toBe("/3/device/apns-prod-token-0001");
      expect(captured[0]?.headers["apns-topic"]).toBe("app.diana.calories");
      expect(captured[0]?.headers["apns-push-type"]).toBe("alert");
      const parsedApnsPayload = JSON.parse(captured[0]?.body ?? "{}") as Record<string, unknown>;
      expect(Object.keys(parsedApnsPayload).sort()).toEqual(["aps", "body"]);
      expect(parsedApnsPayload).toEqual({
        aps: {
          alert: { title: "Friend invite", body: "Piotr wants to be friends on Diana" },
          sound: "default",
        },
        body: {
          kind: "friend_invite",
          friendshipId: "f-123",
        },
      });

      const sandboxRes = await sendApnsPushNotification(
        {
          token: "apns-sandbox-token-0002",
          ownerId: "owner-anna",
          platform: "ios",
          apnsEnvironment: "sandbox",
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
        msg,
        apnsConfig,
        { apnsTransport: transport, nowMs: t0 },
      );
      expect(sandboxRes.ok).toBe(true);
      expect(captured[1]?.host).toBe("api.sandbox.push.apple.com");
    });

    it("marks 410 and BadDeviceToken/Unregistered as invalidToken, but does NOT prune DeviceTokenNotForTopic", async () => {
      const msg = buildFriendInvitePushMessage({
        senderName: "Piotr",
        senderEmailMasked: "p***@example.com",
        friendshipId: "f-1",
      });
      const token = {
        token: "apns-token-00000001",
        ownerId: "owner-anna",
        platform: "ios" as const,
        createdAt: "2026-12-30T10:00:00.000Z",
        updatedAt: "2026-12-30T10:00:00.000Z",
      };

      const res410 = await sendApnsPushNotification(token, msg, apnsConfig, {
        apnsTransport: async () => ({ status: 410, body: JSON.stringify({ reason: "Unregistered" }) }),
      });
      expect(res410).toEqual({ ok: false, invalidToken: true, status: 410, reason: "Unregistered" });

      const res400Bad = await sendApnsPushNotification(token, msg, apnsConfig, {
        apnsTransport: async () => ({ status: 400, body: JSON.stringify({ reason: "BadDeviceToken" }) }),
      });
      expect(res400Bad).toEqual({ ok: false, invalidToken: true, status: 400, reason: "BadDeviceToken" });

      const resWrongTopic = await sendApnsPushNotification(token, msg, apnsConfig, {
        apnsTransport: async () => ({ status: 400, body: JSON.stringify({ reason: "DeviceTokenNotForTopic" }) }),
      });
      expect(resWrongTopic).toEqual({ ok: false, invalidToken: false, status: 400, reason: "DeviceTokenNotForTopic" });

      const res500 = await sendApnsPushNotification(token, msg, apnsConfig, {
        apnsTransport: async () => ({ status: 500, body: JSON.stringify({ reason: "InternalServerError" }) }),
      });
      expect(res500).toEqual({ ok: false, invalidToken: false, status: 500, reason: "InternalServerError" });
    });
  });

  describe("FCM HTTP v1 sender", () => {
    it("caches OAuth2 access token and sends notification with Android channel_id and stringified data", async () => {
      const t0 = Date.parse("2026-12-30T12:00:00.000Z");
      const calls: Array<{ url: string; body: string }> = [];
      let oauthCalls = 0;

      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = typeof init?.body === "string" ? init.body : "";
        calls.push({ url, body });

        if (url === "https://oauth2.googleapis.com/token") {
          oauthCalls += 1;
          return new Response(JSON.stringify({ access_token: `oauth-token-${oauthCalls}`, expires_in: 3600 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(JSON.stringify({ name: "projects/diana-test-project/messages/1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as unknown as typeof fetch;

      const token1 = await getOrCreateFcmAccessToken(fcmConfig, { fetchImpl, nowMs: t0 });
      const token2 = await getOrCreateFcmAccessToken(fcmConfig, { fetchImpl, nowMs: t0 + 50 * 60 * 1000 });
      expect(token1).toBe("oauth-token-1");
      expect(token2).toBe("oauth-token-1");
      expect(oauthCalls).toBe(1);

      const msg = buildMealSharePushMessage({
        senderName: "Anna",
        senderEmailMasked: "a***@example.com",
        shareId: "share-42",
        notificationId: "notif-42",
        mealTitle: "Owsianka",
        mealKcal: 420,
      });

      const sendRes = await sendFcmPushNotification(
        {
          token: "fcm-device-token-0001",
          ownerId: "owner-piotr",
          platform: "android",
          createdAt: "2026-12-30T10:00:00.000Z",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
        msg,
        fcmConfig,
        { fetchImpl, nowMs: t0 + 50 * 60 * 1000 },
      );

      expect(sendRes).toEqual({ ok: true, invalidToken: false, status: 200 });
      expect(oauthCalls).toBe(1);

      const fcmCall = calls.find((c) => c.url.includes("fcm.googleapis.com"));
      expect(fcmCall?.url).toBe("https://fcm.googleapis.com/v1/projects/diana-test-project/messages:send");
      expect(JSON.parse(fcmCall?.body ?? "{}")).toEqual({
        message: {
          token: "fcm-device-token-0001",
          notification: {
            title: "Shared meal",
            body: "Anna shared Owsianka (420 kcal)",
          },
          data: {
            kind: "meal_share",
            shareId: "share-42",
            notificationId: "notif-42",
          },
          android: {
            priority: "HIGH",
            notification: {
              channel_id: SOCIAL_NOTIFICATIONS_ANDROID_CHANNEL_ID,
              sound: "default",
            },
          },
        },
      });

      // After 56 min (within 5 min refresh buffer), OAuth2 token refreshes
      const token3 = await getOrCreateFcmAccessToken(fcmConfig, { fetchImpl, nowMs: t0 + 56 * 60 * 1000 });
      expect(token3).toBe("oauth-token-2");
      expect(oauthCalls).toBe(2);
    });

    it("marks UNREGISTERED and token-specific INVALID_ARGUMENT as invalidToken, but NOT bare 404 or payload INVALID_ARGUMENT", async () => {
      const makeFetch = (status: number, body: unknown): typeof fetch =>
        vi.fn(async (input: RequestInfo | URL) => {
          if (String(input).includes("oauth2.googleapis.com")) {
            return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
          }
          return new Response(JSON.stringify(body), { status });
        }) as unknown as typeof fetch;

      const token = {
        token: "fcm-device-token-0009",
        ownerId: "owner-piotr",
        platform: "android" as const,
        createdAt: "2026-12-30T10:00:00.000Z",
        updatedAt: "2026-12-30T10:00:00.000Z",
      };
      const msg = buildShoppingListInvitePushMessage({
        senderName: "Anna",
        senderEmailMasked: "a***@example.com",
        shareId: "sh-1",
        ownerId: "owner-anna",
      });

      const unreg = await sendFcmPushNotification(token, msg, fcmConfig, {
        fetchImpl: makeFetch(404, {
          error: {
            code: 404,
            status: "NOT_FOUND",
            details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }],
          },
        }),
      });
      expect(unreg).toEqual({ ok: false, invalidToken: true, status: 404, reason: "UNREGISTERED" });

      const bare404 = await sendFcmPushNotification(token, msg, fcmConfig, {
        fetchImpl: makeFetch(404, {
          error: {
            code: 404,
            status: "NOT_FOUND",
            message: "Requested entity was not found.",
          },
        }),
      });
      expect(bare404).toEqual({ ok: false, invalidToken: false, status: 404, reason: "NOT_FOUND" });

      const invalidArg = await sendFcmPushNotification(token, msg, fcmConfig, {
        fetchImpl: makeFetch(400, {
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "The registration token is not a valid FCM registration token",
          },
        }),
      });
      expect(invalidArg.invalidToken).toBe(true);

      const payloadInvalidArg = await sendFcmPushNotification(token, msg, fcmConfig, {
        fetchImpl: makeFetch(400, {
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            details: [
              { "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "INVALID_ARGUMENT" },
            ],
            message: "Invalid value at 'message.android.notification.channel_id'",
          },
        }),
      });
      expect(payloadInvalidArg).toEqual({ ok: false, invalidToken: false, status: 400, reason: "INVALID_ARGUMENT" });

      const serverErr = await sendFcmPushNotification(token, msg, fcmConfig, {
        fetchImpl: makeFetch(503, { error: { code: 503, status: "UNAVAILABLE" } }),
      });
      expect(serverErr).toEqual({ ok: false, invalidToken: false, status: 503, reason: "UNAVAILABLE" });
    });
  });

  describe("sendPushNotificationToOwner & dispatchPushNotificationBestEffort", () => {
    it("is a clean no-op when recipient has no tokens or credentials are unset", async () => {
      const msg = buildFriendInvitePushMessage({
        senderName: "Piotr",
        senderEmailMasked: "p***@example.com",
        friendshipId: "f-1",
      });

      expect(await sendPushNotificationToOwner(client, "owner-nobody", msg, { env: {} })).toEqual({
        attempted: 0,
        delivered: 0,
        failed: 0,
        pruned: 0,
        skippedUnconfigured: 0,
      });

      await upsertPushDeviceToken(client, "owner-anna", {
        platform: "ios",
        token: "ios-token-unconfigured-1",
      });
      await upsertPushDeviceToken(client, "owner-anna", {
        platform: "android",
        token: "fcm-token-unconfigured-2",
      });

      expect(await sendPushNotificationToOwner(client, "owner-anna", msg, { env: {} })).toEqual({
        attempted: 0,
        delivered: 0,
        failed: 0,
        pruned: 0,
        skippedUnconfigured: 2,
      });
    });

    it("delivers in parallel across iOS + Android and prunes invalid tokens from DB", async () => {
      await upsertPushDeviceToken(client, "owner-anna", {
        platform: "ios",
        token: "ios-token-valid-00001",
        apnsEnvironment: "production",
      });
      await upsertPushDeviceToken(client, "owner-anna", {
        platform: "ios",
        token: "ios-token-stale-00002",
        apnsEnvironment: "production",
      });
      await upsertPushDeviceToken(client, "owner-anna", {
        platform: "android",
        token: "fcm-token-stale-00003",
      });

      const apnsTransport: ApnsTransport = vi.fn(async (req) => {
        if (req.path.includes("ios-token-stale-00002")) {
          return { status: 410, body: JSON.stringify({ reason: "Unregistered" }) };
        }
        return { status: 200, body: "" };
      });

      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("oauth2.googleapis.com")) {
          return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: "NOT_FOUND",
              details: [{ errorCode: "UNREGISTERED" }],
            },
          }),
          { status: 404 },
        );
      }) as unknown as typeof fetch;

      const msg = buildFriendInvitePushMessage({
        senderName: "Piotr",
        senderEmailMasked: "p***@example.com",
        friendshipId: "f-99",
      });

      const summary = await sendPushNotificationToOwner(client, "owner-anna", msg, {
        apnsConfig,
        fcmConfig,
        apnsTransport,
        fetchImpl,
      });

      expect(summary).toEqual({
        attempted: 3,
        delivered: 1,
        failed: 2,
        pruned: 2,
        skippedUnconfigured: 0,
      });

      const remaining = await listPushDeviceTokensForOwner(client, "owner-anna");
      expect(remaining.map((t) => t.token)).toEqual(["ios-token-valid-00001"]);
    });

    it("does not prune tokens on DeviceTokenNotForTopic, bare FCM 404, or payload INVALID_ARGUMENT and logs sanitized warning", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await upsertPushDeviceToken(client, "owner-anna", {
          platform: "ios",
          token: "ios-token-topic-mismatch-0001",
          apnsEnvironment: "production",
        });
        await upsertPushDeviceToken(client, "owner-anna", {
          platform: "android",
          token: "fcm-token-bare-404-0002",
        });
        await upsertPushDeviceToken(client, "owner-anna", {
          platform: "android",
          token: "fcm-token-payload-invalid-0003",
        });

        const apnsTransport: ApnsTransport = vi.fn(async () => ({
          status: 400,
          body: JSON.stringify({ reason: "DeviceTokenNotForTopic" }),
        }));

        const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).includes("oauth2.googleapis.com")) {
            return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
          }
          const bodyStr = typeof init?.body === "string" ? init.body : "";
          if (bodyStr.includes("fcm-token-bare-404-0002")) {
            return new Response(JSON.stringify({ error: { code: 404, status: "NOT_FOUND" } }), { status: 404 });
          }
          return new Response(
            JSON.stringify({
              error: {
                code: 400,
                status: "INVALID_ARGUMENT",
                details: [{ errorCode: "INVALID_ARGUMENT" }],
                message: "Invalid field in payload",
              },
            }),
            { status: 400 },
          );
        }) as unknown as typeof fetch;

        const msg = buildFriendInvitePushMessage({
          senderName: "Piotr",
          senderEmailMasked: "p***@example.com",
          friendshipId: "f-misconfig",
        });

        const summary = await sendPushNotificationToOwner(client, "owner-anna", msg, {
          apnsConfig,
          fcmConfig,
          apnsTransport,
          fetchImpl,
        });

        expect(summary).toEqual({
          attempted: 3,
          delivered: 0,
          failed: 3,
          pruned: 0,
          skippedUnconfigured: 0,
        });

        const remaining = await listPushDeviceTokensForOwner(client, "owner-anna");
        expect(remaining).toHaveLength(3);

        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith("[push] delivery partial failure", {
          attempted: 3,
          sent: 0,
          failed: 3,
          pruned: 0,
          reasons: expect.arrayContaining(["400:DeviceTokenNotForTopic", "404:NOT_FOUND", "400:INVALID_ARGUMENT"]),
        });
        const loggedText = JSON.stringify(warnSpy.mock.calls);
        expect(loggedText).not.toContain("ios-token-topic-mismatch-0001");
        expect(loggedText).not.toContain("fcm-token-bare-404-0002");
        expect(loggedText).not.toContain("Piotr");
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("dispatchPushNotificationBestEffort swallows synchronous and asynchronous errors", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const msg = buildFriendInvitePushMessage({
          senderName: "Piotr",
          senderEmailMasked: "p***@example.com",
          friendshipId: "f-1",
        });

        setPushDispatcherForTests(() => {
          throw new Error("sync boom secret-token");
        });
        expect(() => dispatchPushNotificationBestEffort(client, "owner-anna", msg)).not.toThrow();

        setPushDispatcherForTests(async () => {
          throw new Error("async boom secret-token");
        });
        expect(() => dispatchPushNotificationBestEffort(client, "owner-anna", msg)).not.toThrow();
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(warnSpy).toHaveBeenCalledWith("[push] dispatch unexpected error", { kind: "friend_invite" });
        expect(JSON.stringify(warnSpy.mock.calls)).not.toContain("secret-token");
      } finally {
        warnSpy.mockRestore();
      }
    });
  });
});
