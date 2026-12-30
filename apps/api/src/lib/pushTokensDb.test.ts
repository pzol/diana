import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deletePushDeviceToken,
  deletePushDeviceTokensByTokens,
  ensurePushTokensSchema,
  listPushDeviceTokensForOwner,
  MAX_PUSH_TOKENS_PER_OWNER,
  upsertPushDeviceToken,
} from "./pushTokensDb";
import { ensureAuthSchema } from "./authDb";
import { createSyncDbClient, hashOwnerId } from "./syncDb";

describe("pushTokensDb", () => {
  let client: Client;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("ensures schema idempotently and supports upsert, list, and owner-scoped delete", async () => {
    await ensurePushTokensSchema(client);
    await ensurePushTokensSchema(client);

    await upsertPushDeviceToken(
      client,
      "owner-alice",
      {
        platform: "ios",
        token: "apns-token-alice-0001",
        apnsEnvironment: "sandbox",
        deviceId: "iphone-1",
        appVersion: "1.2.3",
      },
      { nowIso: "2026-12-30T10:00:00.000Z" },
    );

    await upsertPushDeviceToken(
      client,
      "owner-alice",
      {
        platform: "android",
        token: "fcm-token-alice-0002",
        deviceId: "pixel-9",
        appVersion: "1.2.3",
      },
      { nowIso: "2026-12-30T11:00:00.000Z" },
    );

    const listed = await listPushDeviceTokensForOwner(client, "owner-alice");
    expect(listed).toHaveLength(2);
    expect(listed[0]?.token).toBe("fcm-token-alice-0002");
    expect(listed[0]?.platform).toBe("android");
    expect(listed[0]?.apnsEnvironment).toBeUndefined();
    expect(listed[1]?.token).toBe("apns-token-alice-0001");
    expect(listed[1]?.platform).toBe("ios");
    expect(listed[1]?.apnsEnvironment).toBe("sandbox");

    // Different owner cannot delete Alice's token
    expect(await deletePushDeviceToken(client, "owner-bob", "apns-token-alice-0001")).toBe(false);
    expect(await listPushDeviceTokensForOwner(client, "owner-alice")).toHaveLength(2);

    // Alice can delete her own token
    expect(await deletePushDeviceToken(client, "owner-alice", "apns-token-alice-0001")).toBe(true);
    expect(await deletePushDeviceToken(client, "owner-alice", "apns-token-alice-0001")).toBe(false);
    const remaining = await listPushDeviceTokensForOwner(client, "owner-alice");
    expect(remaining.map((t) => t.token)).toEqual(["fcm-token-alice-0002"]);
  });

  it("reassigns an existing token to a new owner when a shared device switches accounts", async () => {
    await upsertPushDeviceToken(
      client,
      "owner-alice",
      {
        platform: "ios",
        token: "shared-device-token-12345",
        apnsEnvironment: "production",
        deviceId: "shared-ipad",
      },
      { nowIso: "2026-12-30T09:00:00.000Z" },
    );

    await upsertPushDeviceToken(
      client,
      "owner-bob",
      {
        platform: "ios",
        token: "shared-device-token-12345",
        apnsEnvironment: "sandbox",
        deviceId: "shared-ipad",
        appVersion: "2.0.0",
      },
      { nowIso: "2026-12-30T10:00:00.000Z" },
    );

    expect(await listPushDeviceTokensForOwner(client, "owner-alice")).toHaveLength(0);
    const bobTokens = await listPushDeviceTokensForOwner(client, "owner-bob");
    expect(bobTokens).toHaveLength(1);
    expect(bobTokens[0]?.ownerId).toBe("owner-bob");
    expect(bobTokens[0]?.apnsEnvironment).toBe("sandbox");
    expect(bobTokens[0]?.appVersion).toBe("2.0.0");
  });

  it("caps each owner to the 20 most recently updated tokens", async () => {
    const baseMs = Date.parse("2026-12-30T00:00:00.000Z");
    for (let i = 1; i <= MAX_PUSH_TOKENS_PER_OWNER + 5; i++) {
      const padded = String(i).padStart(2, "0");
      await upsertPushDeviceToken(
        client,
        "owner-alice",
        {
          platform: "android",
          token: `android-device-token-${padded}-xxxx`,
        },
        { nowIso: new Date(baseMs + i * 1000).toISOString() },
      );
    }

    const tokens = await listPushDeviceTokensForOwner(client, "owner-alice");
    expect(tokens).toHaveLength(MAX_PUSH_TOKENS_PER_OWNER);
    expect(tokens[0]?.token).toBe("android-device-token-25-xxxx");
    expect(tokens[tokens.length - 1]?.token).toBe("android-device-token-06-xxxx");
  });

  it("bulk-deletes invalid tokens via deletePushDeviceTokensByTokens", async () => {
    await upsertPushDeviceToken(client, "owner-alice", { platform: "ios", token: "ios-token-invalid-0001" });
    await upsertPushDeviceToken(client, "owner-alice", { platform: "android", token: "fcm-token-valid-0002" });
    await upsertPushDeviceToken(client, "owner-bob", { platform: "ios", token: "ios-token-invalid-0003" });

    expect(await deletePushDeviceTokensByTokens(client, [])).toBe(0);
    const removed = await deletePushDeviceTokensByTokens(client, [
      "ios-token-invalid-0001",
      "ios-token-invalid-0003",
      "ios-token-invalid-0001",
    ]);
    expect(removed).toBe(2);

    expect((await listPushDeviceTokensForOwner(client, "owner-alice")).map((t) => t.token)).toEqual([
      "fcm-token-valid-0002",
    ]);
    expect(await listPushDeviceTokensForOwner(client, "owner-bob")).toEqual([]);
  });

  it("skips inserting tokens for a tombstoned deleted owner", async () => {
    await ensureAuthSchema(client);
    await client.execute({
      sql: `INSERT INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId("owner-deleted"), "2026-12-30T10:00:00.000Z"],
    });

    await upsertPushDeviceToken(client, "owner-deleted", {
      platform: "ios",
      token: "ios-token-deleted-owner-0001",
      apnsEnvironment: "production",
    });

    expect(await listPushDeviceTokensForOwner(client, "owner-deleted")).toEqual([]);
  });
});
