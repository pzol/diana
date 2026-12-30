import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  AcceptFriendInviteLinkRequestSchema,
  AcceptFriendInviteLinkResponseSchema,
  CreateFriendInviteLinkRequestSchema,
  CreateFriendInviteLinkResponseSchema,
  FriendFoodLogEntrySchema,
  FriendFoodLogResponseSchema,
  FriendInviteSchema,
  FriendInviteTokenSchema,
  FriendMemberSchema,
  GetFriendInviteLinkResponseSchema,
  InviteFriendRequestSchema,
  InviteFriendResponseSchema,
  InviteFriendStatusSchema,
  ListFriendsResponseSchema,
  RemoveFriendResponseSchema,
  RespondFriendInviteRequestSchema,
  RespondFriendInviteResponseSchema,
  UpdateFriendSharingRequestSchema,
  UpdateFriendSharingResponseSchema,
  buildCopiedEntriesFromFriendEntries,
  sanitizeFoodEntryForFriendLog,
  scaleFriendFoodLogEntry,
} from "./friends";
import type { FriendFoodLogEntry } from "./friends";
import { FoodEntrySchema } from "./schemas";

const SAMPLE_FRIEND_ENTRY: FriendFoodLogEntry = {
  id: "entry-1",
  date: "2026-12-30",
  hour: 8,
  status: "eaten",
  foodId: "pl-owsianka",
  name: "Owsianka z borówkami",
  brand: "Domowa",
  source: "polish-staples",
  servingId: "bowl",
  servingLabel: "miska (300 g)",
  servingGrams: 300,
  amount: 1,
  totalGrams: 300,
  kcal: 360,
  protein: 14.2,
  fat: 8.4,
  carbs: 56.6,
  fiber: 8.2,
  sugars: 12.4,
  saturatedFat: 2.1,
  salt: 0.34,
  glycemicIndex: 55,
  novaGroup: 1,
  allergens: ["gluten"],
  loggedAt: "2026-12-30T08:15:00.000Z",
};

describe("friends schemas", () => {
  test("validates FriendMember, FriendInvite, and ListFriendsResponse", () => {
    const member = FriendMemberSchema.parse({
      friendshipId: "fr-1",
      friendOwnerId: "user-anna",
      friendEmailMasked: "a•••@example.com",
      friendName: "Anna K.",
      canViewMyLog: true,
      canViewTheirLog: true,
      createdAt: "2026-12-29T10:00:00.000Z",
      acceptedAt: "2026-12-29T10:05:00.000Z",
    });
    assert.equal(member.canViewMyLog, true);

    const incoming = FriendInviteSchema.parse({
      friendshipId: "fr-2",
      direction: "incoming",
      otherEmailMasked: "m•••@example.com",
      otherName: "Marek Z.",
      requesterSharesLog: true,
      createdAt: "2026-12-30T09:00:00.000Z",
    });
    const outgoing = FriendInviteSchema.parse({
      friendshipId: "fr-3",
      direction: "outgoing",
      otherEmailMasked: "k•••@example.com",
      requesterSharesLog: false,
      createdAt: "2026-12-30T09:30:00.000Z",
    });
    assert.equal(outgoing.otherName, undefined);

    const listResp = ListFriendsResponseSchema.parse({
      ok: true,
      friends: [member],
      incomingInvites: [incoming],
      outgoingInvites: [outgoing],
    });
    assert.equal(listResp.friends.length, 1);
    assert.equal(listResp.incomingInvites.length, 1);
    assert.equal(listResp.outgoingInvites.length, 1);
  });

  test("validates invite, respond, sharing, and remove schemas with defaults", () => {
    const inviteReq = InviteFriendRequestSchema.parse({ email: "  anna@example.com  " });
    assert.equal(inviteReq.email, "anna@example.com");
    assert.equal(inviteReq.shareMyLog, true);

    assert.equal(InviteFriendRequestSchema.safeParse({ email: "not-an-email" }).success, false);

    const inviteResp = InviteFriendResponseSchema.parse({
      ok: true,
      status: "not-registered",
      emailMasked: "a•••@example.com",
    });
    assert.equal(inviteResp.status, "not-registered");

    assert.equal(InviteFriendStatusSchema.parse("accepted"), "accepted");
    const autoAcceptedResp = InviteFriendResponseSchema.parse({
      ok: true,
      status: "accepted",
      friend: {
        friendshipId: "fr-1",
        friendOwnerId: "user-anna",
        friendEmailMasked: "a•••@example.com",
        canViewMyLog: true,
        canViewTheirLog: true,
        createdAt: "2026-12-29T10:00:00.000Z",
        acceptedAt: "2026-12-30T10:00:00.000Z",
      },
    });
    assert.equal(autoAcceptedResp.status, "accepted");

    const respondReq = RespondFriendInviteRequestSchema.parse({ action: "accept" });
    assert.equal(respondReq.shareMyLog, true);

    const respondViewOnly = RespondFriendInviteRequestSchema.parse({
      action: "accept",
      shareMyLog: false,
    });
    assert.equal(respondViewOnly.shareMyLog, false);

    const respondResp = RespondFriendInviteResponseSchema.parse({
      ok: true,
      status: "declined",
    });
    assert.equal(respondResp.friend, undefined);

    const sharingReq = UpdateFriendSharingRequestSchema.parse({ canViewMyLog: false });
    assert.equal(sharingReq.canViewMyLog, false);

    const sharingResp = UpdateFriendSharingResponseSchema.parse({
      ok: true,
      friend: {
        friendshipId: "fr-1",
        friendOwnerId: "user-anna",
        friendEmailMasked: "a•••@example.com",
        canViewMyLog: false,
        canViewTheirLog: true,
        createdAt: "2026-12-29T10:00:00.000Z",
      },
    });
    assert.equal(sharingResp.friend.canViewMyLog, false);

    assert.deepEqual(RemoveFriendResponseSchema.parse({ ok: true }), { ok: true });
  });

  test("validates FriendFoodLogResponseSchema", () => {
    const parsed = FriendFoodLogResponseSchema.parse({
      ok: true,
      friendOwnerId: "user-anna",
      friendName: "Anna K.",
      friendEmailMasked: "a•••@example.com",
      date: "2026-12-30",
      entries: [SAMPLE_FRIEND_ENTRY],
      fetchedAt: "2026-12-30T11:00:00.000Z",
    });
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0]?.name, "Owsianka z borówkami");
  });

  test("validates FriendInviteTokenSchema for valid base64url and invalid tokens", () => {
    const validMin = "a".repeat(16);
    const validBase64Url = "AbCdEf0123456789_-XyZ";
    const validMax = "A".repeat(128);

    assert.equal(FriendInviteTokenSchema.parse(validMin), validMin);
    assert.equal(FriendInviteTokenSchema.parse(validBase64Url), validBase64Url);
    assert.equal(FriendInviteTokenSchema.parse(validMax), validMax);

    // Too short / too long
    assert.equal(FriendInviteTokenSchema.safeParse("").success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("a".repeat(15)).success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("a".repeat(129)).success, false);

    // Invalid characters (spaces, +, /, =, punctuation, path traversal)
    assert.equal(FriendInviteTokenSchema.safeParse("abcDEF012345678+").success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("abcDEF012345678/").success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("abcDEF012345678=").success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("abcDEF012345678 ").success, false);
    assert.equal(FriendInviteTokenSchema.safeParse("../../etc/passwd!").success, false);
  });

  test("validates friend invite link create, preview, and accept schemas", () => {
    const createDefault = CreateFriendInviteLinkRequestSchema.parse({});
    assert.equal(createDefault.shareMyLog, true);

    const createFalse = CreateFriendInviteLinkRequestSchema.parse({ shareMyLog: false });
    assert.equal(createFalse.shareMyLog, false);
    assert.equal(CreateFriendInviteLinkRequestSchema.safeParse({ shareMyLog: "yes" }).success, false);

    const token = "AbCdEf0123456789_-XyZ";
    const createResp = CreateFriendInviteLinkResponseSchema.parse({
      ok: true,
      token,
      deepLinkUrl: `diana://friends/invite/${token}`,
      shareUrl: `https://api.example.com/friends/invite/${token}`,
      expiresAt: "2027-01-06T12:00:00.000Z",
      creatorSharesLog: true,
    });
    assert.equal(createResp.token, token);
    assert.equal(createResp.creatorSharesLog, true);
    assert.equal(
      CreateFriendInviteLinkResponseSchema.safeParse({
        ok: true,
        token: "too-short",
        deepLinkUrl: "diana://friends/invite/too-short",
        shareUrl: "https://api.example.com/friends/invite/too-short",
        expiresAt: "2027-01-06T12:00:00.000Z",
        creatorSharesLog: true,
      }).success,
      false,
    );

    const getActive = GetFriendInviteLinkResponseSchema.parse({
      ok: true,
      status: "active",
      inviterName: "Piotr",
      inviterEmailMasked: "p•••@example.com",
      creatorSharesLog: true,
      expiresAt: "2027-01-06T12:00:00.000Z",
    });
    assert.equal(getActive.status, "active");
    assert.equal(getActive.inviterName, "Piotr");

    const getExpired = GetFriendInviteLinkResponseSchema.parse({
      ok: true,
      status: "expired",
    });
    assert.equal(getExpired.status, "expired");
    assert.equal(getExpired.inviterName, undefined);

    const getUsed = GetFriendInviteLinkResponseSchema.parse({
      ok: true,
      status: "used",
    });
    assert.equal(getUsed.status, "used");
    assert.equal(GetFriendInviteLinkResponseSchema.safeParse({ ok: true, status: "revoked" }).success, false);

    const acceptDefault = AcceptFriendInviteLinkRequestSchema.parse({});
    assert.equal(acceptDefault.shareMyLog, true);

    const acceptFalse = AcceptFriendInviteLinkRequestSchema.parse({ shareMyLog: false });
    assert.equal(acceptFalse.shareMyLog, false);

    const sampleFriend = {
      friendshipId: "fr-link-1",
      friendOwnerId: "user-piotr",
      friendEmailMasked: "p•••@example.com",
      friendName: "Piotr",
      canViewMyLog: true,
      canViewTheirLog: true,
      createdAt: "2026-12-30T12:00:00.000Z",
      acceptedAt: "2026-12-30T12:01:00.000Z",
    };

    const acceptResp = AcceptFriendInviteLinkResponseSchema.parse({
      ok: true,
      status: "accepted",
      friend: sampleFriend,
    });
    assert.equal(acceptResp.status, "accepted");
    assert.equal(acceptResp.friend.friendshipId, "fr-link-1");

    const alreadyFriendsResp = AcceptFriendInviteLinkResponseSchema.parse({
      ok: true,
      status: "already-friends",
      friend: sampleFriend,
    });
    assert.equal(alreadyFriendsResp.status, "already-friends");

    assert.equal(
      AcceptFriendInviteLinkResponseSchema.safeParse({
        ok: true,
        status: "accepted",
      }).success,
      false,
    );
    assert.equal(
      AcceptFriendInviteLinkResponseSchema.safeParse({
        ok: true,
        status: "declined",
        friend: sampleFriend,
      }).success,
      false,
    );
  });
});

describe("sanitizeFoodEntryForFriendLog", () => {
  test("strips private and unallowlisted fields including photoId, notes, aiCaptureId, plan links, mealId, and mealLabel", () => {
    const rawEntry = {
      ...SAMPLE_FRIEND_ENTRY,
      mealId: "meal-breakfast-1",
      mealLabel: "Breakfast",
      photoId: "photo-secret-123",
      photoIds: ["photo-1", "photo-2"],
      aiPhotoId: "ai-photo-456",
      aiCaptureId: "capture-789",
      aiRecognized: true,
      notes: "Felt bloated after this",
      planWeekKey: "2026-12-28",
      planSlotId: "slot-mon-breakfast",
    };

    const sanitized = sanitizeFoodEntryForFriendLog(rawEntry);
    assert.ok(sanitized !== null);
    assert.equal(sanitized.id, "entry-1");
    assert.equal(sanitized.name, "Owsianka z borówkami");
    assert.equal(sanitized.kcal, 360);
    assert.equal(sanitized.fiber, 8.2);
    assert.equal("mealId" in sanitized, false);
    assert.equal("mealLabel" in sanitized, false);
    assert.equal("photoId" in sanitized, false);
    assert.equal("photoIds" in sanitized, false);
    assert.equal("aiPhotoId" in sanitized, false);
    assert.equal("aiCaptureId" in sanitized, false);
    assert.equal("aiRecognized" in sanitized, false);
    assert.equal("notes" in sanitized, false);
    assert.equal("planWeekKey" in sanitized, false);
    assert.equal("planSlotId" in sanitized, false);
    assert.equal(FriendFoodLogEntrySchema.safeParse(sanitized).success, true);
  });

  test("truncates oversized name, brand, and servingLabel instead of dropping the entry", () => {
    const rawEntry = {
      ...SAMPLE_FRIEND_ENTRY,
      name: "A".repeat(450),
      brand: "B".repeat(320),
      servingLabel: "S".repeat(250),
    };

    const sanitized = sanitizeFoodEntryForFriendLog(rawEntry);
    assert.ok(sanitized !== null);
    assert.equal(sanitized.name.length, 300);
    assert.equal(sanitized.brand?.length, 200);
    assert.equal(sanitized.servingLabel.length, 120);
    assert.equal(sanitized.kcal, SAMPLE_FRIEND_ENTRY.kcal);
    assert.equal(FriendFoodLogEntrySchema.safeParse(sanitized).success, true);
  });

  test("returns null for malformed or invalid food entry payloads", () => {
    assert.equal(sanitizeFoodEntryForFriendLog(null), null);
    assert.equal(sanitizeFoodEntryForFriendLog("not-an-object"), null);
    assert.equal(
      sanitizeFoodEntryForFriendLog({
        ...SAMPLE_FRIEND_ENTRY,
        date: "2026-99-99-bad",
      }),
      null,
    );
    assert.equal(
      sanitizeFoodEntryForFriendLog({
        ...SAMPLE_FRIEND_ENTRY,
        totalGrams: -10,
      }),
      null,
    );
  });
});

describe("scaleFriendFoodLogEntry", () => {
  test("scales macros, extended nutrients, and serving amount accurately", () => {
    const scaled = scaleFriendFoodLogEntry(SAMPLE_FRIEND_ENTRY, 150);
    assert.equal(scaled.servingId, "bowl");
    assert.equal(scaled.servingGrams, 300);
    assert.equal(scaled.amount, 0.5);
    assert.equal(scaled.totalGrams, 150);
    assert.equal(scaled.kcal, 180);
    assert.equal(scaled.protein, 7.1);
    assert.equal(scaled.fat, 4.2);
    assert.equal(scaled.carbs, 28.3);
    assert.equal(scaled.fiber, 4.1);
    assert.equal(scaled.sugars, 6.2);
    assert.equal(scaled.saturatedFat, 1.1);
    assert.equal(scaled.salt, 0.17);
  });

  test("falls back to gram serving for non-clean serving fractions and preserves unscaled entry on invalid grams", () => {
    const oddGrams = scaleFriendFoodLogEntry(SAMPLE_FRIEND_ENTRY, 175);
    assert.equal(oddGrams.servingId, "g");
    assert.equal(oddGrams.servingLabel, "g");
    assert.equal(oddGrams.servingGrams, 1);
    assert.equal(oddGrams.amount, 175);
    assert.equal(oddGrams.totalGrams, 175);
    assert.equal(oddGrams.kcal, 210);

    const invalid = scaleFriendFoodLogEntry(SAMPLE_FRIEND_ENTRY, 0);
    assert.equal(invalid.totalGrams, SAMPLE_FRIEND_ENTRY.totalGrams);
    assert.equal(invalid.kcal, SAMPLE_FRIEND_ENTRY.kcal);
    assert.equal(invalid.amount, SAMPLE_FRIEND_ENTRY.amount);
  });
});

describe("buildCopiedEntriesFromFriendEntries", () => {
  test("copies a single item with gram override, scaling macros and extended nutrients accurately", () => {
    let seq = 0;
    const copied = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2026-12-31",
      targetHour: 9,
      overrideGrams: 150,
      makeId: () => `local-${++seq}`,
      nowIso: "2026-12-31T09:00:00.000Z",
    });

    assert.equal(copied.length, 1);
    const entry = copied[0]!;
    assert.equal(FoodEntrySchema.safeParse(entry).success, true);
    assert.equal(entry.id, "local-1");
    assert.equal(entry.date, "2026-12-31");
    assert.equal(entry.hour, 9);
    assert.equal(entry.status, "eaten");
    assert.equal(entry.loggedAt, "2026-12-31T09:00:00.000Z");
    // 150 g is exact 0.5 of 300 g bowl
    assert.equal(entry.servingId, "bowl");
    assert.equal(entry.servingGrams, 300);
    assert.equal(entry.amount, 0.5);
    assert.equal(entry.totalGrams, 150);
    assert.equal(entry.kcal, 180);
    assert.equal(entry.protein, 7.1);
    assert.equal(entry.fat, 4.2);
    assert.equal(entry.carbs, 28.3);
    assert.equal(entry.fiber, 4.1);
    assert.equal(entry.sugars, 6.2);
    assert.equal(entry.saturatedFat, 1.1);
    assert.equal(entry.salt, 0.17);
    assert.equal(entry.mealId, undefined);
    assert.equal(entry.mealLabel, undefined);
  });

  test("falls back to gram serving when overrideGrams is not a clean fraction of servingGrams", () => {
    const copied = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2026-12-31",
      overrideGrams: 175,
      makeId: () => "local-175",
      nowIso: "2026-12-31T09:00:00.000Z",
    });

    const entry = copied[0]!;
    assert.equal(FoodEntrySchema.safeParse(entry).success, true);
    assert.equal(entry.servingId, "g");
    assert.equal(entry.servingLabel, "g");
    assert.equal(entry.servingGrams, 1);
    assert.equal(entry.amount, 175);
    assert.equal(entry.totalGrams, 175);
    assert.equal(entry.kcal, 210);
  });

  test("copies a whole meal with targetHour override and forces status to eaten", () => {
    const secondItem: FriendFoodLogEntry = {
      id: "entry-2",
      date: "2026-12-30",
      hour: 8,
      status: "planned",
      foodId: "pl-skyr",
      name: "Skyr naturalny",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 150,
      totalGrams: 150,
      kcal: 95,
      protein: 18,
      fat: 0.2,
      carbs: 6,
      loggedAt: "2026-12-30T08:16:00.000Z",
    };

    let seq = 0;
    const copied = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY, secondItem],
      targetDate: "2026-12-31",
      targetHour: 12,
      makeId: () => `meal-item-${++seq}`,
      nowIso: "2026-12-31T12:00:00.000Z",
    });

    assert.equal(copied.length, 2);
    assert.equal(copied[0]?.id, "meal-item-1");
    assert.equal(copied[0]?.hour, 12);
    assert.equal(copied[0]?.status, "eaten");
    assert.equal(copied[0]?.kcal, 360);
    assert.equal(copied[1]?.id, "meal-item-2");
    assert.equal(copied[1]?.hour, 12);
    assert.equal(copied[1]?.status, "eaten");
    assert.equal(copied[1]?.kcal, 95);
    assert.equal(copied[1]?.fiber, undefined);
  });

  test("copies a whole day preserving each entry's original hour", () => {
    const lunchItem: FriendFoodLogEntry = {
      ...SAMPLE_FRIEND_ENTRY,
      id: "entry-lunch",
      hour: 13,
      name: "Makaron z indykiem",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 400,
      totalGrams: 400,
      kcal: 600,
      protein: 44,
      fat: 14,
      carbs: 72,
      status: "planned",
    };

    let seq = 0;
    const copied = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY, lunchItem],
      targetDate: "2026-12-31",
      makeId: () => `day-item-${++seq}`,
      nowIso: "2026-12-31T10:00:00.000Z",
    });

    assert.equal(copied.length, 2);
    assert.equal(copied[0]?.hour, 8);
    assert.equal(copied[0]?.date, "2026-12-31");
    assert.equal(copied[0]?.status, "eaten");
    assert.equal(copied[0]?.totalGrams, 300);
    assert.equal(copied[0]?.kcal, 360);

    assert.equal(copied[1]?.hour, 13);
    assert.equal(copied[1]?.date, "2026-12-31");
    assert.equal(copied[1]?.status, "eaten");
    assert.equal(copied[1]?.totalGrams, 400);
    assert.equal(copied[1]?.kcal, 600);
    assert.equal(copied[1]?.protein, 44);
  });

  test("sets status to planned for future targetDate when todayDate is provided, and eaten for today/past or explicit override", () => {
    const future = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2027-01-02",
      todayDate: "2026-12-31",
      makeId: () => "future-1",
      nowIso: "2026-12-31T10:00:00.000Z",
    });
    assert.equal(future[0]?.status, "planned");

    const today = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2026-12-31",
      todayDate: "2026-12-31",
      makeId: () => "today-1",
      nowIso: "2026-12-31T10:00:00.000Z",
    });
    assert.equal(today[0]?.status, "eaten");

    const past = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2026-12-29",
      todayDate: "2026-12-31",
      makeId: () => "past-1",
      nowIso: "2026-12-31T10:00:00.000Z",
    });
    assert.equal(past[0]?.status, "eaten");

    const explicitEaten = buildCopiedEntriesFromFriendEntries({
      entries: [SAMPLE_FRIEND_ENTRY],
      targetDate: "2027-01-02",
      todayDate: "2026-12-31",
      status: "eaten",
      makeId: () => "override-1",
      nowIso: "2026-12-31T10:00:00.000Z",
    });
    assert.equal(explicitEaten[0]?.status, "eaten");
  });
});
