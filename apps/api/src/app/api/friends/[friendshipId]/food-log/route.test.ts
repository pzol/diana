import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FriendFoodLogResponseSchema } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { inviteFriendByEmail, respondToFriendInvite, updateFriendLogSharing } from "@/lib/friendsDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { applySyncPush, closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { GET as foodLogGet, OPTIONS as foodLogOptions } from "./route";

describe("GET /api/friends/[friendOwnerId]/food-log", () => {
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

  it("handles OPTIONS CORS preflight and rejects unauthenticated requests", async () => {
    expect(
      foodLogOptions(new Request("http://localhost:8000/api/friends/owner-anna/food-log", { method: "OPTIONS" }))
        .status,
    ).toBe(204);

    const res = await foodLogGet(new Request("http://localhost:8000/api/friends/owner-anna/food-log?date=2026-12-30"), {
      params: Promise.resolve({ friendshipId: "owner-anna" }),
    });
    expect(res.status).toBe(401);
  });

  it("validates ?date query parameter and returns sanitized entries only when friend shares log", async () => {
    const { client } = getDefaultSyncDb();
    const piotr = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: "owner-piotr" },
    );
    const anna = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna", email: "anna@example.com", name: "Anna K." },
      { currentOwnerId: "owner-anna" },
    );

    // Invalid date -> 400.
    const badDateRes = await foodLogGet(
      new Request("http://localhost:8000/api/friends/owner-anna/food-log?date=not-a-date", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId: "owner-anna" }) },
    );
    expect(badDateRes.status).toBe(400);

    // Not friends yet -> 403.
    const forbiddenRes = await foodLogGet(
      new Request("http://localhost:8000/api/friends/owner-anna/food-log?date=2026-12-30", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId: "owner-anna" }) },
    );
    expect(forbiddenRes.status).toBe(403);

    // Become friends with Anna sharing her log.
    const inv = await inviteFriendByEmail(client, piotr.user, "anna@example.com", true);
    const friendshipId = inv.invite!.friendshipId;
    await respondToFriendInvite(client, anna.user.ownerId, friendshipId, "accept", true);

    await applySyncPush(client, {
      schemaVersion: 1,
      ownerId: anna.user.ownerId,
      deviceId: "dev-anna",
      platform: "ios",
      records: [
        {
          mutationId: "m1",
          ownerId: anna.user.ownerId,
          entityType: "food_entry",
          recordId: "e-1",
          op: "upsert",
          dateKey: "2026-12-30",
          updatedAt: "2026-12-30T08:30:00.000Z",
          payload: {
            id: "e-1",
            date: "2026-12-30",
            hour: 8,
            status: "eaten",
            foodId: "food-oats",
            name: "Owsianka z borówkami",
            source: "polish-staples",
            servingId: "g",
            servingLabel: "g",
            servingGrams: 1,
            amount: 320,
            totalGrams: 320,
            kcal: 340,
            protein: 14,
            fat: 8,
            carbs: 52,
            fiber: 7,
            loggedAt: "2026-12-30T08:30:00.000Z",
            photoId: "private-photo-123",
          },
        },
      ],
    });

    const okRes = await foodLogGet(
      new Request("http://localhost:8000/api/friends/owner-anna/food-log?date=2026-12-30", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId: "owner-anna" }) },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toBe("no-store");
    const parsed = FriendFoodLogResponseSchema.parse(await okRes.json());
    expect(parsed.friendName).toBe("Anna K.");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]?.name).toBe("Owsianka z borówkami");
    expect(JSON.stringify(parsed)).not.toContain("private-photo-123");

    // Revoking log sharing immediately returns 403.
    await updateFriendLogSharing(client, anna.user.ownerId, friendshipId, false);
    const revokedRes = await foodLogGet(
      new Request("http://localhost:8000/api/friends/owner-anna/food-log?date=2026-12-30", {
        headers: { Authorization: `Bearer ${piotr.sessionToken}` },
      }),
      { params: Promise.resolve({ friendshipId: "owner-anna" }) },
    );
    expect(revokedRes.status).toBe(403);
  });
});
