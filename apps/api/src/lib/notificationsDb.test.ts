import { createClient, type Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SharedMealPayload } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "./authDb";
import { inviteFriendByEmail, removeFriendship, respondToFriendInvite } from "./friendsDb";
import {
  dismissInAppNotification,
  FriendAccountUnavailableError,
  listInAppNotifications,
  MAX_UNDISMISSED_MEAL_SHARES_PER_PAIR,
  NotFriendsError,
  NotificationNotFoundError,
  SelfMealShareError,
  sendMealShareToFriend,
} from "./notificationsDb";
import { getSharedMeal } from "./shareDb";
import { inviteShoppingListMember, respondToShoppingListInvite } from "./sharedShoppingDb";
import { hashOwnerId } from "./syncDb";

const SAMPLE_MEAL: SharedMealPayload = {
  title: "Owsianka z borówkami",
  typicalHour: 8,
  items: [
    {
      foodId: "oats-1",
      name: "Płatki owsiane",
      source: "polish-staples",
      servingId: "100g",
      servingLabel: "100 g",
      servingGrams: 100,
      amount: 1,
      totalGrams: 100,
      kcal: 379.4,
      protein: 13.2,
      fat: 6.5,
      carbs: 67.7,
    },
    {
      foodId: "blueberries-1",
      name: "Borówki amerykańskie",
      source: "polish-staples",
      servingId: "100g",
      servingLabel: "100 g",
      servingGrams: 100,
      amount: 1,
      totalGrams: 100,
      kcal: 57.2,
      protein: 0.7,
      fat: 0.3,
      carbs: 14.5,
    },
  ],
};

describe("notificationsDb", () => {
  let client: Client;

  beforeEach(() => {
    client = createClient({ url: ":memory:" });
  });

  afterEach(() => {
    client.close();
  });

  async function seedUsers() {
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
    return { anna: anna.user, piotr: piotr.user, marek: marek.user };
  }

  it("lists all three notification kinds sorted newest-first and auto-clears accepted/declined invites", async () => {
    const { anna, piotr, marek } = await seedUsers();

    // Make Anna and Piotr active friends so Anna can send a meal share to Piotr.
    const annaFriendInvite = await inviteFriendByEmail(
      client,
      anna,
      "piotr@example.com",
      true,
      "2026-12-01T08:00:00.000Z",
    );
    if (annaFriendInvite.status !== "invited" || !annaFriendInvite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      annaFriendInvite.invite.friendshipId,
      "accept",
      true,
      "2026-12-01T08:05:00.000Z",
    );

    // 1) Marek sends Piotr a pending friend invite (oldest of the 3 active notifications).
    const marekFriendInvite = await inviteFriendByEmail(
      client,
      marek,
      "piotr@example.com",
      false,
      "2026-12-10T09:00:00.000Z",
    );
    if (marekFriendInvite.status !== "invited" || !marekFriendInvite.invite) throw new Error("Expected invited");

    // 2) Anna invites Piotr to her shopping list (middle timestamp).
    const shopInvite = await inviteShoppingListMember(client, {
      ownerId: anna.ownerId,
      ownerName: anna.name,
      ownerEmail: anna.email,
      friendOwnerId: piotr.ownerId,
      nowIso: "2026-12-10T10:00:00.000Z",
    });
    if (shopInvite.status !== "invited" || !shopInvite.member) throw new Error("Expected shopping invite");

    // 3) Anna sends Piotr a meal share (newest timestamp).
    const mealShare = await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-12-10T11:00:00.000Z",
    });

    const listed = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T12:00:00.000Z" });
    expect(listed.ok).toBe(true);
    expect(listed.notifications.map((n) => n.kind)).toEqual(["meal_share", "shopping_list_invite", "friend_invite"]);

    const [nMeal, nShop, nFriend] = listed.notifications;
    expect(nMeal).toMatchObject({
      id: mealShare.notificationId,
      kind: "meal_share",
      shareId: mealShare.shareId,
      senderName: "Anna K.",
      mealTitle: "Owsianka z borówkami",
      mealKcal: 437,
      itemCount: 2,
      createdAt: "2026-12-10T11:00:00.000Z",
    });
    expect(nShop).toMatchObject({
      id: `shopping_list_invite:${shopInvite.member.shareId}`,
      kind: "shopping_list_invite",
      shareId: shopInvite.member.shareId,
      ownerId: anna.ownerId,
      senderName: "Anna K.",
      createdAt: "2026-12-10T10:00:00.000Z",
    });
    expect(nFriend).toMatchObject({
      id: `friend_invite:${marekFriendInvite.invite.friendshipId}`,
      kind: "friend_invite",
      friendshipId: marekFriendInvite.invite.friendshipId,
      senderName: "Marek Z.",
      requesterSharesLog: false,
      createdAt: "2026-12-10T09:00:00.000Z",
    });

    // The created shared meal is retrievable via getSharedMeal.
    const fetchedMeal = await getSharedMeal(client, mealShare.shareId);
    expect(fetchedMeal?.meal.title).toBe("Owsianka z borówkami");
    expect(fetchedMeal?.meal.items).toHaveLength(2);

    // Accepting the friend invite removes it automatically.
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      marekFriendInvite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T12:05:00.000Z",
    );
    // Declining the shopping list invite removes it automatically.
    await respondToShoppingListInvite(client, {
      shareId: shopInvite.member.shareId,
      memberOwnerId: piotr.ownerId,
      action: "decline",
      nowIso: "2026-12-10T12:06:00.000Z",
    });

    const afterResponses = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T12:10:00.000Z" });
    expect(afterResponses.notifications.map((n) => n.kind)).toEqual(["meal_share"]);
  });

  it("enforces 30-day cutoff for meal_share notifications and owner-scoped idempotent dismiss", async () => {
    const { anna, piotr, marek } = await seedUsers();

    const invite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-11-01T08:00:00.000Z");
    if (invite.status !== "invited" || !invite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      invite.invite.friendshipId,
      "accept",
      true,
      "2026-11-01T08:01:00.000Z",
    );

    const oldShare = await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-11-01T10:00:00.000Z",
    });
    const recentShare = await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-12-20T10:00:00.000Z",
    });

    // On 2026-12-25, oldShare (54 days old) is excluded while recentShare (5 days old) is included.
    const listed = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-25T10:00:00.000Z" });
    expect(listed.notifications.map((n) => n.id)).toEqual([recentShare.notificationId]);
    expect(listed.notifications.find((n) => n.id === oldShare.notificationId)).toBeUndefined();

    // Another user (Marek) cannot dismiss Piotr's notification.
    await expect(dismissInAppNotification(client, marek.ownerId, recentShare.notificationId)).rejects.toBeInstanceOf(
      NotificationNotFoundError,
    );

    // Unknown ID throws NotificationNotFoundError.
    await expect(dismissInAppNotification(client, piotr.ownerId, "does-not-exist")).rejects.toBeInstanceOf(
      NotificationNotFoundError,
    );

    // Owner can dismiss and re-dismiss idempotently.
    await expect(
      dismissInAppNotification(client, piotr.ownerId, recentShare.notificationId, {
        nowIso: "2026-12-25T11:00:00.000Z",
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      dismissInAppNotification(client, piotr.ownerId, recentShare.notificationId, {
        nowIso: "2026-12-25T11:05:00.000Z",
      }),
    ).resolves.toEqual({ ok: true });

    const afterDismiss = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-25T12:00:00.000Z" });
    expect(afterDismiss.notifications).toEqual([]);
  });

  it("rejects self-send (400), non-friend/unknown (403), and unavailable active friend account (404)", async () => {
    const { anna, piotr, marek } = await seedUsers();

    // Self-send -> 400
    await expect(sendMealShareToFriend(client, anna, anna.ownerId, SAMPLE_MEAL)).rejects.toBeInstanceOf(
      SelfMealShareError,
    );

    // Non-friend -> 403
    await expect(sendMealShareToFriend(client, anna, marek.ownerId, SAMPLE_MEAL)).rejects.toBeInstanceOf(
      NotFriendsError,
    );

    // Pending (not yet accepted) friend invite -> still 403
    await inviteFriendByEmail(client, anna, "marek@example.com", true, "2026-12-10T08:00:00.000Z");
    await expect(sendMealShareToFriend(client, anna, marek.ownerId, SAMPLE_MEAL)).rejects.toBeInstanceOf(
      NotFriendsError,
    );

    // Unknown account -> 403 (does not leak account existence)
    await expect(sendMealShareToFriend(client, anna, "owner-unknown", SAMPLE_MEAL)).rejects.toBeInstanceOf(
      NotFriendsError,
    );

    // Active friend whose account is tombstoned in deleted_owners -> 404
    const invite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-12-10T08:00:00.000Z");
    if (invite.status !== "invited" || !invite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      invite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:05:00.000Z",
    );
    await client.execute({
      sql: `INSERT INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId(piotr.ownerId), "2026-12-10T08:10:00.000Z"],
    });

    await expect(sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL)).rejects.toBeInstanceOf(
      FriendAccountUnavailableError,
    );

    // Once full account deletion also removes friendships, send-to-friend returns 403.
    await deleteAccountByOwnerId(client, piotr.ownerId);
    await expect(sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL)).rejects.toBeInstanceOf(
      NotFriendsError,
    );
  });

  it("skips corrupt or oversized rows in in_app_notifications without breaking the feed", async () => {
    const { anna, piotr } = await seedUsers();

    const invite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-12-10T08:00:00.000Z");
    if (invite.status !== "invited" || !invite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      invite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:05:00.000Z",
    );

    const validShare = await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-12-10T09:00:00.000Z",
    });

    // Directly insert a corrupt/oversized row into in_app_notifications.
    await client.execute({
      sql: `INSERT INTO in_app_notifications (
              id, recipient_owner_id, sender_owner_id, sender_name, sender_email_masked,
              kind, ref_id, title, meal_kcal, item_count, created_at, dismissed_at
            ) VALUES (?, ?, ?, ?, ?, 'meal_share', ?, ?, ?, ?, ?, NULL)`,
      args: [
        "corrupt-notif-1",
        piotr.ownerId,
        anna.ownerId,
        "Anna K.",
        "a***@example.com",
        "bad-share-id",
        "Corrupt meal",
        999_999_999,
        999,
        "2026-12-10T09:05:00.000Z",
      ],
    });

    const listed = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T10:00:00.000Z" });
    expect(listed.ok).toBe(true);
    expect(listed.notifications.map((n) => n.id)).toEqual([validShare.notificationId]);
  });

  it("hides and clears meal_share notifications when a friendship is removed", async () => {
    const { anna, piotr } = await seedUsers();

    const invite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-12-10T08:00:00.000Z");
    if (invite.status !== "invited" || !invite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      invite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:05:00.000Z",
    );

    await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-12-10T09:00:00.000Z",
    });

    const beforeRemove = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T10:00:00.000Z" });
    expect(beforeRemove.notifications).toHaveLength(1);

    await removeFriendship(client, piotr.ownerId, invite.invite.friendshipId);

    const afterRemove = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T10:05:00.000Z" });
    expect(afterRemove.notifications).toEqual([]);

    const remainingRows = await client.execute(`SELECT COUNT(*) AS cnt FROM in_app_notifications`);
    expect(Number(remainingRows.rows[0]?.cnt)).toBe(0);
  });

  it("caps undismissed meal_share notifications per sender-recipient pair by pruning oldest rows", async () => {
    const { anna, piotr, marek } = await seedUsers();

    const annaInvite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-12-10T08:00:00.000Z");
    if (annaInvite.status !== "invited" || !annaInvite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      annaInvite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:05:00.000Z",
    );

    const marekInvite = await inviteFriendByEmail(client, marek, "piotr@example.com", true, "2026-12-10T08:06:00.000Z");
    if (marekInvite.status !== "invited" || !marekInvite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      marekInvite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:07:00.000Z",
    );

    // Marek sends 1 share; Anna sends MAX + 2 shares.
    const marekShare = await sendMealShareToFriend(client, marek, piotr.ownerId, SAMPLE_MEAL, {
      nowIso: "2026-12-10T08:10:00.000Z",
    });

    const annaShareIds: string[] = [];
    const totalFromAnna = MAX_UNDISMISSED_MEAL_SHARES_PER_PAIR + 2;
    for (let i = 0; i < totalFromAnna; i += 1) {
      const minute = String(i).padStart(2, "0");
      const sent = await sendMealShareToFriend(
        client,
        anna,
        piotr.ownerId,
        { ...SAMPLE_MEAL, title: `Meal ${i + 1}` },
        { nowIso: `2026-12-10T09:${minute}:00.000Z` },
      );
      annaShareIds.push(sent.notificationId);
    }

    const listed = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T10:00:00.000Z" });
    const expectedAnnaIds = annaShareIds.slice(2).reverse();
    expect(listed.notifications.map((n) => n.id)).toEqual([...expectedAnnaIds, marekShare.notificationId]);
  });

  it("purges in_app_notifications rows for both sender and recipient on deleteAccountByOwnerId", async () => {
    const { anna, piotr } = await seedUsers();

    const invite = await inviteFriendByEmail(client, anna, "piotr@example.com", true, "2026-12-10T08:00:00.000Z");
    if (invite.status !== "invited" || !invite.invite) throw new Error("Expected invited");
    await respondToFriendInvite(
      client,
      piotr.ownerId,
      invite.invite.friendshipId,
      "accept",
      true,
      "2026-12-10T08:05:00.000Z",
    );

    await sendMealShareToFriend(client, anna, piotr.ownerId, SAMPLE_MEAL, { nowIso: "2026-12-10T09:00:00.000Z" });
    await sendMealShareToFriend(client, piotr, anna.ownerId, SAMPLE_MEAL, { nowIso: "2026-12-10T09:05:00.000Z" });

    const beforeRows = await client.execute(`SELECT COUNT(*) AS cnt FROM in_app_notifications`);
    expect(Number(beforeRows.rows[0]?.cnt)).toBe(2);

    await deleteAccountByOwnerId(client, anna.ownerId);

    const afterRows = await client.execute(`SELECT COUNT(*) AS cnt FROM in_app_notifications`);
    expect(Number(afterRows.rows[0]?.cnt)).toBe(0);

    const piotrFeed = await listInAppNotifications(client, piotr.ownerId, { nowIso: "2026-12-10T10:00:00.000Z" });
    expect(piotrFeed.notifications).toEqual([]);
  });
});
