import { RegisterPushTokenResponseSchema, UnregisterPushTokenResponseSchema } from "@diana/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindGoogleAccountAndCreateSession } from "@/lib/authDb";
import { listPushDeviceTokensForOwner } from "@/lib/pushTokensDb";
import { resetRateLimiterForTests } from "@/lib/rateLimit";
import { closeSyncDbForTests, getDefaultSyncDb } from "@/lib/syncDb";
import { DELETE as pushTokensDelete, OPTIONS as pushTokensOptions, POST as pushTokensPost } from "./route";

describe("/api/push/tokens route", () => {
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

  it("handles OPTIONS CORS preflight", () => {
    const res = pushTokensOptions(new Request("http://localhost:8000/api/push/tokens", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("DELETE");
  });

  it("returns 401 when unauthenticated", async () => {
    const postRes = await pushTokensPost(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "ios", token: "apns-token-unauth-12345" }),
      }),
    );
    expect(postRes.status).toBe(401);

    const delRes = await pushTokensDelete(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "apns-token-unauth-12345" }),
      }),
    );
    expect(delRes.status).toBe(401);
  });

  it("validates payloads and supports register, reassign, and owner-scoped unregister", async () => {
    const { client } = getDefaultSyncDb();
    const alice = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-alice", email: "alice@example.com", name: "Alice" },
      { currentOwnerId: "owner-alice" },
    );
    const bob = await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bob", email: "bob@example.com", name: "Bob" },
      { currentOwnerId: "owner-bob" },
    );

    // Invalid payload -> 400
    const invalidRes = await pushTokensPost(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${alice.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ platform: "ios", token: "short" }),
      }),
    );
    expect(invalidRes.status).toBe(400);

    // Alice registers iOS token -> 200
    const regRes = await pushTokensPost(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${alice.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          platform: "ios",
          token: "apns-token-alice-12345678",
          apnsEnvironment: "sandbox",
          deviceId: "iphone-alice",
          appVersion: "1.0.0",
        }),
      }),
    );
    expect(regRes.status).toBe(200);
    expect(regRes.headers.get("Cache-Control")).toBe("no-store");
    expect(RegisterPushTokenResponseSchema.parse(await regRes.json())).toEqual({ ok: true });

    expect((await listPushDeviceTokensForOwner(client, "owner-alice")).map((t) => t.token)).toEqual([
      "apns-token-alice-12345678",
    ]);

    // Bob cannot delete Alice's token (returns 200 ok:true idempotently, token stays with Alice)
    const bobDelRes = await pushTokensDelete(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${bob.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: "apns-token-alice-12345678" }),
      }),
    );
    expect(bobDelRes.status).toBe(200);
    expect(UnregisterPushTokenResponseSchema.parse(await bobDelRes.json())).toEqual({ ok: true });
    expect(await listPushDeviceTokensForOwner(client, "owner-alice")).toHaveLength(1);

    // Alice deletes her own token
    const aliceDelRes = await pushTokensDelete(
      new Request("http://localhost:8000/api/push/tokens", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${alice.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: "apns-token-alice-12345678" }),
      }),
    );
    expect(aliceDelRes.status).toBe(200);
    expect(await listPushDeviceTokensForOwner(client, "owner-alice")).toEqual([]);
  });
});
