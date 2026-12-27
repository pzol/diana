import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DeleteAccountResponseSchema, SYNC_SCHEMA_VERSION } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { setGoogleTokenVerifierForTests } from "@/lib/googleAuth";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { createSharedMeal } from "@/lib/shareDb";
import { closeSyncDbForTests, getDefaultSyncDb, applySyncPush } from "@/lib/syncDb";
import { DELETE as accountDelete, OPTIONS as accountOptions } from "./route";
import { POST as googlePost } from "../google/route";
import { GET as meGet } from "../me/route";
import { GET as syncPullGet } from "../../sync/pull/route";
import { POST as syncPushPost } from "../../sync/push/route";

describe("DELETE /api/auth/account", () => {
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;

  beforeEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    delete process.env.DIANA_SYNC_TOKEN;
  });

  afterEach(() => {
    closeSyncDbForTests();
    resetRateLimiterForTests();
    setGoogleTokenVerifierForTests(null);
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
  });

  it("handles OPTIONS CORS preflight allowing DELETE", () => {
    const res = accountOptions(new Request("http://localhost:8000/api/auth/account", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("DELETE");
  });

  it("rejects missing, invalid, and admin-only bearer tokens with 401 and Cache-Control: no-store", async () => {
    process.env.DIANA_SYNC_TOKEN = "admin-super-secret";

    const noTokenRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
      }),
    );
    expect(noTokenRes.status).toBe(401);
    expect(noTokenRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await noTokenRes.json()).toEqual({ error: "Unauthorized" });

    const invalidTokenRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { Authorization: "Bearer diana_sess_nonexistent_token" },
      }),
    );
    expect(invalidTokenRes.status).toBe(401);
    expect(invalidTokenRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await invalidTokenRes.json()).toEqual({ error: "Unauthorized" });

    const adminTokenRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { Authorization: "Bearer admin-super-secret" },
      }),
    );
    expect(adminTokenRes.status).toBe(401);
    expect(adminTokenRes.headers.get("Cache-Control")).toBe("no-store");
    expect(await adminTokenRes.json()).toEqual({ error: "Unauthorized" });
  });

  it("deletes the authenticated owner's data, returns a validated response, and invalidates the session", async () => {
    const { client } = getDefaultSyncDb();

    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com", name: "Alice" },
      { currentOwnerId: "owner-alice", deviceId: "alice-phone" },
    );
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com", name: "Bob" },
      { currentOwnerId: "owner-bob", deviceId: "bob-phone" },
    );

    await applySyncPush(client, {
      schemaVersion: SYNC_SCHEMA_VERSION,
      ownerId: "owner-alice",
      deviceId: "alice-phone",
      platform: "ios",
      records: [
        {
          mutationId: "mut-alice-1",
          ownerId: "owner-alice",
          entityType: "food_entry",
          recordId: "food-1",
          op: "upsert",
          updatedAt: "2026-12-27T10:00:00.000Z",
          dateKey: "2026-12-27",
          payload: { name: "Jogurt", kcal: 180 },
        },
      ],
    });
    await createSharedMeal(
      client,
      {
        title: "Jogurt",
        typicalHour: 9,
        items: [
          {
            foodId: "food-jogurt",
            name: "Jogurt",
            source: "polish-staples",
            servingId: "g-150",
            servingLabel: "150 g",
            servingGrams: 150,
            amount: 1,
            totalGrams: 150,
            kcal: 180,
            protein: 12,
            carbs: 10,
            fat: 8,
          },
        ],
      },
      { createdByOwnerId: "owner-alice" },
    );

    const deleteRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );

    expect(deleteRes.status).toBe(200);
    expect(deleteRes.headers.get("Cache-Control")).toBe("no-store");

    const body = DeleteAccountResponseSchema.parse(await deleteRes.json());
    expect(body).toEqual({
      ok: true,
      deletedOwnerId: "owner-alice",
      deleted: {
        syncRecords: 1,
        syncDevices: 1,
        authSessions: 1,
        oauthTokens: 0,
        sharedMeals: 1,
      },
    });

    // Re-using Alice's deleted session returns 401 on DELETE /api/auth/account
    const replayRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(replayRes.status).toBe(401);

    // /api/auth/me reports unauthenticated for Alice's old token
    const meRes = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { authenticated: boolean; user: unknown };
    expect(meBody).toEqual({ authenticated: false, user: null });

    // /api/sync/pull rejects Alice's old token with 401
    const pullRes = await syncPullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-alice", {
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(pullRes.status).toBe(401);

    // Bob's session remains active
    const bobMeRes = await meGet(
      new Request("http://localhost:8000/api/auth/me", {
        headers: { Authorization: `Bearer ${bob.sessionToken}` },
      }),
    );
    const bobMe = (await bobMeRes.json()) as { authenticated: boolean; user: { ownerId: string } | null };
    expect(bobMe.authenticated).toBe(true);
    expect(bobMe.user?.ownerId).toBe("owner-bob");
  });

  it("blocks anonymous sync and owner re-adoption after account deletion", async () => {
    const { client } = getDefaultSyncDb();
    const deletedOwnerId = "owner-deleted-alice";

    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-deleted-alice", email: "alice@example.com", name: "Alice" },
      { currentOwnerId: deletedOwnerId, deviceId: "alice-phone" },
    );

    const deleteRes = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${alice.sessionToken}` },
      }),
    );
    expect(deleteRes.status).toBe(200);

    // Anonymous GET /api/sync/pull against the deleted owner returns 401 (not anonymous 200)
    const anonPullRes = await syncPullGet(new Request(`http://localhost:8000/api/sync/pull?ownerId=${deletedOwnerId}`));
    expect(anonPullRes.status).toBe(401);

    // Anonymous POST /api/sync/push against the deleted owner returns 401 (not anonymous 200)
    const anonPushRes = await syncPushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schemaVersion: SYNC_SCHEMA_VERSION,
          ownerId: deletedOwnerId,
          deviceId: "alice-phone",
          platform: "ios",
          records: [
            {
              mutationId: "mut-post-del-1",
              ownerId: deletedOwnerId,
              entityType: "food_entry",
              recordId: "food-post-del-1",
              op: "upsert",
              updatedAt: "2026-12-27T11:00:00.000Z",
              dateKey: "2026-12-27",
              payload: { name: "Jogurt", kcal: 180 },
            },
          ],
        }),
      }),
    );
    expect(anonPushRes.status).toBe(401);

    // Re-signing in with currentOwnerId set to the deleted owner allocates a brand-new ownerId
    setGoogleTokenVerifierForTests(async () => ({
      sub: "sub-deleted-alice",
      email: "alice@example.com",
      name: "Alice",
    }));

    const reSignInRes = await googlePost(
      new Request("http://localhost:8000/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken: "valid-resignin-token",
          currentOwnerId: deletedOwnerId,
          deviceId: "alice-phone",
          platform: "ios",
        }),
      }),
    );
    expect(reSignInRes.status).toBe(200);
    const reSignInBody = (await reSignInRes.json()) as {
      ok: boolean;
      adoptedExistingOwner: boolean;
      user: { ownerId: string };
    };
    expect(reSignInBody.ok).toBe(true);
    expect(reSignInBody.adoptedExistingOwner).toBe(false);
    expect(reSignInBody.user.ownerId).not.toBe(deletedOwnerId);
    expect(reSignInBody.user.ownerId).toMatch(/^[a-f0-9-]{36}$/);
  });

  it("enforces the auth rate limit bucket", async () => {
    for (let i = 0; i < 20; i++) {
      const res = await accountDelete(
        new Request("http://localhost:8000/api/auth/account", {
          method: "DELETE",
          headers: { "x-forwarded-for": "203.0.113.10" },
        }),
      );
      expect(res.status).toBe(401);
    }

    const rateLimited = await accountDelete(
      new Request("http://localhost:8000/api/auth/account", {
        method: "DELETE",
        headers: { "x-forwarded-for": "203.0.113.10" },
      }),
    );
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.headers.get("Retry-After")).toBeTruthy();
  });
});
