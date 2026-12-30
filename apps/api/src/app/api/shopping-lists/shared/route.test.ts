import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InviteShoppingMemberResponseSchema,
  ListSharedShoppingListsResponseSchema,
  PublishSharedShoppingSnapshotResponseSchema,
  RespondShoppingInviteResponseSchema,
  type SharedShoppingSnapshotPayload,
} from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { inviteFriendByEmail, respondToFriendInvite } from "@/lib/friendsDb";
import { setPushDispatcherForTests, type PushNotificationMessage } from "@/lib/pushDelivery";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb, hashOwnerId } from "@/lib/syncDb";
import { GET as sharedGet, OPTIONS as sharedOptions } from "./route";
import { OPTIONS as membersOptions, POST as membersPost } from "./members/route";
import { DELETE as memberDelete, OPTIONS as memberOptions, PATCH as memberPatch } from "./members/[shareId]/route";
import { OPTIONS as snapshotOptions, PUT as snapshotPut } from "./[ownerId]/snapshot/route";

function makeSnapshot(overrides: Partial<SharedShoppingSnapshotPayload> = {}): SharedShoppingSnapshotPayload {
  return {
    weekKey: "2026-12-28",
    rangeStart: "2026-12-28",
    rangeEnd: "2027-01-03",
    ownerName: "Piotr",
    items: [
      {
        key: "food:skyr",
        foodId: "food:skyr",
        name: "Skyr naturalny",
        aisle: "dairy-eggs",
        requiredGrams: 450,
        requiredLabel: "450 g",
        hasMixedUnknownUnits: false,
        isCooked: false,
        mealCount: 2,
        plannedGrams: 450,
        addedMealGrams: 0,
        addedMealCount: 0,
        mealContributions: [],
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

describe("/api/shopping-lists/shared routes", () => {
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

  it("handles OPTIONS CORS preflight including PATCH", () => {
    expect(
      sharedOptions(new Request("http://localhost:8000/api/shopping-lists/shared", { method: "OPTIONS" })).status,
    ).toBe(204);
    expect(
      membersOptions(new Request("http://localhost:8000/api/shopping-lists/shared/members", { method: "OPTIONS" }))
        .status,
    ).toBe(204);
    const memberPreflight = memberOptions(
      new Request("http://localhost:8000/api/shopping-lists/shared/members/abc", { method: "OPTIONS" }),
    );
    expect(memberPreflight.status).toBe(204);
    expect(memberPreflight.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
    expect(
      snapshotOptions(
        new Request("http://localhost:8000/api/shopping-lists/shared/owner-1/snapshot", { method: "OPTIONS" }),
      ).status,
    ).toBe(204);
  });

  it("returns 401 when unauthenticated or given an invalid bearer token", async () => {
    const getRes = await sharedGet(new Request("http://localhost:8000/api/shopping-lists/shared"));
    expect(getRes.status).toBe(401);
    expect(getRes.headers.get("Cache-Control")).toBe("no-store");

    const badAuthRes = await sharedGet(
      new Request("http://localhost:8000/api/shopping-lists/shared", {
        headers: { Authorization: "Bearer diana_sess_invalid" },
      }),
    );
    expect(badAuthRes.status).toBe(401);

    const inviteRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "anna@example.com" }),
      }),
    );
    expect(inviteRes.status).toBe(401);

    const patchRes = await memberPatch(
      new Request("http://localhost:8000/api/shopping-lists/shared/members/s1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "accept" }),
      }),
      { params: Promise.resolve({ shareId: "s1" }) },
    );
    expect(patchRes.status).toBe(401);

    const delRes = await memberDelete(
      new Request("http://localhost:8000/api/shopping-lists/shared/members/s1", { method: "DELETE" }),
      { params: Promise.resolve({ shareId: "s1" }) },
    );
    expect(delRes.status).toBe(401);

    const snapRes = await snapshotPut(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/snapshot", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          snapshot: makeSnapshot(),
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(snapRes.status).toBe(401);
  });

  it("supports end-to-end invite, accept, publish snapshot (returning merged snapshot), cursor unchanged, decline cooldown, and revoke", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: "owner-anna" },
    );
    const marek = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek" },
      { currentOwnerId: "owner-marek" },
    );

    // Self-share -> 400
    const selfRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "piotr@example.com" }),
      }),
    );
    expect(selfRes.status).toBe(400);

    // Piotr invites Anna -> 200 invited (omits memberOwnerId & memberName while pending)
    const inviteRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "anna@example.com" }),
      }),
    );
    expect(inviteRes.status).toBe(200);
    expect(inviteRes.headers.get("Cache-Control")).toBe("no-store");
    const inviteBody = InviteShoppingMemberResponseSchema.parse(await inviteRes.json());
    expect(inviteBody.status).toBe("invited");
    expect(inviteBody.member?.memberOwnerId).toBeUndefined();
    expect(inviteBody.member?.memberName).toBeUndefined();
    const shareId = inviteBody.member!.shareId;

    // Piotr invites Marek, Marek declines -> immediate re-invite returns 429 with Retry-After
    const marekInviteRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "marek@example.com" }),
      }),
    );
    const marekInviteBody = InviteShoppingMemberResponseSchema.parse(await marekInviteRes.json());
    const marekShareId = marekInviteBody.member!.shareId;

    const marekDeclineRes = await memberPatch(
      new Request(`http://localhost:8000/api/shopping-lists/shared/members/${marekShareId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${marek.sessionToken}`,
        },
        body: JSON.stringify({ action: "decline" }),
      }),
      { params: Promise.resolve({ shareId: marekShareId }) },
    );
    expect(marekDeclineRes.status).toBe(200);

    const marekCooldownRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "marek@example.com" }),
      }),
    );
    expect(marekCooldownRes.status).toBe(429);
    expect(Number(marekCooldownRes.headers.get("Retry-After"))).toBeGreaterThan(0);

    // Anna cannot publish snapshot for Piotr -> 403
    const forbiddenSnap = await snapshotPut(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/snapshot", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          snapshot: makeSnapshot(),
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(forbiddenSnap.status).toBe(403);

    // Piotr publishes snapshot -> 200 rev 1 AND returns server-merged snapshot
    const snapRes = await snapshotPut(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/snapshot", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          snapshot: makeSnapshot(),
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(snapRes.status).toBe(200);
    const snapBody = PublishSharedShoppingSnapshotResponseSchema.parse(await snapRes.json());
    expect(snapBody.rev).toBe(1);
    expect(snapBody.snapshot.items).toHaveLength(1);
    expect(snapBody.snapshot.weekKey).toBe("2026-12-28");

    // Anna accepts invite -> 200 accepted
    const acceptRes = await memberPatch(
      new Request(`http://localhost:8000/api/shopping-lists/shared/members/${shareId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({ action: "accept" }),
      }),
      { params: Promise.resolve({ shareId }) },
    );
    expect(acceptRes.status).toBe(200);
    const acceptBody = RespondShoppingInviteResponseSchema.parse(await acceptRes.json());
    expect(acceptBody.status).toBe("accepted");

    // Anna fetches shared lists while viewing a DIFFERENT weekKey (2027-01-04) -> still sees Piotr's active Week 1 list!
    const listRes = await sharedGet(
      new Request("http://localhost:8000/api/shopping-lists/shared?weekKey=2027-01-04", {
        headers: { Authorization: `Bearer ${anna.sessionToken}` },
      }),
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("Cache-Control")).toBe("no-store");
    const listBody = ListSharedShoppingListsResponseSchema.parse(await listRes.json());
    expect(listBody.unchanged).toBe(false);
    expect(listBody.cursor.length).toBeGreaterThan(0);
    expect(listBody.activeMemberships).toHaveLength(1);
    expect(listBody.lists).toHaveLength(1);
    expect(listBody.lists[0]?.ownerId).toBe("owner-piotr");
    expect(listBody.lists[0]?.weekKey).toBe("2026-12-28");
    expect(listBody.lists[0]?.role).toBe("member");

    // Polling with matching cursor short-circuits with unchanged: true
    const unchangedRes = await sharedGet(
      new Request(
        `http://localhost:8000/api/shopping-lists/shared?cursor=${encodeURIComponent(listBody.cursor)}&weekKey=2027-01-04`,
        {
          headers: { Authorization: `Bearer ${anna.sessionToken}` },
        },
      ),
    );
    expect(unchangedRes.status).toBe(200);
    const unchangedBody = ListSharedShoppingListsResponseSchema.parse(await unchangedRes.json());
    expect(unchangedBody.unchanged).toBe(true);
    expect(unchangedBody.cursor).toBe(listBody.cursor);
    expect(unchangedBody.lists).toHaveLength(0);

    // Invalid weekKey -> 400
    const badWeek = await sharedGet(
      new Request("http://localhost:8000/api/shopping-lists/shared?weekKey=not-a-date", {
        headers: { Authorization: `Bearer ${anna.sessionToken}` },
      }),
    );
    expect(badWeek.status).toBe(400);

    // Piotr revokes Anna -> 200 removed: true
    const revokeRes = await memberDelete(
      new Request(`http://localhost:8000/api/shopping-lists/shared/members/${shareId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ shareId }) },
    );
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ ok: true, removed: true });

    // Anna polling with old cursor MUST receive unchanged: false and empty activeMemberships
    const afterRevokeRes = await sharedGet(
      new Request(
        `http://localhost:8000/api/shopping-lists/shared?cursor=${encodeURIComponent(listBody.cursor)}&weekKey=2027-01-04`,
        {
          headers: { Authorization: `Bearer ${anna.sessionToken}` },
        },
      ),
    );
    expect(afterRevokeRes.status).toBe(200);
    const afterRevokeBody = ListSharedShoppingListsResponseSchema.parse(await afterRevokeRes.json());
    expect(afterRevokeBody.unchanged).toBe(false);
    expect(afterRevokeBody.activeMemberships).toHaveLength(0);
    expect(afterRevokeBody.lists).toHaveLength(0);
  });

  it("enforces per-owner rate limit on POST /api/shopping-lists/shared/members", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );

    // 10 invites from different IPs succeed (per-owner limit = 10 / 15 min)
    for (let i = 0; i < 10; i++) {
      const res = await membersPost(
        new Request("http://localhost:8000/api/shopping-lists/shared/members", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${piotr.sessionToken}`,
            "x-forwarded-for": `10.0.0.${i + 1}`,
          },
          body: JSON.stringify({ email: `friend${i}@example.com` }),
        }),
      );
      expect(res.status).toBe(200);
    }

    // 11th invite from a brand-new IP is still rate limited by ownerId -> 429
    const limited = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
          "x-forwarded-for": "10.0.0.99",
        },
        body: JSON.stringify({ email: "friend11@example.com" }),
      }),
    );
    expect(limited.status).toBe(429);
  });

  it("supports inviting active friends by friendOwnerId, rejects non-friends/self/deleted, and preserves non-friend email privacy", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: "owner-anna" },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-marek", email: "marek@example.com", name: "Marek" },
      { currentOwnerId: "owner-marek" },
    );

    // Invalid body (neither email nor friendOwnerId, or both) -> 400
    const emptyBodyRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({}),
      }),
    );
    expect(emptyBodyRes.status).toBe(400);

    const bothBodyRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "anna@example.com", friendOwnerId: "owner-anna" }),
      }),
    );
    expect(bothBodyRes.status).toBe(400);

    // Self-invite by friendOwnerId -> 400
    const selfFriendRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-piotr" }),
      }),
    );
    expect(selfFriendRes.status).toBe(400);

    // Non-friend by friendOwnerId -> 403
    const nonFriendRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(nonFriendRes.status).toBe(403);

    // Pending friendship -> still 403
    const friendInvite = await inviteFriendByEmail(client, piotr.user, "anna@example.com");
    const pendingFriendRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(pendingFriendRes.status).toBe(403);

    // Accept friendship -> active friend
    await respondToFriendInvite(client, "owner-anna", friendInvite.invite!.friendshipId, "accept");

    // Invite active friend Anna by friendOwnerId -> 200 invited with memberOwnerId & memberName
    const friendShareRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(friendShareRes.status).toBe(200);
    const friendShareBody = InviteShoppingMemberResponseSchema.parse(await friendShareRes.json());
    expect(friendShareBody.status).toBe("invited");
    expect(friendShareBody.member?.status).toBe("pending");
    expect(friendShareBody.member?.memberOwnerId).toBe("owner-anna");
    expect(friendShareBody.member?.memberName).toBe("Anna");

    // Re-inviting Anna -> 200 already-shared with memberOwnerId & memberName
    const alreadyRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(alreadyRes.status).toBe(200);
    const alreadyBody = InviteShoppingMemberResponseSchema.parse(await alreadyRes.json());
    expect(alreadyBody.status).toBe("already-shared");
    expect(alreadyBody.member?.memberOwnerId).toBe("owner-anna");
    expect(alreadyBody.member?.memberName).toBe("Anna");

    // Invite non-friend Marek by email -> 200 invited, still omits memberOwnerId & memberName
    const emailShareRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "marek@example.com" }),
      }),
    );
    expect(emailShareRes.status).toBe(200);
    const emailShareBody = InviteShoppingMemberResponseSchema.parse(await emailShareRes.json());
    expect(emailShareBody.status).toBe("invited");
    expect(emailShareBody.member?.memberOwnerId).toBeUndefined();
    expect(emailShareBody.member?.memberName).toBeUndefined();

    // GET /api/shopping-lists/shared returns memberOwnerId & memberName for Anna, omits them for Marek
    const getRes = await sharedGet(
      new Request("http://localhost:8000/api/shopping-lists/shared", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
    );
    expect(getRes.status).toBe(200);
    const getBody = ListSharedShoppingListsResponseSchema.parse(await getRes.json());
    const annaPending = getBody.ownedMembers.find((m) => m.shareId === friendShareBody.member?.shareId);
    const marekPending = getBody.ownedMembers.find((m) => m.shareId === emailShareBody.member?.shareId);
    expect(annaPending?.memberOwnerId).toBe("owner-anna");
    expect(annaPending?.memberName).toBe("Anna");
    expect(marekPending?.memberOwnerId).toBeUndefined();
    expect(marekPending?.memberName).toBeUndefined();

    // Reset rate limiter so cooldown + deleted tests aren't blocked by per-owner 10/15m limit
    resetRateLimiterForTests();

    // Anna declines -> immediate re-invite by friendOwnerId returns 429
    const declineRes = await memberPatch(
      new Request(`http://localhost:8000/api/shopping-lists/shared/members/${friendShareBody.member!.shareId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({ action: "decline" }),
      }),
      { params: Promise.resolve({ shareId: friendShareBody.member!.shareId }) },
    );
    expect(declineRes.status).toBe(200);

    const cooldownRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(cooldownRes.status).toBe(429);

    // Tombstoned deleted friend -> 404
    await client.execute({
      sql: `INSERT OR REPLACE INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId("owner-anna"), "2026-12-31T12:00:00.000Z"],
    });
    const deletedFriendRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ friendOwnerId: "owner-anna" }),
      }),
    );
    expect(deletedFriendRes.status).toBe(404);
  });

  it("dispatches a best-effort shopping_list_invite push notification and never fails if dispatch throws", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: "owner-anna" },
    );

    const dispatched: Array<{ ownerId: string; message: PushNotificationMessage }> = [];
    setPushDispatcherForTests(
      vi.fn((_client, ownerId: string, message: PushNotificationMessage) => {
        dispatched.push({ ownerId, message });
        throw new Error("simulated push provider failure");
      }),
    );

    const inviteRes = await membersPost(
      new Request("http://localhost:8000/api/shopping-lists/shared/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({ email: "anna@example.com" }),
      }),
    );
    expect(inviteRes.status).toBe(200);
    const inviteBody = InviteShoppingMemberResponseSchema.parse(await inviteRes.json());
    expect(inviteBody.status).toBe("invited");
    await vi.waitFor(() => expect(dispatched).toHaveLength(1));
    expect(dispatched[0]).toEqual({
      ownerId: "owner-anna",
      message: {
        title: "Shared shopping list",
        body: "Piotr shared their shopping list with you",
        data: {
          kind: "shopping_list_invite",
          shareId: inviteBody.member!.shareId,
          ownerId: "owner-piotr",
        },
      },
    });
  });
});
