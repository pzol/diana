import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client, InStatement } from "@libsql/client";
import type { AuthUser, SyncPushRequest } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "./authDb";
import {
  acceptFriendInviteLink,
  createFriendInviteLink,
  ForbiddenFriendError,
  FRIEND_INVITE_LINK_TTL_MS,
  FriendInviteCooldownError,
  getFriendFoodLogForDate,
  getFriendInviteLinkInfo,
  inviteFriendByEmail,
  InviteLinkUnavailableError,
  listFriendsForUser,
  makeFriendshipPairKey,
  MAX_ACTIVE_INVITE_LINKS_PER_USER,
  NotFoundFriendError,
  removeFriendship,
  respondToFriendInvite,
  SelfFriendError,
  updateFriendLogSharing,
} from "./friendsDb";
import { INVITE_DECLINE_COOLDOWN_MS } from "./sharedShoppingDb";
import { applySyncPush, createSyncDbClient } from "./syncDb";

function makeFoodEntryPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "entry-1",
    date: "2026-12-30",
    hour: 8,
    status: "eaten",
    foodId: "food-skyr",
    name: "Skyr naturalny",
    brand: "Piątnica",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 150,
    totalGrams: 150,
    kcal: 95,
    protein: 18,
    fat: 0,
    carbs: 6,
    fiber: 0,
    loggedAt: "2026-12-30T08:15:00.000Z",
    ...overrides,
  };
}

async function seedFoodRecords(
  client: Client,
  ownerId: string,
  records: Array<Omit<SyncPushRequest["records"][number], "ownerId">>,
): Promise<void> {
  await applySyncPush(client, {
    schemaVersion: 1,
    ownerId,
    deviceId: "dev-1",
    platform: "ios",
    records: records.map((r) => ({ ...r, ownerId })),
  });
}

describe("friendsDb", () => {
  let client: Client;
  let piotr: AuthUser;
  let anna: AuthUser;
  let marek: AuthUser;

  beforeEach(async () => {
    client = createSyncDbClient(":memory:");
    const p = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const a = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna K." },
      { currentOwnerId: "owner-anna" },
    );
    const m = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek Z." },
      { currentOwnerId: "owner-marek" },
    );
    piotr = p.user;
    anna = a.user;
    marek = m.user;
  });

  afterEach(() => {
    client.close();
  });

  it("handles invite -> list (hiding outgoing recipient name) -> accept -> directional sharing -> remove", async () => {
    const inviteRes = await inviteFriendByEmail(
      client,
      piotr,
      "  ANNA@EXAMPLE.COM  ",
      true,
      "2026-12-30T09:00:00.000Z",
    );
    expect(inviteRes.ok).toBe(true);
    expect(inviteRes.status).toBe("invited");
    expect(inviteRes.invite?.direction).toBe("outgoing");
    expect(inviteRes.invite?.otherName).toBeUndefined();
    expect(inviteRes.invite?.otherEmailMasked).toBe("a•••@example.com");
    expect(inviteRes.invite?.requesterSharesLog).toBe(true);

    // Duplicate outgoing invite returns already-invited without revealing name.
    const dupRes = await inviteFriendByEmail(client, piotr, "anna@example.com", false, "2026-12-30T09:01:00.000Z");
    expect(dupRes.status).toBe("already-invited");
    expect(dupRes.invite?.friendshipId).toBe(inviteRes.invite?.friendshipId);
    expect(dupRes.invite?.otherName).toBeUndefined();

    // Piotr sees outgoing invite (no recipient name); Anna sees incoming invite (with sender name).
    const piotrListPending = await listFriendsForUser(client, piotr.ownerId);
    expect(piotrListPending.friends).toHaveLength(0);
    expect(piotrListPending.incomingInvites).toHaveLength(0);
    expect(piotrListPending.outgoingInvites).toHaveLength(1);
    expect(piotrListPending.outgoingInvites[0]?.otherName).toBeUndefined();

    const annaListPending = await listFriendsForUser(client, anna.ownerId);
    expect(annaListPending.friends).toHaveLength(0);
    expect(annaListPending.outgoingInvites).toHaveLength(0);
    expect(annaListPending.incomingInvites).toHaveLength(1);
    expect(annaListPending.incomingInvites[0]?.otherName).toBe("Piotr");
    expect(annaListPending.incomingInvites[0]?.otherEmailMasked).toBe("p•••@example.com");

    const friendshipId = inviteRes.invite!.friendshipId;

    // Requester cannot accept their own outgoing invite.
    await expect(respondToFriendInvite(client, piotr.ownerId, friendshipId, "accept", true)).rejects.toThrow(
      ForbiddenFriendError,
    );
    // Unrelated user cannot respond.
    await expect(respondToFriendInvite(client, marek.ownerId, friendshipId, "accept", true)).rejects.toThrow(
      ForbiddenFriendError,
    );

    // Anna accepts view-only (shareMyLog = false).
    const acceptRes = await respondToFriendInvite(
      client,
      anna.ownerId,
      friendshipId,
      "accept",
      false,
      "2026-12-30T09:05:00.000Z",
    );
    expect(acceptRes.ok).toBe(true);
    expect(acceptRes.status).toBe("accepted");
    expect(acceptRes.friend?.friendOwnerId).toBe(piotr.ownerId);
    expect(acceptRes.friend?.friendName).toBe("Piotr");
    expect(acceptRes.friend?.canViewMyLog).toBe(false);
    expect(acceptRes.friend?.canViewTheirLog).toBe(true);

    // Re-inviting an active friend returns already-friends.
    const alreadyRes = await inviteFriendByEmail(client, piotr, "anna@example.com");
    expect(alreadyRes.status).toBe("already-friends");
    expect(alreadyRes.friend?.canViewMyLog).toBe(true);
    expect(alreadyRes.friend?.canViewTheirLog).toBe(false);

    // Anna turns ON sharing her log; Piotr's canViewTheirLog becomes true.
    const updatedAnna = await updateFriendLogSharing(client, anna.ownerId, friendshipId, true);
    expect(updatedAnna.friend.canViewMyLog).toBe(true);
    expect(updatedAnna.friend.canViewTheirLog).toBe(true);

    const piotrListActive = await listFriendsForUser(client, piotr.ownerId);
    expect(piotrListActive.friends).toHaveLength(1);
    expect(piotrListActive.friends[0]?.canViewMyLog).toBe(true);
    expect(piotrListActive.friends[0]?.canViewTheirLog).toBe(true);

    // Unrelated user cannot toggle sharing or remove.
    await expect(updateFriendLogSharing(client, marek.ownerId, friendshipId, false)).rejects.toThrow(
      ForbiddenFriendError,
    );
    await expect(removeFriendship(client, marek.ownerId, friendshipId)).rejects.toThrow(ForbiddenFriendError);

    // Removing friendship deletes it for both sides.
    await removeFriendship(client, piotr.ownerId, friendshipId);
    expect((await listFriendsForUser(client, piotr.ownerId)).friends).toHaveLength(0);
    expect((await listFriendsForUser(client, anna.ownerId)).friends).toHaveLength(0);
  });

  it("rejects self-invites and returns not-registered for unknown emails", async () => {
    await expect(inviteFriendByEmail(client, piotr, "PIOTR@example.com")).rejects.toThrow(SelfFriendError);

    const unknownRes = await inviteFriendByEmail(client, piotr, "nobody@example.com");
    expect(unknownRes).toEqual({
      ok: true,
      status: "not-registered",
      emailMasked: "n•••@example.com",
    });
  });

  it("auto-accepts a mutual invite when recipient invites the requester back", async () => {
    const first = await inviteFriendByEmail(client, piotr, "anna@example.com", true, "2026-12-30T10:00:00.000Z");
    expect(first.status).toBe("invited");

    const mutual = await inviteFriendByEmail(client, anna, "piotr@example.com", false, "2026-12-30T10:02:00.000Z");
    expect(mutual.status).toBe("accepted");
    expect(mutual.friend?.friendOwnerId).toBe(piotr.ownerId);
    expect(mutual.friend?.canViewMyLog).toBe(false);
    expect(mutual.friend?.canViewTheirLog).toBe(true);

    const piotrList = await listFriendsForUser(client, piotr.ownerId);
    expect(piotrList.friends).toHaveLength(1);
    expect(piotrList.outgoingInvites).toHaveLength(0);
    expect(piotrList.friends[0]?.canViewMyLog).toBe(true);
    expect(piotrList.friends[0]?.canViewTheirLog).toBe(false);
  });

  it("enforces 24h decline cooldown and prevents bypassing via removeFriendship", async () => {
    const t0 = Date.parse("2026-12-30T10:00:00.000Z");
    const invited = await inviteFriendByEmail(client, piotr, "anna@example.com", true, new Date(t0).toISOString());
    const friendshipId = invited.invite!.friendshipId;

    const declined = await respondToFriendInvite(
      client,
      anna.ownerId,
      friendshipId,
      "decline",
      true,
      new Date(t0 + 60_000).toISOString(),
    );
    expect(declined).toEqual({ ok: true, status: "declined" });

    // Attempting to remove the declined row must NOT clear the cooldown.
    await removeFriendship(client, piotr.ownerId, friendshipId);

    // Re-inviting 1 hour later throws FriendInviteCooldownError.
    await expect(
      inviteFriendByEmail(client, piotr, "anna@example.com", true, new Date(t0 + 3_660_000).toISOString()),
    ).rejects.toThrow(FriendInviteCooldownError);

    // Re-inviting after 24h succeeds with a fresh friendshipId.
    const reInvited = await inviteFriendByEmail(
      client,
      piotr,
      "anna@example.com",
      false,
      new Date(t0 + 60_000 + INVITE_DECLINE_COOLDOWN_MS + 1000).toISOString(),
    );
    expect(reInvited.status).toBe("invited");
    expect(reInvited.invite?.friendshipId).not.toBe(friendshipId);
    expect(reInvited.invite?.requesterSharesLog).toBe(false);
  });

  it("allows the declining user to immediately invite the original requester back without hitting cooldown", async () => {
    const t0 = Date.parse("2026-12-30T10:00:00.000Z");
    const invited = await inviteFriendByEmail(client, piotr, "anna@example.com", true, new Date(t0).toISOString());
    const friendshipId = invited.invite!.friendshipId;

    await respondToFriendInvite(
      client,
      anna.ownerId,
      friendshipId,
      "decline",
      true,
      new Date(t0 + 60_000).toISOString(),
    );

    // Original requester is still blocked by the 24h cooldown.
    await expect(
      inviteFriendByEmail(client, piotr, "anna@example.com", true, new Date(t0 + 120_000).toISOString()),
    ).rejects.toThrow(FriendInviteCooldownError);

    // Anna (who declined) can immediately invite Piotr back.
    const reverseInvite = await inviteFriendByEmail(
      client,
      anna,
      "piotr@example.com",
      true,
      new Date(t0 + 120_000).toISOString(),
    );
    expect(reverseInvite.status).toBe("invited");
    expect(reverseInvite.invite?.direction).toBe("outgoing");
    expect(reverseInvite.invite?.friendshipId).not.toBe(friendshipId);

    // Piotr now sees Anna's incoming invite and can accept it.
    const piotrList = await listFriendsForUser(client, piotr.ownerId);
    expect(piotrList.incomingInvites).toHaveLength(1);
    expect(piotrList.incomingInvites[0]?.otherName).toBe("Anna K.");

    const accepted = await respondToFriendInvite(
      client,
      piotr.ownerId,
      reverseInvite.invite!.friendshipId,
      "accept",
      true,
      new Date(t0 + 180_000).toISOString(),
    );
    expect(accepted.status).toBe("accepted");
    expect(accepted.friend?.friendOwnerId).toBe(anna.ownerId);
  });

  it("throws NotFoundFriendError when an invite or friendship is concurrently removed before UPDATE", async () => {
    const invited = await inviteFriendByEmail(client, piotr, "anna@example.com", true, "2026-12-30T10:00:00.000Z");
    const friendshipId = invited.invite!.friendshipId;

    // Simulate a concurrent cancel between respondToFriendInvite's SELECT and UPDATE.
    let cancelled = false;
    const racingClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "execute") {
          return async (stmt: InStatement) => {
            const sql = typeof stmt === "string" ? stmt : stmt.sql;
            if (!cancelled && sql.includes("UPDATE friendships") && sql.includes("status = 'active'")) {
              cancelled = true;
              await target.execute({
                sql: `DELETE FROM friendships WHERE friendship_id = ?`,
                args: [friendshipId],
              });
            }
            return target.execute(stmt);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await expect(
      respondToFriendInvite(racingClient, anna.ownerId, friendshipId, "accept", true, "2026-12-30T10:05:00.000Z"),
    ).rejects.toThrow(NotFoundFriendError);

    // Pair key uses printable URL-encoded separator rather than NUL.
    const pairKey = makeFriendshipPairKey("owner|a", "owner|b");
    expect(pairKey).toBe("owner%7Ca|owner%7Cb");
    expect(makeFriendshipPairKey("owner|b", "owner|a")).toBe(pairKey);
  });

  it("returns NotFoundFriendError for missing or non-pending invites", async () => {
    await expect(respondToFriendInvite(client, anna.ownerId, "missing-id", "accept")).rejects.toThrow(
      NotFoundFriendError,
    );
    await expect(updateFriendLogSharing(client, anna.ownerId, "missing-id", true)).rejects.toThrow(NotFoundFriendError);
  });

  it("reads friend food log with strict privacy sanitization, deterministic sorting, and access enforcement", async () => {
    // Seed Anna's synced records: 2 upserted food entries (with private fields), 1 deleted food entry, 1 weight entry, 1 bowel entry.
    await seedFoodRecords(client, anna.ownerId, [
      {
        mutationId: "m1",
        entityType: "food_entry",
        recordId: "entry-lunch",
        op: "upsert",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T13:00:00.000Z",
        payload: makeFoodEntryPayload({
          id: "entry-lunch",
          hour: 13,
          name: "Makaron z indykiem",
          kcal: 690,
          protein: 52,
          fat: 18,
          carbs: 78,
          loggedAt: "2026-12-30T13:05:00.000Z",
          photoId: "secret-photo-id",
          planWeekKey: "2026-12-28",
          planSlotId: "slot-1",
          notes: "private personal note",
        }),
      },
      {
        mutationId: "m2",
        entityType: "food_entry",
        recordId: "entry-breakfast",
        op: "upsert",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T08:15:00.000Z",
        payload: makeFoodEntryPayload({
          id: "entry-breakfast",
          hour: 8,
          name: "Skyr naturalny",
          loggedAt: "2026-12-30T08:15:00.000Z",
          aiCaptureId: "secret-capture",
        }),
      },
      {
        mutationId: "m3",
        entityType: "food_entry",
        recordId: "entry-deleted",
        op: "delete",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T09:00:00.000Z",
      },
      {
        mutationId: "m4",
        entityType: "weight_entry",
        recordId: "w-1",
        op: "upsert",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T07:00:00.000Z",
        payload: { id: "w-1", date: "2026-12-30", kg: 62.5 },
      },
      {
        mutationId: "m5",
        entityType: "bowel_entry",
        recordId: "b-1",
        op: "upsert",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T07:30:00.000Z",
        payload: { id: "b-1", date: "2026-12-30", bristol: 4 },
      },
    ]);

    // Before friendship exists -> forbidden.
    await expect(getFriendFoodLogForDate(client, piotr.ownerId, anna.ownerId, "2026-12-30")).rejects.toThrow(
      ForbiddenFriendError,
    );

    const inv = await inviteFriendByEmail(client, piotr, "anna@example.com", true);
    const friendshipId = inv.invite!.friendshipId;

    // While pending -> forbidden.
    await expect(getFriendFoodLogForDate(client, piotr.ownerId, anna.ownerId, "2026-12-30")).rejects.toThrow(
      ForbiddenFriendError,
    );

    // Anna accepts with shareMyLog = true.
    await respondToFriendInvite(client, anna.ownerId, friendshipId, "accept", true);

    const log = await getFriendFoodLogForDate(client, piotr.ownerId, anna.ownerId, "2026-12-30");
    expect(log.ok).toBe(true);
    expect(log.friendOwnerId).toBe(anna.ownerId);
    expect(log.friendName).toBe("Anna K.");
    expect(log.friendEmailMasked).toBe("a•••@example.com");
    expect(log.date).toBe("2026-12-30");
    expect(log.entries).toHaveLength(2);
    // Sorted by hour ASC (8 before 13).
    expect(log.entries[0]?.id).toBe("entry-breakfast");
    expect(log.entries[1]?.id).toBe("entry-lunch");

    // Private fields must be stripped!
    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain("secret-photo-id");
    expect(serialized).not.toContain("secret-capture");
    expect(serialized).not.toContain("planWeekKey");
    expect(serialized).not.toContain("planSlotId");
    expect(serialized).not.toContain("private personal note");

    // Anna revokes sharing -> Piotr immediately gets 403.
    await updateFriendLogSharing(client, anna.ownerId, friendshipId, false);
    await expect(getFriendFoodLogForDate(client, piotr.ownerId, anna.ownerId, "2026-12-30")).rejects.toThrow(
      ForbiddenFriendError,
    );
  });

  it("omits food entry location metadata from friend food log responses", async () => {
    await seedFoodRecords(client, anna.ownerId, [
      {
        mutationId: "m-loc-1",
        entityType: "food_entry",
        recordId: "entry-with-location",
        op: "upsert",
        dateKey: "2026-12-30",
        updatedAt: "2026-12-30T12:30:00.000Z",
        payload: makeFoodEntryPayload({
          id: "entry-with-location",
          hour: 12,
          name: "Pizza Margherita",
          loggedAt: "2026-12-30T12:30:00.000Z",
          location: {
            placeId: "ChIJsecretPlaceId",
            name: "Pizzeria Napoli",
            address: "ul. Marszałkowska 10, Warszawa",
            category: "restaurant",
            lat: 52.2297,
            lng: 21.0122,
            source: "google-places",
            resolvedAt: "2026-12-30T12:30:05.000Z",
          },
        }),
      },
    ]);

    const inv = await inviteFriendByEmail(client, piotr, "anna@example.com", true);
    await respondToFriendInvite(client, anna.ownerId, inv.invite!.friendshipId, "accept", true);

    const log = await getFriendFoodLogForDate(client, piotr.ownerId, anna.ownerId, "2026-12-30");
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]?.id).toBe("entry-with-location");
    expect("location" in (log.entries[0] as Record<string, unknown>)).toBe(false);

    const serialized = JSON.stringify(log.entries);
    expect(serialized).not.toContain("ChIJsecretPlaceId");
    expect(serialized).not.toContain("Pizzeria Napoli");
    expect(serialized).not.toContain("52.2297");
    expect(serialized).not.toContain("21.0122");
  });

  it("purges all friendships and invites when an account is deleted", async () => {
    const inv1 = await inviteFriendByEmail(client, piotr, "anna@example.com", true);
    await respondToFriendInvite(client, anna.ownerId, inv1.invite!.friendshipId, "accept", true);
    await inviteFriendByEmail(client, marek, "piotr@example.com", true);

    await deleteAccountByOwnerId(client, piotr.ownerId);

    const annaList = await listFriendsForUser(client, anna.ownerId);
    expect(annaList.friends).toHaveLength(0);

    const marekList = await listFriendsForUser(client, marek.ownerId);
    expect(marekList.outgoingInvites).toHaveLength(0);

    // Deleted user cannot be re-invited.
    const reinvite = await inviteFriendByEmail(client, anna, "piotr@example.com");
    expect(reinvite.status).toBe("not-registered");
  });

  describe("friend invite links", () => {
    it("creates a 7-day link, previews active/expired/used states without leaking PII, and prunes oldest beyond 5", async () => {
      const baseTime = Date.parse("2026-12-30T10:00:00.000Z");
      const createdTokens: string[] = [];

      for (let i = 0; i < MAX_ACTIVE_INVITE_LINKS_PER_USER + 2; i++) {
        const res = await createFriendInviteLink(
          client,
          piotr,
          i % 2 === 0,
          "https://diana.example.com/",
          new Date(baseTime + i * 1000).toISOString(),
        );
        expect(res.ok).toBe(true);
        expect(res.deepLinkUrl).toBe(`diana://friends/invite/${res.token}`);
        expect(res.shareUrl).toBe(`https://diana.example.com/friends/invite/${res.token}`);
        expect(res.creatorSharesLog).toBe(i % 2 === 0);
        expect(Date.parse(res.expiresAt)).toBe(baseTime + i * 1000 + FRIEND_INVITE_LINK_TTL_MS);
        createdTokens.push(res.token);
      }

      // Oldest 2 tokens were pruned.
      await expect(getFriendInviteLinkInfo(client, createdTokens[0]!)).rejects.toThrow(NotFoundFriendError);
      await expect(getFriendInviteLinkInfo(client, createdTokens[1]!)).rejects.toThrow(NotFoundFriendError);

      // Malformed token throws NotFoundFriendError.
      await expect(getFriendInviteLinkInfo(client, "too-short")).rejects.toThrow(NotFoundFriendError);

      // Newest token is active and returns masked metadata.
      const newestToken = createdTokens[createdTokens.length - 1]!;
      const activeInfo = await getFriendInviteLinkInfo(client, newestToken, new Date(baseTime + 60_000).toISOString());
      expect(activeInfo).toEqual({
        ok: true,
        status: "active",
        inviterName: "Piotr",
        inviterEmailMasked: "p•••@example.com",
        creatorSharesLog: true,
        expiresAt: new Date(baseTime + 6 * 1000 + FRIEND_INVITE_LINK_TTL_MS).toISOString(),
      });

      // Expired preview omits all PII.
      const expiredInfo = await getFriendInviteLinkInfo(
        client,
        newestToken,
        new Date(baseTime + 6 * 1000 + FRIEND_INVITE_LINK_TTL_MS + 1000).toISOString(),
      );
      expect(expiredInfo).toEqual({ ok: true, status: "expired" });
    });

    it("accepts a link atomically (single-use), rejects self-accept, expired, and double-accept", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const created = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0).toISOString(),
      );

      // Self-accept rejected with SelfFriendError.
      await expect(
        acceptFriendInviteLink(client, piotr, created.token, true, new Date(t0 + 1000).toISOString()),
      ).rejects.toThrow(SelfFriendError);

      // Expired accept rejected with InviteLinkUnavailableError.
      await expect(
        acceptFriendInviteLink(
          client,
          anna,
          created.token,
          true,
          new Date(t0 + FRIEND_INVITE_LINK_TTL_MS + 1000).toISOString(),
        ),
      ).rejects.toThrow(InviteLinkUnavailableError);

      // Anna accepts view-only (shareMyLog = false).
      const accepted = await acceptFriendInviteLink(
        client,
        anna,
        created.token,
        false,
        new Date(t0 + 2000).toISOString(),
      );
      expect(accepted.ok).toBe(true);
      expect(accepted.status).toBe("accepted");
      expect(accepted.friend.friendOwnerId).toBe(piotr.ownerId);
      expect(accepted.friend.friendName).toBe("Piotr");
      expect(accepted.friend.canViewMyLog).toBe(false);
      expect(accepted.friend.canViewTheirLog).toBe(true);

      // Preview now reports used with no PII.
      const usedInfo = await getFriendInviteLinkInfo(client, created.token, new Date(t0 + 3000).toISOString());
      expect(usedInfo).toEqual({ ok: true, status: "used" });

      // Second accept by another user fails with InviteLinkUnavailableError.
      await expect(
        acceptFriendInviteLink(client, marek, created.token, true, new Date(t0 + 4000).toISOString()),
      ).rejects.toThrow(InviteLinkUnavailableError);

      // Accepting a new link when already friends returns already-friends without clobbering sharing prefs.
      const secondLink = await createFriendInviteLink(
        client,
        piotr,
        false,
        "https://diana.example.com",
        new Date(t0 + 5000).toISOString(),
      );
      const alreadyFriends = await acceptFriendInviteLink(
        client,
        anna,
        secondLink.token,
        true,
        new Date(t0 + 6000).toISOString(),
      );
      expect(alreadyFriends.status).toBe("already-friends");
      expect(alreadyFriends.friend.canViewMyLog).toBe(false);
      expect(alreadyFriends.friend.canViewTheirLog).toBe(true);
    });

    it("upgrades a pending or declined friendship when accepting an invite link", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const inv = await inviteFriendByEmail(client, piotr, "anna@example.com", false, new Date(t0).toISOString());
      await respondToFriendInvite(client, anna.ownerId, inv.invite!.friendshipId, "decline", true);

      const link = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0 + 10_000).toISOString(),
      );
      const accepted = await acceptFriendInviteLink(
        client,
        anna,
        link.token,
        true,
        new Date(t0 + 20_000).toISOString(),
      );
      expect(accepted.status).toBe("accepted");
      expect(accepted.friend.canViewMyLog).toBe(true);
      expect(accepted.friend.canViewTheirLog).toBe(true);

      const piotrList = await listFriendsForUser(client, piotr.ownerId);
      expect(piotrList.friends).toHaveLength(1);
    });

    it("upgrades a pending email invite to active when accepting an invite link", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      await inviteFriendByEmail(client, piotr, "anna@example.com", false, new Date(t0).toISOString());

      const link = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0 + 10_000).toISOString(),
      );
      const accepted = await acceptFriendInviteLink(
        client,
        anna,
        link.token,
        false,
        new Date(t0 + 20_000).toISOString(),
      );
      expect(accepted.status).toBe("accepted");
      expect(accepted.friend.friendOwnerId).toBe(piotr.ownerId);
      expect(accepted.friend.canViewMyLog).toBe(false);
      expect(accepted.friend.canViewTheirLog).toBe(true);

      const piotrList = await listFriendsForUser(client, piotr.ownerId);
      expect(piotrList.friends).toHaveLength(1);
      expect(piotrList.outgoingInvites).toHaveLength(0);
    });

    it("rolls back the single-use link claim if the friendship write fails, allowing retry", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const link = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0).toISOString(),
      );

      await client.execute(`
        CREATE TRIGGER fail_friendship_insert
        BEFORE INSERT ON friendships
        BEGIN
          SELECT RAISE(ABORT, 'simulated friendship insert failure');
        END;
      `);

      try {
        await expect(
          acceptFriendInviteLink(client, anna, link.token, true, new Date(t0 + 1000).toISOString()),
        ).rejects.toThrow(/simulated friendship insert failure/i);
      } finally {
        await client.execute(`DROP TRIGGER IF EXISTS fail_friendship_insert`);
      }

      // Single-use link must NOT be burned after the rolled-back failure.
      const rowRes = await client.execute({
        sql: `SELECT used_at, used_by_owner_id FROM friend_invite_links WHERE token = ?`,
        args: [link.token],
      });
      expect(rowRes.rows[0]?.used_at).toBeNull();
      expect(rowRes.rows[0]?.used_by_owner_id).toBeNull();

      // Retry succeeds cleanly.
      const retried = await acceptFriendInviteLink(client, anna, link.token, true, new Date(t0 + 2000).toISOString());
      expect(retried.ok).toBe(true);
      expect(retried.status).toBe("accepted");
      expect(retried.friend.friendOwnerId).toBe(piotr.ownerId);
    });

    it("treats same-user retry of an already-accepted link as idempotent already-friends while rejecting others", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const link = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0).toISOString(),
      );

      const first = await acceptFriendInviteLink(client, anna, link.token, false, new Date(t0 + 1000).toISOString());
      expect(first.status).toBe("accepted");

      // Same user retrying the same token gets already-friends (not 410).
      const retry = await acceptFriendInviteLink(client, anna, link.token, true, new Date(t0 + 2000).toISOString());
      expect(retry.ok).toBe(true);
      expect(retry.status).toBe("already-friends");
      expect(retry.friend.friendshipId).toBe(first.friend.friendshipId);
      expect(retry.friend.canViewMyLog).toBe(false);

      // A different user trying the same token still gets InviteLinkUnavailableError (410).
      await expect(
        acceptFriendInviteLink(client, marek, link.token, true, new Date(t0 + 3000).toISOString()),
      ).rejects.toThrow(InviteLinkUnavailableError);
    });

    it("prevents concurrent double-accept race via atomic conditional UPDATE", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const link = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0).toISOString(),
      );

      // Simulate Marek claiming the link right before Anna's atomic UPDATE executes inside the transaction.
      let raced = false;
      const racingClient = new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "transaction") {
            return async (mode?: "write" | "read" | "deferred") => {
              const tx = await target.transaction(mode);
              return new Proxy(tx, {
                get(txTarget, txProp, txReceiver) {
                  if (txProp === "execute") {
                    return async (stmt: InStatement) => {
                      const sql = typeof stmt === "string" ? stmt : stmt.sql;
                      if (!raced && sql.includes("UPDATE friend_invite_links") && sql.includes("used_at IS NULL")) {
                        raced = true;
                        await txTarget.execute({
                          sql: `UPDATE friend_invite_links SET used_at = ?, used_by_owner_id = ? WHERE token = ?`,
                          args: [new Date(t0 + 500).toISOString(), marek.ownerId, link.token],
                        });
                      }
                      return txTarget.execute(stmt);
                    };
                  }
                  const txValue = Reflect.get(txTarget, txProp, txReceiver);
                  return typeof txValue === "function" ? txValue.bind(txTarget) : txValue;
                },
              });
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      await expect(
        acceptFriendInviteLink(racingClient, anna, link.token, true, new Date(t0 + 1000).toISOString()),
      ).rejects.toThrow(InviteLinkUnavailableError);
    });

    it("purges invite links created or redeemed by a deleted account and treats deleted creator as not found", async () => {
      const t0 = Date.parse("2026-12-30T10:00:00.000Z");
      const piotrLink = await createFriendInviteLink(
        client,
        piotr,
        true,
        "https://diana.example.com",
        new Date(t0).toISOString(),
      );
      const annaLink = await createFriendInviteLink(
        client,
        anna,
        true,
        "https://diana.example.com",
        new Date(t0 + 1000).toISOString(),
      );
      await acceptFriendInviteLink(client, piotr, annaLink.token, true, new Date(t0 + 2000).toISOString());

      await deleteAccountByOwnerId(client, piotr.ownerId);

      // Both Piotr's created link and the link Piotr redeemed are purged.
      await expect(getFriendInviteLinkInfo(client, piotrLink.token)).rejects.toThrow(NotFoundFriendError);
      await expect(getFriendInviteLinkInfo(client, annaLink.token)).rejects.toThrow(NotFoundFriendError);

      // Even if a link row somehow remained for a deleted creator, preview and accept reject as not found.
      await client.execute({
        sql: `INSERT INTO friend_invite_links (
                token, creator_owner_id, creator_email, creator_name,
                creator_shares_log, created_at, expires_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?)`,
        args: [
          "orphan_token_1234567890abcdef",
          piotr.ownerId,
          "piotr@example.com",
          "Piotr",
          new Date(t0).toISOString(),
          new Date(t0 + FRIEND_INVITE_LINK_TTL_MS).toISOString(),
        ],
      });
      await expect(getFriendInviteLinkInfo(client, "orphan_token_1234567890abcdef")).rejects.toThrow(
        NotFoundFriendError,
      );
      await expect(acceptFriendInviteLink(client, anna, "orphan_token_1234567890abcdef", true)).rejects.toThrow(
        NotFoundFriendError,
      );
    });
  });
});
