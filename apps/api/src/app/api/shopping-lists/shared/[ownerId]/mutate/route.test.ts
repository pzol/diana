import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MutateSharedShoppingListResponseSchema, type SharedShoppingSnapshotPayload } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import {
  inviteShoppingListMember,
  publishOwnerShoppingListSnapshot,
  respondToShoppingListInvite,
} from "@/lib/sharedShoppingDb";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { OPTIONS as mutateOptions, POST as mutatePost } from "./route";

function makeSnapshot(): SharedShoppingSnapshotPayload {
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
  };
}

describe("POST /api/shopping-lists/shared/[ownerId]/mutate", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("handles OPTIONS preflight and returns 401 when unauthenticated", async () => {
    expect(
      mutateOptions(
        new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", { method: "OPTIONS" }),
      ).status,
    ).toBe(204);

    const res = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          mutation: {
            type: "set-acquired",
            itemKey: "food:tomatoes",
            grams: 500,
            name: "Pomidory krojone",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("enforces member authorization, range mismatch (409), collaborator mutations, and owner-only reset-checks", async () => {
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
    const stranger = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-stranger", email: "stranger@example.com", name: "Stranger" },
      { currentOwnerId: "owner-stranger" },
    );

    // 404 before snapshot exists (for owner)
    const notFoundRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          mutation: {
            type: "set-acquired",
            itemKey: "food:tomatoes",
            grams: 500,
            name: "Pomidory krojone",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(notFoundRes.status).toBe(404);

    // Publish snapshot and invite Anna (still pending)
    await publishOwnerShoppingListSnapshot(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      weekKey: "2026-12-28",
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeSnapshot(),
    });
    const invite = await inviteShoppingListMember(client, {
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmail: "piotr@example.com",
      targetEmail: "anna@example.com",
    });

    // Stranger gets 403
    const strangerRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${stranger.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          mutation: {
            type: "set-acquired",
            itemKey: "food:tomatoes",
            grams: 500,
            name: "Pomidory krojone",
            updatedAt: "2026-12-30T10:00:00.000Z",
          },
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(strangerRes.status).toBe(403);

    // Anna accepts invite -> stale rangeStart returns 409
    await respondToShoppingListInvite(client, {
      shareId: invite.member!.shareId,
      memberOwnerId: "owner-anna",
      action: "accept",
    });

    const staleRangeRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({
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
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(staleRangeRes.status).toBe(409);

    // Valid check-off -> 200 rev 2
    const annaCheckRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({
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
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(annaCheckRes.status).toBe(200);
    expect(annaCheckRes.headers.get("Cache-Control")).toBe("no-store");
    const annaCheckBody = MutateSharedShoppingListResponseSchema.parse(await annaCheckRes.json());
    expect(annaCheckBody.rev).toBe(2);
    expect(annaCheckBody.snapshot.acquiredByKey["food:tomatoes"]?.checkedByName).toBe("Anna");
    expect(annaCheckBody.activityEvent?.kind).toBe("checked");

    // Anna attempting owner-only reset-checks -> 403
    const annaResetRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${anna.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          mutation: {
            type: "reset-checks",
            updatedAt: "2026-12-30T10:06:00.000Z",
          },
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(annaResetRes.status).toBe(403);

    // Piotr (owner) reset-checks -> 200 rev 3
    const piotrResetRes = await mutatePost(
      new Request("http://localhost:8000/api/shopping-lists/shared/owner-piotr/mutate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${piotr.sessionToken}`,
        },
        body: JSON.stringify({
          weekKey: "2026-12-28",
          rangeStart: "2026-12-28",
          rangeEnd: "2027-01-03",
          mutation: {
            type: "reset-checks",
            updatedAt: "2026-12-30T10:07:00.000Z",
          },
        }),
      }),
      { params: Promise.resolve({ ownerId: "owner-piotr" }) },
    );
    expect(piotrResetRes.status).toBe(200);
    const piotrResetBody = MutateSharedShoppingListResponseSchema.parse(await piotrResetRes.json());
    expect(piotrResetBody.rev).toBe(3);
    expect(Object.keys(piotrResetBody.snapshot.acquiredByKey)).toHaveLength(0);
  });
});
