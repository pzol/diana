import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { InAppNotification } from "@diana/contracts";
import { NotificationsApiError, dismissInAppNotification, fetchInAppNotifications } from "./notificationsClient";

const SAMPLE_NOTIFICATIONS: InAppNotification[] = [
  {
    id: "friend_invite:fr-1",
    kind: "friend_invite",
    friendshipId: "fr-1",
    senderName: "Anna K.",
    senderEmailMasked: "a•••@example.com",
    requesterSharesLog: true,
    createdAt: "2026-12-30T09:00:00.000Z",
  },
  {
    id: "shopping_list_invite:sh-1",
    kind: "shopping_list_invite",
    shareId: "sh-1",
    ownerId: "owner-anna",
    senderName: "Anna K.",
    senderEmailMasked: "a•••@example.com",
    createdAt: "2026-12-30T09:05:00.000Z",
  },
  {
    id: "notif-meal-1",
    kind: "meal_share",
    shareId: "AbCdEfGhIjKlMnOpQrStUv",
    senderName: "Marek Z.",
    senderEmailMasked: "m•••@example.com",
    mealTitle: "Owsianka z borówkami",
    mealKcal: 480,
    itemCount: 2,
    createdAt: "2026-12-30T09:10:00.000Z",
  },
];

describe("notificationsClient", () => {
  it("fetches in-app notifications via GET /api/notifications with bearer auth", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;

    const res = await fetchInAppNotifications({
      apiUrl: "https://sync.example.test///",
      bearerToken: "tok-notif-1",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedMethod = init?.method ?? "";
        capturedAuth = new Headers(init?.headers).get("authorization");
        return Response.json({
          ok: true,
          notifications: SAMPLE_NOTIFICATIONS,
        });
      },
    });

    assert.equal(capturedUrl, "https://sync.example.test/api/notifications");
    assert.equal(capturedMethod, "GET");
    assert.equal(capturedAuth, "Bearer tok-notif-1");
    assert.equal(res.notifications.length, 3);
    assert.equal(res.notifications[0]?.kind, "friend_invite");
    assert.equal(res.notifications[1]?.kind, "shopping_list_invite");
    assert.equal(res.notifications[2]?.kind, "meal_share");
  });

  it("dismisses an in-app notification via POST /api/notifications/:id/dismiss", async () => {
    let capturedUrl = "";
    let capturedMethod = "";
    let capturedAuth: string | null = null;

    const res = await dismissInAppNotification({
      apiUrl: "https://sync.example.test/",
      bearerToken: "tok-notif-2",
      notificationId: "notif:meal/1",
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedMethod = init?.method ?? "";
        capturedAuth = new Headers(init?.headers).get("authorization");
        return Response.json({ ok: true });
      },
    });

    assert.equal(capturedUrl, "https://sync.example.test/api/notifications/notif%3Ameal%2F1/dismiss");
    assert.equal(capturedMethod, "POST");
    assert.equal(capturedAuth, "Bearer tok-notif-2");
    assert.equal(res.ok, true);
  });

  it("throws 401 NotificationsApiError when bearerToken is blank", async () => {
    let called = false;
    await assert.rejects(
      () =>
        fetchInAppNotifications({
          apiUrl: "https://sync.example.test",
          bearerToken: "   ",
          fetchImpl: async () => {
            called = true;
            return Response.json({ ok: true, notifications: [] });
          },
        }),
      (err: unknown) => err instanceof NotificationsApiError && err.status === 401,
    );
    assert.equal(called, false);
  });

  it("surfaces HTTP error status and detail", async () => {
    await assert.rejects(
      () =>
        dismissInAppNotification({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-123",
          notificationId: "notif-missing",
          fetchImpl: async () =>
            new Response(JSON.stringify({ error: "Notification not found" }), {
              status: 404,
              headers: { "content-type": "application/json" },
            }),
        }),
      (err: unknown) =>
        err instanceof NotificationsApiError && err.status === 404 && err.detail === "Notification not found",
    );
  });

  it("skips unknown future notification kinds while preserving valid items", async () => {
    const res = await fetchInAppNotifications({
      apiUrl: "https://sync.example.test",
      bearerToken: "tok-123",
      fetchImpl: async () =>
        Response.json({
          ok: true,
          notifications: [
            SAMPLE_NOTIFICATIONS[0],
            {
              id: "future-notif-1",
              kind: "future_digest_alert",
              createdAt: "2026-12-30T09:15:00.000Z",
            },
            { id: "malformed-item" },
            SAMPLE_NOTIFICATIONS[2],
          ],
        }),
    });

    assert.equal(res.ok, true);
    assert.equal(res.notifications.length, 2);
    assert.equal(res.notifications[0]?.id, "friend_invite:fr-1");
    assert.equal(res.notifications[1]?.id, "notif-meal-1");
  });

  it("rejects invalid JSON and invalid response envelopes", async () => {
    await assert.rejects(
      () =>
        fetchInAppNotifications({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-123",
          fetchImpl: async () => new Response("not-json", { status: 200 }),
        }),
      (err: unknown) => err instanceof NotificationsApiError && err.status === 200,
    );

    await assert.rejects(
      () =>
        fetchInAppNotifications({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-123",
          fetchImpl: async () => Response.json({ ok: true, notifications: "not-an-array" }),
        }),
      (err: unknown) => err instanceof NotificationsApiError && err.status === 200,
    );

    await assert.rejects(
      () =>
        fetchInAppNotifications({
          apiUrl: "https://sync.example.test",
          bearerToken: "tok-123",
          fetchImpl: async () => Response.json({ ok: false, notifications: [] }),
        }),
      (err: unknown) => err instanceof NotificationsApiError && err.status === 200,
    );
  });
});
