import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client, InStatement } from "@libsql/client";
import type { AuthUser, SyncPushRequest } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "./authDb";
import {
  ForbiddenFriendError,
  FriendInviteCooldownError,
  getFriendFoodLogForDate,
  inviteFriendByEmail,
  listFriendsForUser,
  makeFriendshipPairKey,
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
});
