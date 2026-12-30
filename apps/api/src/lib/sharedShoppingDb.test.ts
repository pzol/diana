import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import type { SharedShoppingSnapshotPayload } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession, deleteAccountByOwnerId } from "./authDb";
import { inviteFriendByEmail, removeFriendship, respondToFriendInvite } from "./friendsDb";
import {
  applySharedShoppingMutation,
  ensureSharedShoppingSchema,
  ForbiddenShareError,
  INVITE_DECLINE_COOLDOWN_MS,
  InviteCooldownError,
  inviteShoppingListMember,
  listSharedShoppingListsForUser,
  NotFoundShareError,
  PayloadTooLargeShareError,
  publishOwnerShoppingListSnapshot,
  RangeMismatchShareError,
  respondToShoppingListInvite,
  revokeShoppingListMember,
  SelfShareError,
} from "./sharedShoppingDb";
import { createSyncDbClient, hashOwnerId } from "./syncDb";

function makeSnapshot(overrides: Partial<SharedShoppingSnapshotPayload> = {}): SharedShoppingSnapshotPayload {
  return {
    weekKey: "2026-12-28",
    rangeStart: "2026-12-28",
    rangeEnd: "2027-01-03",
    ownerName: "Piotr",
    items: [
      {
        key: "food:tomatoes",
        foodId: "food:tomatoes",
        name: "Pomidory krojone",
        aisle: "produce",
        requiredGrams: 500,
        requiredLabel: "500 g",
        hasMixedUnknownUnits: false,
        isCooked: false,
        mealCount: 2,
        plannedGrams: 500,
        addedMealGrams: 0,
        addedMealCount: 0,
        mealContributions: [
          {
            sourceKind: "week-plan",
            sourceId: "meal-pasta",
            title: "Makaron z indykiem",
            mealCount: 2,
            grams: 500,
          },
        ],
        acquiredGrams: 0,
        status: "to-buy",
      },
      {
        key: "food:skyr",
        foodId: "food:skyr",
        name: "Skyr naturalny",
        aisle: "dairy-eggs",
        requiredGrams: 450,
        requiredLabel: "450 g",
        hasMixedUnknownUnits: false,
        isCooked: false,
        mealCount: 3,
        plannedGrams: 450,
        addedMealGrams: 0,
        addedMealCount: 0,
        mealContributions: [
          {
            sourceKind: "week-plan",
            sourceId: "meal-breakfast",
            title: "Skyr z owocami",
            mealCount: 3,
            grams: 450,
          },
        ],
        acquiredGrams: 0,
        status: "to-buy",
      },
    ],
    noLongerNeeded: [],
    mealGroups: [],
    hiddenItems: [],
    recipeBatches: [],
    addedMeals: [],
    manualItems: [],
    acquiredByKey: {},
    dismissedByKey: {},
    aisleOverrides: {},
    ...overrides,
  };
}

describe("sharedShoppingDb", () => {
  let client: Client;

  beforeEach(async () => {
    client = createSyncDbClient(":memory:");
    await ensureSharedShoppingSchema(client);
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: "owner-anna" },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek" },
      { currentOwnerId: "owner-marek" },
    );
  });

  afterEach(() => {
    client.close();
  });

  it("handles invite privacy (omits memberOwnerId/memberName while pending), deleted users, and self-share", async () => {
    // Self-share rejected
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerEmail: "piotr@example.com",
        targetEmail: "PIOTR@example.com",
      }),
    ).rejects.toThrow(SelfShareError);

    // Unregistered email returns not-registered with masked email
    const unregistered = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "ghost@example.com",
    });
    expect(unregistered).toEqual({
      ok: true,
      status: "not-registered",
      emailMasked: "g•••@example.com",
    });

    // Deleted user is treated as not-registered
    await deleteAccountByOwnerId(client, "owner-marek");
    const deletedInvite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "marek@example.com",
    });
    expect(deletedInvite.status).toBe("not-registered");

    // Registered user creates pending invite WITHOUT leaking memberOwnerId or memberName
    const invited = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "  ANNA@example.com ",
      nowIso: "2026-12-30T10:00:00.000Z",
    });
    expect(invited.ok).toBe(true);
    expect(invited.status).toBe("invited");
    expect(invited.member?.status).toBe("pending");
    expect(invited.member?.memberOwnerId).toBeUndefined();
    expect(invited.member?.memberName).toBeUndefined();
    expect(invited.member?.memberEmailMasked).toBe("a•••@example.com");

    // List view also omits memberOwnerId and memberName while pending
    const piotrListPending = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(piotrListPending.ownedMembers).toHaveLength(1);
    expect(piotrListPending.ownedMembers[0]?.memberOwnerId).toBeUndefined();
    expect(piotrListPending.ownedMembers[0]?.memberName).toBeUndefined();

    // Duplicate invite returns already-shared (still omitting private fields while pending)
    const duplicate = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    expect(duplicate.status).toBe("already-shared");
    expect(duplicate.member?.shareId).toBe(invited.member?.shareId);
    expect(duplicate.member?.memberOwnerId).toBeUndefined();
    expect(duplicate.member?.memberName).toBeUndefined();

    // Once accepted, memberOwnerId and memberName are populated
    await respondToShoppingListInvite(client, {
      shareId: invited.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
      nowIso: "2026-12-30T10:05:00.000Z",
    });
    const piotrListActive = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(piotrListActive.ownedMembers[0]?.status).toBe("active");
    expect(piotrListActive.ownedMembers[0]?.memberOwnerId).toBe("owner-anna");
    expect(piotrListActive.ownedMembers[0]?.memberName).toBe("Anna");
  });

  it("enforces 24-hour decline cooldown, prevents revoke bypass, and supports accept/leave", async () => {
    const t0 = "2026-12-30T10:00:00.000Z";
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
      nowIso: t0,
    });
    const shareId = invite.member!.shareId;

    // Owner cannot accept their own sent invite
    await expect(
      respondToShoppingListInvite(client, {
        shareId,
        memberOwnerId: "owner-piotr",
        action: "accept",
      }),
    ).rejects.toThrow(ForbiddenShareError);

    // Anna sees pending invite
    const beforeAccept = await listSharedShoppingListsForUser(client, { ownerId: "owner-anna" });
    expect(beforeAccept.pendingInvites).toHaveLength(1);
    expect(beforeAccept.pendingInvites[0]?.shareId).toBe(shareId);

    // Anna declines at t1 -> row marked declined, hidden from ownedMembers & pendingInvites
    const t1 = "2026-12-30T10:10:00.000Z";
    const declined = await respondToShoppingListInvite(client, {
      shareId,
      memberOwnerId: "owner-anna",
      action: "decline",
      nowIso: t1,
    });
    expect(declined).toEqual({ ok: true, status: "declined", shareId });

    const piotrAfterDecline = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(piotrAfterDecline.ownedMembers).toHaveLength(0);

    // Owner cannot bypass cooldown by revoking the declined shareId
    const revokeDeclined = await revokeShoppingListMember(client, { shareId, actorOwnerId: "owner-piotr" });
    expect(revokeDeclined).toEqual({ ok: true, removed: false });

    // Immediate re-invite within 24h throws InviteCooldownError
    const tWithinCooldown = new Date(Date.parse(t1) + INVITE_DECLINE_COOLDOWN_MS - 60_000).toISOString();
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        targetEmail: "anna@example.com",
        nowIso: tWithinCooldown,
      }),
    ).rejects.toThrow(InviteCooldownError);

    // Re-invite AFTER 24h cooldown succeeds with a fresh shareId
    const tAfterCooldown = new Date(Date.parse(t1) + INVITE_DECLINE_COOLDOWN_MS + 1000).toISOString();
    const invite2 = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
      nowIso: tAfterCooldown,
    });
    expect(invite2.status).toBe("invited");
    const shareId2 = invite2.member!.shareId;
    expect(shareId2).not.toBe(shareId);

    const accepted = await respondToShoppingListInvite(client, {
      shareId: shareId2,
      memberOwnerId: "owner-anna",
      action: "accept",
      nowIso: new Date(Date.parse(tAfterCooldown) + 5000).toISOString(),
    });
    expect(accepted).toEqual({ ok: true, status: "accepted", shareId: shareId2 });

    // Re-accepting a non-pending invite throws NotFoundShareError
    await expect(
      respondToShoppingListInvite(client, {
        shareId: shareId2,
        memberOwnerId: "owner-anna",
        action: "accept",
      }),
    ).rejects.toThrow(NotFoundShareError);

    // Unrelated user cannot revoke
    await expect(revokeShoppingListMember(client, { shareId: shareId2, actorOwnerId: "owner-marek" })).rejects.toThrow(
      ForbiddenShareError,
    );

    // Collaborator can leave
    const left = await revokeShoppingListMember(client, { shareId: shareId2, actorOwnerId: "owner-anna" });
    expect(left).toEqual({ ok: true, removed: true });

    // Revoking again returns removed: false
    const leftAgain = await revokeShoppingListMember(client, { shareId: shareId2, actorOwnerId: "owner-piotr" });
    expect(leftAgain).toEqual({ ok: true, removed: false });
  });

  it("prevents stale owner publish from resurrecting collaborator unchecks/removals/restores and preserves cross-range additions", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    // Owner publishes initial snapshot with tomatoes acquired & skyr dismissed & manual item m1
    const baseSnapshot = makeSnapshot({
      items: [makeSnapshot().items[0]!],
      hiddenItems: [
        {
          key: "food:skyr",
          foodId: "food:skyr",
          name: "Skyr naturalny",
          aisle: "dairy-eggs",
          requiredGrams: 450,
          requiredLabel: "450 g",
          reason: "already-have",
          dismissedAt: "2026-12-30T10:00:00.000Z",
        },
      ],
      acquiredByKey: {
        "food:tomatoes": {
          grams: 500,
          name: "Pomidory krojone",
          aisle: "produce",
          checkedByOwnerId: "owner-piotr",
          checkedByName: "Piotr",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
      },
      dismissedByKey: {
        "food:skyr": {
          key: "food:skyr",
          foodId: "food:skyr",
          name: "Skyr naturalny",
          aisle: "dairy-eggs",
          dismissedRequiredGrams: 450,
          reason: "already-have",
          dismissedByOwnerId: "owner-piotr",
          dismissedByName: "Piotr",
          dismissedAt: "2026-12-30T10:00:00.000Z",
        },
      },
      manualItems: [
        {
          id: "manual-owner-1",
          name: "Foil",
          aisle: "other",
          checked: false,
          addedByOwnerId: "owner-piotr",
          addedByName: "Piotr",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    });

    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: baseSnapshot,
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    // Anna unchecks tomatoes, restores skyr, removes manual-owner-1, and adds manual-anna-1 + meal-anna-1
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "unacquire",
        itemKey: "food:tomatoes",
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
      nowIso: "2026-12-30T10:05:00.000Z",
    });

    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "restore-item",
        itemKey: "food:skyr",
        updatedAt: "2026-12-30T10:05:30.000Z",
      },
      nowIso: "2026-12-30T10:05:30.000Z",
    });

    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "remove-manual-item",
        itemId: "manual-owner-1",
        updatedAt: "2026-12-30T10:06:00.000Z",
      },
      nowIso: "2026-12-30T10:06:00.000Z",
    });

    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "add-manual-item",
        item: {
          id: "manual-anna-1",
          name: "Paper towels",
          aisle: "other",
          checked: false,
          createdAt: "2026-12-30T10:06:30.000Z",
        },
        updatedAt: "2026-12-30T10:06:30.000Z",
      },
      nowIso: "2026-12-30T10:06:30.000Z",
    });

    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "add-meal",
        meal: {
          id: "meal-anna-1",
          sourceKind: "recipe",
          sourceId: "rec-1",
          title: "Oatmeal",
          multiplierLabel: "2x",
          ingredients: [{ foodId: "oats", name: "Oats", grams: 160, aisle: "pantry-dry" }],
          createdAt: "2026-12-30T10:07:00.000Z",
        },
        updatedAt: "2026-12-30T10:07:00.000Z",
      },
      nowIso: "2026-12-30T10:07:00.000Z",
    });

    // Stale owner publish (same range) still has tomatoes acquired, skyr dismissed, and manual-owner-1 present!
    const stalePublish = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: baseSnapshot,
      nowIso: "2026-12-30T10:08:00.000Z",
    });

    // Tomatoes stay unchecked, skyr stays restored, manual-owner-1 stays removed, Anna's additions preserved!
    expect(stalePublish.snapshot.acquiredByKey["food:tomatoes"]).toBeUndefined();
    expect(stalePublish.snapshot.items.find((i) => i.key === "food:tomatoes")?.status).toBe("to-buy");
    expect(stalePublish.snapshot.dismissedByKey["food:skyr"]).toBeUndefined();
    expect(stalePublish.snapshot.items.some((i) => i.key === "food:skyr")).toBe(true);
    expect(stalePublish.snapshot.manualItems.some((m) => m.id === "manual-owner-1")).toBe(false);
    expect(stalePublish.snapshot.manualItems.some((m) => m.id === "manual-anna-1")).toBe(true);
    expect(stalePublish.snapshot.addedMeals.some((m) => m.id === "meal-anna-1")).toBe(true);
    expect(stalePublish.snapshot.tombstones?.unacquiredAtByKey?.["food:tomatoes"]).toBe("2026-12-30T10:05:00.000Z");

    // Range change by owner STILL preserves unseen partner manualItems & addedMeals
    const rangeChangePublish = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-29",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({ rangeStart: "2026-12-29", rangeEnd: "2027-01-03" }),
      nowIso: "2026-12-30T10:09:00.000Z",
    });
    expect(rangeChangePublish.snapshot.manualItems.some((m) => m.id === "manual-anna-1")).toBe(true);
    expect(rangeChangePublish.snapshot.addedMeals.some((m) => m.id === "meal-anna-1")).toBe(true);
    expect(rangeChangePublish.snapshot.items.some((i) => i.key === "oats:raw")).toBe(true);
  });

  it("clamps future client timestamps, validates range on mutate, and enforces LWW + owner-only reset", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot(),
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    // Range mismatch throws RangeMismatchShareError (409)
    await expect(
      applySharedShoppingMutation(client, {
        listOwnerId: "owner-piotr",
        actorOwnerId: "owner-anna",
        actorName: "Anna",
        weekKey: "2026-12-28",
        rangeStart: "2026-12-29",
        rangeEnd: "2027-01-03",
        mutation: {
          type: "set-acquired",
          itemKey: "food:tomatoes",
          grams: 500,
          name: "Pomidory krojone",
          updatedAt: "2026-12-30T10:05:00.000Z",
        },
        nowIso: "2026-12-30T10:05:00.000Z",
      }),
    ).rejects.toThrow(RangeMismatchShareError);

    // Future client updatedAt (year 2099) is clamped to server nowIso
    const clamped = await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2099-01-01T00:00:00.000Z",
      },
      nowIso: "2026-12-30T10:10:00.000Z",
    });
    expect(clamped.rev).toBe(2);
    expect(clamped.snapshot.acquiredByKey["food:tomatoes"]?.updatedAt).toBe("2026-12-30T10:10:00.000Z");

    // Subsequent legitimate unacquire at 10:11 succeeds (was NOT poisoned by 2099 timestamp)
    const unacquired = await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-piotr",
      actorName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "unacquire",
        itemKey: "food:tomatoes",
        updatedAt: "2026-12-30T10:11:00.000Z",
      },
      nowIso: "2026-12-30T10:11:00.000Z",
    });
    expect(unacquired.rev).toBe(3);
    expect(unacquired.snapshot.acquiredByKey["food:tomatoes"]).toBeUndefined();

    // Collaborator cannot reset-checks
    await expect(
      applySharedShoppingMutation(client, {
        listOwnerId: "owner-piotr",
        actorOwnerId: "owner-anna",
        actorName: "Anna",
        weekKey: "2026-12-28",
        rangeStart: "2026-12-28",
        rangeEnd: "2027-01-03",
        mutation: {
          type: "reset-checks",
          updatedAt: "2026-12-30T10:12:00.000Z",
        },
        nowIso: "2026-12-30T10:12:00.000Z",
      }),
    ).rejects.toThrow(ForbiddenShareError);
  });

  it("multi-client, two-owner, two-week integration: cursor invalidation, active week isolation, and revocation", async () => {
    // Piotr invites Anna, Marek invites Anna -> Anna has two active memberships
    const piotrInvite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: piotrInvite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    const marekInvite = await inviteShoppingListMember(client, {
      ownerId: "owner-marek",
      ownerName: "Marek",
      ownerEmail: "marek@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: marekInvite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    // Piotr publishes Week 1 (2026-12-28) -> rev 1, active_week_key = 2026-12-28
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({ weekKey: "2026-12-28", rangeStart: "2026-12-28", rangeEnd: "2027-01-03" }),
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    // Marek publishes Week 1 (2026-12-28) -> rev 1, then mutates it twice -> rev 3
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-marek",
      ownerName: "Marek",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({
        ownerName: "Marek",
        weekKey: "2026-12-28",
        rangeStart: "2026-12-28",
        rangeEnd: "2027-01-03",
      }),
      nowIso: "2026-12-30T10:01:00.000Z",
    });
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-marek",
      actorOwnerId: "owner-marek",
      actorName: "Marek",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-12-30T10:02:00.000Z",
      },
      nowIso: "2026-12-30T10:02:00.000Z",
    });
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-marek",
      actorOwnerId: "owner-marek",
      actorName: "Marek",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:skyr",
        grams: 450,
        name: "Skyr naturalny",
        updatedAt: "2026-12-30T10:03:00.000Z",
      },
      nowIso: "2026-12-30T10:03:00.000Z",
    });

    // Anna publishes her OWN list on Week 2 (2027-01-04)
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-anna",
      ownerName: "Anna",
      weekKey: "2027-01-04",
      rangeStart: "2027-01-04",
      rangeEnd: "2027-01-10",
      snapshot: makeSnapshot({
        ownerName: "Anna",
        weekKey: "2027-01-04",
        rangeStart: "2027-01-04",
        rangeEnd: "2027-01-10",
      }),
      nowIso: "2026-12-30T10:04:00.000Z",
    });

    // Anna polls with weekKey = Week 2 (2027-01-04):
    // She MUST still receive Piotr's active Week 1 list AND Marek's active Week 1 list AND her own Week 2 list!
    const poll1 = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-anna",
      weekKey: "2027-01-04",
    });
    expect(poll1.unchanged).toBe(false);
    expect(poll1.activeMemberships).toHaveLength(2);
    expect(poll1.lists).toHaveLength(3);
    expect(poll1.lists.find((l) => l.ownerId === "owner-anna")?.weekKey).toBe("2027-01-04");
    expect(poll1.lists.find((l) => l.ownerId === "owner-piotr")?.weekKey).toBe("2026-12-28");
    expect(poll1.lists.find((l) => l.ownerId === "owner-marek")?.weekKey).toBe("2026-12-28");
    expect(poll1.maxRev).toBe(3);

    // Polling again with same cursor returns unchanged: true
    const pollUnchanged = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-anna",
      weekKey: "2027-01-04",
      cursor: poll1.cursor,
    });
    expect(pollUnchanged.unchanged).toBe(true);
    expect(pollUnchanged.cursor).toBe(poll1.cursor);
    expect(pollUnchanged.lists).toHaveLength(0);

    // Piotr mutates his Week 1 list from rev 1 -> rev 2 (still <= maxRev 3 from Marek!).
    // With cursor-based polling, Anna MUST receive unchanged: false and see Piotr's rev 2!
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-piotr",
      actorName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 500,
        name: "Pomidory krojone",
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
      nowIso: "2026-12-30T10:05:00.000Z",
    });

    const pollAfterPiotrMut = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-anna",
      weekKey: "2027-01-04",
      cursor: poll1.cursor,
    });
    expect(pollAfterPiotrMut.unchanged).toBe(false);
    expect(pollAfterPiotrMut.cursor).not.toBe(poll1.cursor);
    expect(pollAfterPiotrMut.lists.find((l) => l.ownerId === "owner-piotr")?.rev).toBe(2);

    // Marek revokes Anna -> cursor MUST invalidate and activeMemberships drops Marek
    await revokeShoppingListMember(client, {
      shareId: marekInvite.member!.shareId,
      actorOwnerId: "owner-marek",
    });

    const pollAfterRevoke = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-anna",
      weekKey: "2027-01-04",
      cursor: pollAfterPiotrMut.cursor,
    });
    expect(pollAfterRevoke.unchanged).toBe(false);
    expect(pollAfterRevoke.cursor).not.toBe(pollAfterPiotrMut.cursor);
    expect(pollAfterRevoke.activeMemberships).toHaveLength(1);
    expect(pollAfterRevoke.activeMemberships[0]?.ownerId).toBe("owner-piotr");
    expect(pollAfterRevoke.lists.some((l) => l.ownerId === "owner-marek")).toBe(false);
  });

  it("purges shared shopping lists, memberships, and owner state on account deletion", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot(),
    });

    // Anna also owns a share with Marek
    await inviteShoppingListMember(client, {
      ownerId: "owner-anna",
      ownerName: "Anna",
      ownerEmail: "anna@example.com",
      targetEmail: "marek@example.com",
    });
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-anna",
      ownerName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({ ownerName: "Anna" }),
    });

    // Delete Anna's account
    await deleteAccountByOwnerId(client, "owner-anna");

    // Piotr's ownedMembers no longer includes Anna, and Marek has no pending invites from Anna
    const piotrLists = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(piotrLists.ownedMembers).toHaveLength(0);
    expect(piotrLists.lists).toHaveLength(1);

    const marekLists = await listSharedShoppingListsForUser(client, { ownerId: "owner-marek" });
    expect(marekLists.pendingInvites).toHaveLength(0);
    expect(marekLists.lists).toHaveLength(0);

    // Delete Piotr's account -> his shared list snapshot and owner state are also purged
    await deleteAccountByOwnerId(client, "owner-piotr");
    const listCount = await client.execute(`SELECT COUNT(*) AS cnt FROM shared_shopping_lists`);
    expect(Number(listCount.rows[0]?.cnt)).toBe(0);
    const stateCount = await client.execute(`SELECT COUNT(*) AS cnt FROM shared_shopping_owner_state`);
    expect(Number(stateCount.rows[0]?.cnt)).toBe(0);
  });

  it("preserves collaborator per-meal acquiredByMealSource and coveredDates on Meal B across stale owner publish", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    const twoMealSnapshot = makeSnapshot({
      items: [
        {
          key: "food:tomatoes",
          foodId: "food:tomatoes",
          name: "Pomidory krojone",
          aisle: "produce",
          requiredGrams: 500,
          requiredLabel: "500 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 2,
          plannedGrams: 500,
          addedMealGrams: 0,
          addedMealCount: 0,
          mealContributions: [
            {
              sourceKind: "week-plan",
              sourceId: "meal-a",
              title: "Meal A",
              mealCount: 1,
              grams: 300,
            },
            {
              sourceKind: "week-plan",
              sourceId: "meal-b",
              title: "Meal B",
              mealCount: 1,
              grams: 200,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
      ],
      mealGroups: [
        {
          id: "week-plan:meal-a",
          sourceKind: "week-plan",
          sourceId: "meal-a",
          title: "Meal A",
          subtitle: "1 meal",
          items: [
            {
              key: "food:tomatoes",
              foodId: "food:tomatoes",
              name: "Pomidory krojone",
              aisle: "produce",
              grams: 300,
              requiredLabel: "300 g",
              totalRequiredGrams: 500,
              acquiredGrams: 0,
              checked: false,
              status: "to-buy",
              isCooked: false,
            },
          ],
          totalItems: 1,
          boughtCount: 0,
          toBuyCount: 1,
        },
        {
          id: "week-plan:meal-b",
          sourceKind: "week-plan",
          sourceId: "meal-b",
          title: "Meal B",
          subtitle: "1 meal",
          items: [
            {
              key: "food:tomatoes",
              foodId: "food:tomatoes",
              name: "Pomidory krojone",
              aisle: "produce",
              grams: 200,
              requiredLabel: "200 g",
              totalRequiredGrams: 500,
              acquiredGrams: 0,
              checked: false,
              status: "to-buy",
              isCooked: false,
            },
          ],
          totalItems: 1,
          boughtCount: 0,
          toBuyCount: 1,
        },
      ],
    });

    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: twoMealSnapshot,
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    // Anna ticks tomatoes specifically for Meal B (200 g)
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 200,
        name: "Pomidory krojone",
        aisle: "produce",
        mealSourceKey: "week-plan:meal-b",
        coveredDates: ["2026-12-30"],
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
      nowIso: "2026-12-30T10:05:00.000Z",
    });

    // Stale owner publish arrives without Anna's tick
    const republished = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: twoMealSnapshot,
      nowIso: "2026-12-30T10:06:00.000Z",
    });

    const acquired = republished.snapshot.acquiredByKey["food:tomatoes"];
    expect(acquired?.grams).toBe(200);
    expect(acquired?.acquiredByMealSource).toEqual({ "week-plan:meal-b": 200 });
    expect(acquired?.coveredDates).toEqual(["2026-12-30"]);

    const mealA = republished.snapshot.mealGroups.find((g) => g.id === "week-plan:meal-a");
    const mealB = republished.snapshot.mealGroups.find((g) => g.id === "week-plan:meal-b");
    expect(mealA?.items[0]?.checked).toBe(false);
    expect(mealB?.items[0]?.checked).toBe(true);
  });

  it("keeps partial remove-added-portion on a multi-ingredient added meal removed across a stale owner publish", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    const snapshotWithMultiMeal = makeSnapshot({
      items: [
        {
          key: "food-chicken:raw",
          foodId: "food-chicken",
          name: "Chicken breast",
          aisle: "meat-fish",
          requiredGrams: 400,
          requiredLabel: "400 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 1,
          plannedGrams: 0,
          addedMealGrams: 400,
          addedMealCount: 1,
          mealContributions: [
            {
              sourceKind: "added-meal",
              sourceId: "meal-multi-1",
              title: "Chicken & Rice",
              mealCount: 1,
              grams: 400,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
        {
          key: "food-rice:raw",
          foodId: "food-rice",
          name: "White rice",
          aisle: "pantry-dry",
          requiredGrams: 200,
          requiredLabel: "200 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 1,
          plannedGrams: 0,
          addedMealGrams: 200,
          addedMealCount: 1,
          mealContributions: [
            {
              sourceKind: "added-meal",
              sourceId: "meal-multi-1",
              title: "Chicken & Rice",
              mealCount: 1,
              grams: 200,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
      ],
      addedMeals: [
        {
          id: "meal-multi-1",
          sourceKind: "recipe",
          sourceId: "rec-multi-1",
          title: "Chicken & Rice",
          multiplierLabel: "2x",
          ingredients: [
            { foodId: "food-chicken", name: "Chicken breast", grams: 400, aisle: "meat-fish" },
            { foodId: "food-rice", name: "White rice", grams: 200, aisle: "pantry-dry" },
          ],
          addedByOwnerId: "owner-piotr",
          addedByName: "Piotr",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
      ],
    });

    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: snapshotWithMultiMeal,
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    // Anna removes only the chicken portion from the added meal
    await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "remove-added-portion",
        itemKey: "food-chicken:raw",
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
      nowIso: "2026-12-30T10:05:00.000Z",
    });

    // Stale owner publish still contains both chicken and rice in meal-multi-1
    const republished = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: snapshotWithMultiMeal,
      nowIso: "2026-12-30T10:06:00.000Z",
    });

    expect(republished.snapshot.addedMeals).toHaveLength(1);
    expect(republished.snapshot.addedMeals[0]?.ingredients.map((i) => i.foodId)).toEqual(["food-rice"]);
    expect(republished.snapshot.items.some((i) => i.key === "food-chicken:raw")).toBe(false);
    expect(republished.snapshot.items.some((i) => i.key === "food-rice:raw")).toBe(true);
    expect(republished.snapshot.tombstones?.removedAddedMealIngredients?.["meal-multi-1::food-chicken:raw"]).toBe(
      "2026-12-30T10:05:00.000Z",
    );
  });

  it("clamps fast owner clock on publish so collaborator untick succeeds and future add-meal does not resurrect", async () => {
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    // Owner's clock is 10 minutes fast (10:10 when server nowIso is 10:00)
    const fastOwnerSnapshot = makeSnapshot({
      acquiredByKey: {
        "food:tomatoes": {
          grams: 500,
          name: "Pomidory krojone",
          aisle: "produce",
          checkedByOwnerId: "owner-piotr",
          checkedByName: "Piotr",
          updatedAt: "2026-12-30T10:10:00.000Z",
        },
      },
    });

    const published = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: fastOwnerSnapshot,
      nowIso: "2026-12-30T10:00:00.000Z",
    });
    expect(published.snapshot.acquiredByKey["food:tomatoes"]?.updatedAt).toBe("2026-12-30T10:00:00.000Z");

    // Collaborator unticks 1 minute later (10:01) — MUST NOT be ignored!
    const unticked = await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "unacquire",
        itemKey: "food:tomatoes",
        updatedAt: "2026-12-30T10:01:00.000Z",
      },
      nowIso: "2026-12-30T10:01:00.000Z",
    });
    expect(unticked.snapshot.acquiredByKey["food:tomatoes"]).toBeUndefined();

    // Collaborator adds a meal with a future createdAt (10:15 when server is 10:02)
    const addedMealRes = await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-anna",
      actorName: "Anna",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "add-meal",
        meal: {
          id: "meal-future-1",
          sourceKind: "recipe",
          sourceId: "rec-future",
          title: "Future Oats",
          multiplierLabel: "1x",
          ingredients: [{ foodId: "oats", name: "Oats", grams: 100, aisle: "pantry-dry" }],
          createdAt: "2026-12-30T10:15:00.000Z",
        },
        updatedAt: "2026-12-30T10:15:00.000Z",
      },
      nowIso: "2026-12-30T10:02:00.000Z",
    });
    expect(addedMealRes.snapshot.addedMeals[0]?.createdAt).toBe("2026-12-30T10:02:00.000Z");

    // Owner removes that meal at 10:03
    const removedMealRes = await applySharedShoppingMutation(client, {
      listOwnerId: "owner-piotr",
      actorOwnerId: "owner-piotr",
      actorName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "remove-meal",
        mealId: "meal-future-1",
        updatedAt: "2026-12-30T10:03:00.000Z",
      },
      nowIso: "2026-12-30T10:03:00.000Z",
    });
    expect(removedMealRes.snapshot.addedMeals).toHaveLength(0);

    // Stale owner publish containing the future-dated meal does NOT resurrect it
    const stalePublish = await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({
        addedMeals: [
          {
            id: "meal-future-1",
            sourceKind: "recipe",
            sourceId: "rec-future",
            title: "Future Oats",
            multiplierLabel: "1x",
            ingredients: [{ foodId: "oats", name: "Oats", grams: 100, aisle: "pantry-dry" }],
            createdAt: "2026-12-30T10:02:00.000Z",
          },
        ],
      }),
      nowIso: "2026-12-30T10:04:00.000Z",
    });
    expect(stalePublish.snapshot.addedMeals).toHaveLength(0);
  });

  it("rejects adding a 501st manual item with PayloadTooLargeShareError (413) and leaves 500-item snapshot intact", async () => {
    const manualItems = Array.from({ length: 500 }, (_, i) => ({
      id: `manual-${i}`,
      name: `Item ${i}`,
      aisle: "other" as const,
      checked: false,
      addedByOwnerId: "owner-piotr",
      addedByName: "Piotr",
      createdAt: "2026-12-30T10:00:00.000Z",
    }));

    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot({ manualItems }),
      nowIso: "2026-12-30T10:00:00.000Z",
    });

    await expect(
      applySharedShoppingMutation(client, {
        listOwnerId: "owner-piotr",
        actorOwnerId: "owner-piotr",
        actorName: "Piotr",
        weekKey: "2026-12-28",
        rangeStart: "2026-12-28",
        rangeEnd: "2027-01-03",
        mutation: {
          type: "add-manual-item",
          item: {
            id: "manual-500",
            name: "Item 500",
            aisle: "other",
            checked: false,
            createdAt: "2026-12-30T10:01:00.000Z",
          },
          updatedAt: "2026-12-30T10:01:00.000Z",
        },
        nowIso: "2026-12-30T10:01:00.000Z",
      }),
    ).rejects.toThrow(PayloadTooLargeShareError);

    // Existing 500-item snapshot remains intact and readable
    const listed = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-piotr",
      weekKey: "2026-12-28",
    });
    expect(listed.lists).toHaveLength(1);
    expect(listed.lists[0]?.snapshot).not.toBeNull();
    expect(listed.lists[0]?.snapshot?.manualItems).toHaveLength(500);
    expect(listed.lists[0]?.rev).toBe(1);
  });

  it("invites active friends by friendOwnerId, exposes identity on pending friend shares, and enforces friend/self/deleted/cooldown rules", async () => {
    const piotrUser = {
      ownerId: "owner-piotr",
      provider: "google" as const,
      providerSub: "sub-piotr",
      email: "piotr@example.com",
      name: "Piotr",
      boundAt: "2026-12-30T09:00:00.000Z",
    };

    // Self-share by friendOwnerId -> SelfShareError (400)
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-piotr",
      }),
    ).rejects.toThrow(SelfShareError);

    // Non-friend by friendOwnerId -> ForbiddenShareError (403)
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-anna",
      }),
    ).rejects.toThrow(ForbiddenShareError);

    // Pending friendship (not yet accepted) -> still ForbiddenShareError (403)
    const friendInviteAnna = await inviteFriendByEmail(client, piotrUser, "anna@example.com");
    expect(friendInviteAnna.status).toBe("invited");
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-anna",
      }),
    ).rejects.toThrow(ForbiddenShareError);

    // Anna accepts friendship -> active friend
    await respondToFriendInvite(client, "owner-anna", friendInviteAnna.invite!.friendshipId, "accept");

    // Inviting active friend Anna by friendOwnerId succeeds and reveals memberOwnerId + memberName while pending
    const t0 = "2026-12-30T10:00:00.000Z";
    const invited = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      friendOwnerId: "owner-anna",
      nowIso: t0,
    });
    expect(invited.ok).toBe(true);
    expect(invited.status).toBe("invited");
    expect(invited.member?.status).toBe("pending");
    expect(invited.member?.memberOwnerId).toBe("owner-anna");
    expect(invited.member?.memberName).toBe("Anna");
    expect(invited.member?.memberEmailMasked).toBe("a•••@example.com");
    expect(invited.member?.acceptedAt).toBeUndefined();

    // Non-friend Marek invited by email STILL omits memberOwnerId and memberName while pending
    const marekEmailInvite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "marek@example.com",
      nowIso: "2026-12-30T10:01:00.000Z",
    });
    expect(marekEmailInvite.status).toBe("invited");
    expect(marekEmailInvite.member?.memberOwnerId).toBeUndefined();
    expect(marekEmailInvite.member?.memberName).toBeUndefined();

    // listSharedShoppingListsForUser reveals Anna's pending identity but omits Marek's
    const listed = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(listed.ownedMembers).toHaveLength(2);
    const annaMember = listed.ownedMembers.find((m) => m.shareId === invited.member?.shareId);
    const marekMember = listed.ownedMembers.find((m) => m.shareId === marekEmailInvite.member?.shareId);
    expect(annaMember?.status).toBe("pending");
    expect(annaMember?.memberOwnerId).toBe("owner-anna");
    expect(annaMember?.memberName).toBe("Anna");
    expect(marekMember?.status).toBe("pending");
    expect(marekMember?.memberOwnerId).toBeUndefined();
    expect(marekMember?.memberName).toBeUndefined();

    // Re-inviting active friend Anna returns already-shared with memberOwnerId and memberName
    const already = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      friendOwnerId: "owner-anna",
    });
    expect(already.status).toBe("already-shared");
    expect(already.member?.shareId).toBe(invited.member?.shareId);
    expect(already.member?.memberOwnerId).toBe("owner-anna");
    expect(already.member?.memberName).toBe("Anna");

    // Anna declines -> 24h cooldown applies to friendOwnerId invites too
    const t1 = "2026-12-30T10:10:00.000Z";
    await respondToShoppingListInvite(client, {
      shareId: invited.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "decline",
      nowIso: t1,
    });

    const tWithinCooldown = new Date(Date.parse(t1) + INVITE_DECLINE_COOLDOWN_MS - 60_000).toISOString();
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-anna",
        nowIso: tWithinCooldown,
      }),
    ).rejects.toThrow(InviteCooldownError);

    // After cooldown, re-inviting by friendOwnerId succeeds and includes memberOwnerId + memberName
    const tAfterCooldown = new Date(Date.parse(t1) + INVITE_DECLINE_COOLDOWN_MS + 1000).toISOString();
    const reinvited = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      friendOwnerId: "owner-anna",
      nowIso: tAfterCooldown,
    });
    expect(reinvited.status).toBe("invited");
    expect(reinvited.member?.memberOwnerId).toBe("owner-anna");
    expect(reinvited.member?.memberName).toBe("Anna");

    // Deleted friend (tombstoned in deleted_owners while friendship row still exists) -> NotFoundShareError (404)
    await client.execute({
      sql: `INSERT OR REPLACE INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId("owner-anna"), "2026-12-31T12:00:00.000Z"],
    });
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-anna",
      }),
    ).rejects.toThrow(NotFoundShareError);
  });

  it("reveals pending member identity on email invite to active friend, supports recipient-initiated friendships, updates cursor on friendship changes, and returns 404 when identity row is missing", async () => {
    const annaUser = {
      ownerId: "owner-anna",
      provider: "google" as const,
      email: "anna@example.com",
      name: "Anna",
      boundAt: "2026-12-30T09:00:00.000Z",
    };

    // 1. Anna initiates the friendship and Piotr accepts (inviter is the friendship recipient)
    const fr = await inviteFriendByEmail(client, annaUser, "piotr@example.com");
    const friendshipId = fr.invite!.friendshipId;
    await respondToFriendInvite(client, "owner-piotr", friendshipId, "accept");

    // Piotr (recipient of friendship) invites Anna by EMAIL -> pending member includes memberOwnerId & memberName
    const emailInvite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
      nowIso: "2026-12-30T10:00:00.000Z",
    });
    expect(emailInvite.status).toBe("invited");
    expect(emailInvite.member?.memberOwnerId).toBe("owner-anna");
    expect(emailInvite.member?.memberName).toBe("Anna");

    // 2. Listing shows Anna's pending identity and returns a cursor
    const listedAsFriend = await listSharedShoppingListsForUser(client, { ownerId: "owner-piotr" });
    expect(listedAsFriend.ownedMembers[0]?.memberOwnerId).toBe("owner-anna");
    expect(listedAsFriend.ownedMembers[0]?.memberName).toBe("Anna");

    // Removing the friendship changes the cursor and hides the pending member's identity
    await removeFriendship(client, "owner-piotr", friendshipId);
    const listedAfterUnfriend = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-piotr",
      cursor: listedAsFriend.cursor,
    });
    expect(listedAfterUnfriend.unchanged).toBe(false);
    expect(listedAfterUnfriend.cursor).not.toBe(listedAsFriend.cursor);
    expect(listedAfterUnfriend.ownedMembers[0]?.memberOwnerId).toBeUndefined();
    expect(listedAfterUnfriend.ownedMembers[0]?.memberName).toBeUndefined();

    // 3. Re-establish friendship (Anna requests, Piotr accepts), then test friendOwnerId invite when Anna is requester
    const fr2 = await inviteFriendByEmail(client, annaUser, "piotr@example.com");
    await respondToFriendInvite(client, "owner-piotr", fr2.invite!.friendshipId, "accept");

    // Cursor changes again when friendship is restored
    const listedRestored = await listSharedShoppingListsForUser(client, {
      ownerId: "owner-piotr",
      cursor: listedAfterUnfriend.cursor,
    });
    expect(listedRestored.unchanged).toBe(false);
    expect(listedRestored.cursor).not.toBe(listedAfterUnfriend.cursor);
    expect(listedRestored.ownedMembers[0]?.memberOwnerId).toBe("owner-anna");
    expect(listedRestored.ownedMembers[0]?.memberName).toBe("Anna");

    // 4. Missing owner_identities row for an active friend -> NotFoundShareError (404), no stale fallback
    await client.execute({
      sql: `DELETE FROM owner_identities WHERE owner_id = ?`,
      args: ["owner-anna"],
    });
    await expect(
      inviteShoppingListMember(client, {
        ownerId: "owner-piotr",
        ownerName: "Piotr",
        ownerEmail: "piotr@example.com",
        friendOwnerId: "owner-anna",
      }),
    ).rejects.toThrow(NotFoundShareError);
  });
});
