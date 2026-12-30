import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DismissNotificationResponseSchema,
  GetShareResponseSchema,
  ListNotificationsResponseSchema,
  SendMealToFriendResponseSchema,
  SHARE_MAX_BODY_BYTES,
  type SharedMealPayload,
} from "@diana/contracts";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "@/lib/authDb";
import { inviteFriendByEmail, respondToFriendInvite } from "@/lib/friendsDb";
import { setPushDispatcherForTests, type PushNotificationMessage } from "@/lib/pushDelivery";
import { RATE_LIMIT_RULES, resetRateLimiterForTests } from "@/lib/rateLimit";
import { inviteShoppingListMember } from "@/lib/sharedShoppingDb";
import { closeSyncDbForTests, getDefaultSyncDb, hashOwnerId } from "@/lib/syncDb";
import { GET as shareGet } from "../shares/[shareId]/route";
import { OPTIONS as sendMealOptions, POST as sendMealPost } from "../shares/send-to-friend/route";
import { OPTIONS as dismissOptions, POST as dismissPost } from "./[notificationId]/dismiss/route";
import { GET as notificationsGet, OPTIONS as notificationsOptions } from "./route";

const SAMPLE_MEAL: SharedMealPayload = {
  title: "Kurczak z ryżem",
  typicalHour: 13,
  items: [
    {
      foodId: "chicken-1",
      name: "Pierś z kurczaka",
      source: "polish-staples",
      servingId: "100g",
      servingLabel: "100 g",
      servingGrams: 100,
      amount: 2,
      totalGrams: 200,
      kcal: 220,
      protein: 46,
      fat: 2.6,
      carbs: 0,
    },
  ],
};

describe("/api/notifications and /api/shares/send-to-friend routes", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    setPushDispatcherForTests(null);
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("handles OPTIONS CORS preflight on all notification and send-to-friend routes", () => {
    expect(
      notificationsOptions(new Request("http://localhost:8000/api/notifications", { method: "OPTIONS" })).status,
    ).toBe(204);
    expect(
      dismissOptions(new Request("http://localhost:8000/api/notifications/n1/dismiss", { method: "OPTIONS" })).status,
    ).toBe(204);
    expect(
      sendMealOptions(new Request("http://localhost:8000/api/shares/send-to-friend", { method: "OPTIONS" })).status,
    ).toBe(204);
  });

  it("returns 401 when unauthenticated", async () => {
    expect((await notificationsGet(new Request("http://localhost:8000/api/notifications"))).status).toBe(401);
    expect(
      (
        await dismissPost(new Request("http://localhost:8000/api/notifications/n1/dismiss", { method: "POST" }), {
          params: Promise.resolve({ notificationId: "n1" }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await sendMealPost(
          new Request("http://localhost:8000/api/shares/send-to-friend", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ friendOwnerId: "owner-anna", meal: SAMPLE_MEAL }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("validates notificationId, request payload, and body size limit", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );

    const badIdRes = await dismissPost(
      new Request("http://localhost:8000/api/notifications/bad$id/dismiss", {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ notificationId: "bad$id" }) },
    );
    expect(badIdRes.status).toBe(400);

    const badPayloadRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${piotr.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ friendOwnerId: "", meal: {} }),
      }),
    );
    expect(badPayloadRes.status).toBe(400);

    const oversizedBody = JSON.stringify({
      friendOwnerId: "owner-anna",
      meal: { ...SAMPLE_MEAL, title: "x".repeat(SHARE_MAX_BODY_BYTES + 5000) },
    });
    const tooLargeRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${piotr.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: oversizedBody,
      }),
    );
    expect(tooLargeRes.status).toBe(413);
  });

  it("supports end-to-end flow: invites, send meal to friend, fetch share, dismiss, and error mapping", async () => {
    const { client } = getDefaultSyncDb();
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna K." },
      { currentOwnerId: "owner-anna" },
    );
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const marek = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek Z." },
      { currentOwnerId: "owner-marek" },
    );

    // Self-send -> 400
    const selfRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: anna.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(selfRes.status).toBe(400);

    // Non-friend -> 403
    const nonFriendRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: piotr.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(nonFriendRes.status).toBe(403);

    // Anna invites Piotr -> appears in GET /api/notifications for Piotr.
    const friendInvite = await inviteFriendByEmail(client, anna.user, "piotr@example.com", true);
    if (friendInvite.status !== "invited" || !friendInvite.invite) throw new Error("Expected invited");

    const feed1Res = await notificationsGet(
      new Request("http://localhost:8000/api/notifications", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
    );
    expect(feed1Res.status).toBe(200);
    const feed1 = ListNotificationsResponseSchema.parse(await feed1Res.json());
    expect(feed1.notifications).toHaveLength(1);
    expect(feed1.notifications[0]?.kind).toBe("friend_invite");

    // Accept friendship, then Anna invites Piotr to shopping list & sends a meal.
    await respondToFriendInvite(client, piotr.user.ownerId, friendInvite.invite.friendshipId, "accept", true);
    await inviteShoppingListMember(client, {
      ownerId: anna.user.ownerId,
      ownerName: anna.user.name,
      ownerEmail: anna.user.email,
      friendOwnerId: piotr.user.ownerId,
    });

    const sendRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: piotr.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(sendRes.status).toBe(201);
    const sendBody = SendMealToFriendResponseSchema.parse(await sendRes.json());

    // The share is retrievable via GET /api/shares/[shareId].
    const fetchedShareRes = await shareGet(new Request(`http://localhost:8000/api/shares/${sendBody.shareId}`), {
      params: Promise.resolve({ shareId: sendBody.shareId }),
    });
    expect(fetchedShareRes.status).toBe(200);
    const fetchedShare = GetShareResponseSchema.parse(await fetchedShareRes.json());
    expect(fetchedShare.meal.title).toBe("Kurczak z ryżem");

    // Piotr sees both shopping_list_invite and meal_share.
    const feed2Res = await notificationsGet(
      new Request("http://localhost:8000/api/notifications", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
    );
    expect(feed2Res.status).toBe(200);
    const feed2 = ListNotificationsResponseSchema.parse(await feed2Res.json());
    expect(feed2.notifications.map((n) => n.kind).sort()).toEqual(["meal_share", "shopping_list_invite"]);

    // Marek cannot dismiss Piotr's meal notification -> 404.
    const otherDismissRes = await dismissPost(
      new Request(`http://localhost:8000/api/notifications/${sendBody.notificationId}/dismiss`, {
        method: "POST",
        headers: { Authorization: `Bearer ${marek.sessionToken}` },
      }),
      { params: Promise.resolve({ notificationId: sendBody.notificationId }) },
    );
    expect(otherDismissRes.status).toBe(404);

    // Piotr dismisses the meal notification -> 200.
    const dismissRes = await dismissPost(
      new Request(`http://localhost:8000/api/notifications/${sendBody.notificationId}/dismiss`, {
        method: "POST",
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ notificationId: sendBody.notificationId }) },
    );
    expect(dismissRes.status).toBe(200);
    DismissNotificationResponseSchema.parse(await dismissRes.json());

    // Meal notification is now gone from Piotr's feed.
    const feed3Res = await notificationsGet(
      new Request("http://localhost:8000/api/notifications", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
    );
    const feed3 = ListNotificationsResponseSchema.parse(await feed3Res.json());
    expect(feed3.notifications.map((n) => n.kind)).toEqual(["shopping_list_invite"]);

    // Unknown non-friend ownerId returns 403 (does not leak account existence).
    const unknownRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: "owner-does-not-exist", meal: SAMPLE_MEAL }),
      }),
    );
    expect(unknownRes.status).toBe(403);

    // Tombstoning an active friend's account returns 404.
    await client.execute({
      sql: `INSERT INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId(piotr.user.ownerId), "2026-12-30T10:00:00.000Z"],
    });
    const tombstonedRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: piotr.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(tombstonedRes.status).toBe(404);

    // Full account deletion also removes friendships, so subsequent send-to-friend returns 403.
    await deleteAccountByOwnerId(client, piotr.user.ownerId);
    const deletedRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: piotr.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(deletedRes.status).toBe(403);
  });

  it("enforces rate limits on notifications bucket", async () => {
    const ip = "203.0.113.42";
    const max = RATE_LIMIT_RULES.notifications.maxRequests;
    for (let i = 0; i < max; i += 1) {
      const res = await notificationsGet(
        new Request("http://localhost:8000/api/notifications", {
          headers: { "x-forwarded-for": ip },
        }),
      );
      expect(res.status).toBe(401);
    }

    const limited = await notificationsGet(
      new Request("http://localhost:8000/api/notifications", {
        headers: { "x-forwarded-for": ip },
      }),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });

  it("dispatches a best-effort meal_share push notification without raw email and survives dispatch errors", async () => {
    const { client } = getDefaultSyncDb();
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna-push", email: "anna.secret@example.com" },
      { currentOwnerId: "owner-anna-push" },
    );
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr-push", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr-push" },
    );

    const inv = await inviteFriendByEmail(client, anna.user, "piotr@example.com", true);
    if (inv.status !== "invited" || !inv.invite) throw new Error("Expected invited");
    await respondToFriendInvite(client, piotr.user.ownerId, inv.invite.friendshipId, "accept", true);

    const dispatched: Array<{ ownerId: string; message: PushNotificationMessage }> = [];
    setPushDispatcherForTests(
      vi.fn(async (_client, ownerId: string, message: PushNotificationMessage) => {
        dispatched.push({ ownerId, message });
        throw new Error("simulated async push error");
      }),
    );

    const sendRes = await sendMealPost(
      new Request("http://localhost:8000/api/shares/send-to-friend", {
        method: "POST",
        headers: { Authorization: `Bearer ${anna.sessionToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ friendOwnerId: piotr.user.ownerId, meal: SAMPLE_MEAL }),
      }),
    );
    expect(sendRes.status).toBe(201);
    const sendBody = SendMealToFriendResponseSchema.parse(await sendRes.json());

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.ownerId).toBe(piotr.user.ownerId);
    expect(dispatched[0]?.message.title).toBe("Shared meal");
    expect(dispatched[0]?.message.body).toContain("shared Kurczak z ryżem (220 kcal)");
    expect(dispatched[0]?.message.body).not.toContain("anna.secret@example.com");
    expect(dispatched[0]?.message.data).toEqual({
      kind: "meal_share",
      shareId: sendBody.shareId,
      notificationId: sendBody.notificationId,
    });
  });
});
