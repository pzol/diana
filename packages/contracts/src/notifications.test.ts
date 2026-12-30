import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DismissNotificationResponseSchema,
  FriendInviteNotificationSchema,
  InAppNotificationKindSchema,
  InAppNotificationSchema,
  ListNotificationsResponseSchema,
  MealShareNotificationSchema,
  NotificationIdSchema,
  SendMealToFriendRequestSchema,
  SendMealToFriendResponseSchema,
  ShoppingListInviteNotificationSchema,
} from "./notifications";

const VALID_SHARE_ID = "AbCdEf0123456789_-xyZw";

const VALID_MEAL_PAYLOAD = {
  title: "Owsianka z borówkami",
  typicalHour: 8,
  items: [
    {
      foodId: "pl-platki-owsiane",
      name: "Płatki owsiane",
      source: "polish-staples" as const,
      servingId: "g80",
      servingLabel: "80 g",
      servingGrams: 80,
      amount: 1,
      totalGrams: 80,
      kcal: 300,
      protein: 10,
      fat: 5.5,
      carbs: 52,
    },
  ],
};

describe("notifications contracts", () => {
  it("validates InAppNotificationKindSchema values", () => {
    assert.equal(InAppNotificationKindSchema.safeParse("friend_invite").success, true);
    assert.equal(InAppNotificationKindSchema.safeParse("shopping_list_invite").success, true);
    assert.equal(InAppNotificationKindSchema.safeParse("meal_share").success, true);
    assert.equal(InAppNotificationKindSchema.safeParse("unknown_kind").success, false);
  });

  it("validates discriminated union variants and ListNotificationsResponseSchema", () => {
    const friendInvite = {
      id: "friend_invite:fs_123",
      kind: "friend_invite" as const,
      friendshipId: "fs_123",
      senderName: "Anna K.",
      senderEmailMasked: "a***@gmail.com",
      requesterSharesLog: true,
      createdAt: "2026-12-30T10:00:00.000Z",
    };

    const shoppingInvite = {
      id: "shopping_list_invite:sl_456",
      kind: "shopping_list_invite" as const,
      shareId: "sl_456",
      ownerId: "owner_anna",
      senderEmailMasked: "a***@gmail.com",
      createdAt: "2026-12-30T10:05:00.000Z",
    };

    const mealShare = {
      id: "notif_789",
      kind: "meal_share" as const,
      shareId: VALID_SHARE_ID,
      senderName: "Anna K.",
      senderEmailMasked: "a***@gmail.com",
      mealTitle: "Owsianka z borówkami",
      mealKcal: 480,
      itemCount: 2,
      createdAt: "2026-12-30T10:10:00.000Z",
    };

    assert.equal(FriendInviteNotificationSchema.safeParse(friendInvite).success, true);
    assert.equal(ShoppingListInviteNotificationSchema.safeParse(shoppingInvite).success, true);
    assert.equal(MealShareNotificationSchema.safeParse(mealShare).success, true);

    const parsed = ListNotificationsResponseSchema.parse({
      ok: true,
      notifications: [friendInvite, shoppingInvite, mealShare],
      // Additive future fields should be tolerated for backwards compatibility
      nextCursor: "ignored",
    });

    assert.equal(parsed.notifications.length, 3);
    assert.equal(parsed.notifications[0]?.kind, "friend_invite");
    assert.equal(parsed.notifications[1]?.kind, "shopping_list_invite");
    assert.equal(parsed.notifications[2]?.kind, "meal_share");
  });

  it("rejects invalid meal_share notification payloads", () => {
    const base = {
      id: "notif_1",
      kind: "meal_share" as const,
      shareId: VALID_SHARE_ID,
      senderEmailMasked: "a***@gmail.com",
      mealTitle: "Lunch",
      mealKcal: 500,
      itemCount: 1,
      createdAt: "2026-12-30T10:10:00.000Z",
    };

    assert.equal(InAppNotificationSchema.safeParse({ ...base, shareId: "bad" }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, mealKcal: -1 }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, mealKcal: 2_500_000 }).success, true);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, mealKcal: 2_500_001 }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, senderEmailMasked: "a".repeat(320) }).success, true);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, senderEmailMasked: "a".repeat(321) }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, itemCount: 0 }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, itemCount: 51 }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, itemCount: 1.5 }).success, false);
    assert.equal(InAppNotificationSchema.safeParse({ ...base, mealTitle: "" }).success, false);
  });

  it("validates NotificationIdSchema safely against path traversal and invalid chars", () => {
    assert.equal(NotificationIdSchema.parse("  notif_123-abc:456  "), "notif_123-abc:456");
    assert.equal(NotificationIdSchema.safeParse("friend_invite:fs_123").success, true);
    assert.equal(NotificationIdSchema.safeParse("").success, false);
    assert.equal(NotificationIdSchema.safeParse("   ").success, false);
    assert.equal(NotificationIdSchema.safeParse("../etc/passwd").success, false);
    assert.equal(NotificationIdSchema.safeParse("notif/123").success, false);
    assert.equal(NotificationIdSchema.safeParse("notif 123").success, false);
    assert.equal(NotificationIdSchema.safeParse("a".repeat(201)).success, false);
  });

  it("validates DismissNotificationResponseSchema", () => {
    assert.equal(DismissNotificationResponseSchema.safeParse({ ok: true }).success, true);
    assert.equal(DismissNotificationResponseSchema.safeParse({ ok: true, extraField: 1 }).success, true);
    assert.equal(DismissNotificationResponseSchema.safeParse({ ok: false }).success, false);
  });

  it("validates SendMealToFriendRequestSchema and SendMealToFriendResponseSchema", () => {
    const req = SendMealToFriendRequestSchema.parse({
      friendOwnerId: "  owner_anna  ",
      meal: VALID_MEAL_PAYLOAD,
    });
    assert.equal(req.friendOwnerId, "owner_anna");
    assert.equal(req.meal.title, "Owsianka z borówkami");

    assert.equal(
      SendMealToFriendRequestSchema.safeParse({
        friendOwnerId: "   ",
        meal: VALID_MEAL_PAYLOAD,
      }).success,
      false,
    );

    assert.equal(
      SendMealToFriendRequestSchema.safeParse({
        friendOwnerId: "owner_anna",
        meal: { ...VALID_MEAL_PAYLOAD, items: [] },
      }).success,
      false,
    );

    const res = SendMealToFriendResponseSchema.parse({
      ok: true,
      notificationId: "notif_abc123",
      shareId: VALID_SHARE_ID,
      createdAt: "2026-12-30T10:15:00.000Z",
      futureField: "ok",
    });
    assert.equal(res.notificationId, "notif_abc123");
    assert.equal(res.shareId, VALID_SHARE_ID);

    assert.equal(
      SendMealToFriendResponseSchema.safeParse({
        ok: true,
        notificationId: "notif_abc123",
        shareId: "short",
        createdAt: "2026-12-30T10:15:00.000Z",
      }).success,
      false,
    );
  });
});
