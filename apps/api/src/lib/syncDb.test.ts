import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, InStatement, Transaction } from "@libsql/client";
import { SYNC_SCHEMA_VERSION, type SyncPushRequest } from "@diana/contracts";
import {
  applySyncPush,
  closeSyncDbForTests,
  createSyncDbClient,
  DeletedOwnerError,
  ensureSyncSchema,
  getSyncStatus,
  hashOwnerId,
  pullSyncRecords,
  verifySyncAuth,
} from "./syncDb";
import { OPTIONS as pushOptions, POST as pushPost } from "@/app/api/sync/push/route";
import { GET as pullGet } from "@/app/api/sync/pull/route";
import { GET as statusGet } from "@/app/api/sync/status/route";

function makePushRequest(
  ownerId: string,
  records: SyncPushRequest["records"],
  overrides?: Partial<Omit<SyncPushRequest, "ownerId" | "records">>,
): SyncPushRequest {
  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    ownerId,
    deviceId: overrides?.deviceId ?? "device-1",
    platform: overrides?.platform ?? "android",
    appVersion: overrides?.appVersion ?? "1.0.0",
    build: overrides?.build ?? 42,
    records,
  };
}

describe("syncDb", () => {
  let client: Client;
  const originalSyncToken = process.env.DIANA_SYNC_TOKEN;
  const originalDbUrl = process.env.DIANA_SYNC_DB_URL;

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
    delete process.env.DIANA_SYNC_TOKEN;
    delete process.env.DIANA_SYNC_DB_URL;
  });

  afterEach(() => {
    client.close();
    closeSyncDbForTests();
    if (originalSyncToken === undefined) {
      delete process.env.DIANA_SYNC_TOKEN;
    } else {
      process.env.DIANA_SYNC_TOKEN = originalSyncToken;
    }
    if (originalDbUrl === undefined) {
      delete process.env.DIANA_SYNC_DB_URL;
    } else {
      process.env.DIANA_SYNC_DB_URL = originalDbUrl;
    }
  });

  it("applies pushes idempotently without creating duplicate rows", async () => {
    const req = makePushRequest("owner-a", [
      {
        mutationId: "mut-1",
        ownerId: "owner-a",
        entityType: "food_entry",
        recordId: "food-1",
        op: "upsert",
        updatedAt: "2026-12-25T08:00:00.000Z",
        dateKey: "2026-12-25",
        payload: { name: "Owsianka", kcal: 350 },
      },
    ]);

    const first = await applySyncPush(client, req);
    expect(first.ok).toBe(true);
    expect(first.applied).toBe(1);
    expect(first.ignoredStale).toBe(0);
    expect(first.ackedMutationIds).toEqual(["mut-1"]);
    expect(first.serverSeq).toBe(1);

    const second = await applySyncPush(client, req);
    expect(second.ok).toBe(true);
    expect(second.applied).toBe(0);
    expect(second.serverSeq).toBe(first.serverSeq);
    expect(second.ignoredStale).toBe(0);
    expect(second.ackedMutationIds).toEqual(["mut-1"]);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a" });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.recordId).toBe("food-1");
    expect(pulled.records[0]?.payload).toEqual({ name: "Owsianka", kcal: 350 });
  });

  it("ignores stale writes without overwriting newer records and still acknowledges mutationId", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-new",
          ownerId: "owner-a",
          entityType: "weight_entry",
          recordId: "w-1",
          op: "upsert",
          updatedAt: "2026-12-25T10:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { weightKg: 75.4 },
        },
      ]),
    );

    const staleRes = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-stale",
          ownerId: "owner-a",
          entityType: "weight_entry",
          recordId: "w-1",
          op: "upsert",
          updatedAt: "2026-12-25T09:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { weightKg: 79.9 },
        },
      ]),
    );

    expect(staleRes.applied).toBe(0);
    expect(staleRes.ignoredStale).toBe(1);
    expect(staleRes.ackedMutationIds).toEqual(["mut-stale"]);
    expect(staleRes.serverSeq).toBe(1);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a" });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.payload).toEqual({ weightKg: 75.4 });
    expect(pulled.records[0]?.clientUpdatedAt).toBe("2026-12-25T10:00:00.000Z");
  });

  it("stores delete tombstones with null payload and blocks stale resurrection", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-1",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "food-del",
          op: "upsert",
          updatedAt: "2026-12-25T08:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Jajecznica", kcal: 420 },
        },
      ]),
    );

    const delRes = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-2",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "food-del",
          op: "delete",
          updatedAt: "2026-12-25T09:00:00.000Z",
          dateKey: "2026-12-25",
        },
      ]),
    );
    expect(delRes.applied).toBe(1);

    // Stale upsert arriving out of order must not resurrect tombstone
    const staleUpsert = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-3",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "food-del",
          op: "upsert",
          updatedAt: "2026-12-25T08:30:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Jajecznica", kcal: 420 },
        },
      ]),
    );
    expect(staleUpsert.applied).toBe(0);
    expect(staleUpsert.ignoredStale).toBe(1);
    expect(staleUpsert.ackedMutationIds).toEqual(["mut-3"]);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-a" });
    expect(pulled.records).toHaveLength(1);
    expect(pulled.records[0]?.op).toBe("delete");
    expect(pulled.records[0]?.payload).toBeNull();
  });

  it("strictly isolates records and status across owners", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "a-1",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "shared-id",
          op: "upsert",
          updatedAt: "2026-12-25T08:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { owner: "A" },
        },
      ]),
    );
    await applySyncPush(
      client,
      makePushRequest("owner-b", [
        {
          mutationId: "b-1",
          ownerId: "owner-b",
          entityType: "food_entry",
          recordId: "shared-id",
          op: "upsert",
          updatedAt: "2026-12-25T08:05:00.000Z",
          dateKey: "2026-12-25",
          payload: { owner: "B" },
        },
        {
          mutationId: "b-2",
          ownerId: "owner-b",
          entityType: "daily_targets",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-25T08:06:00.000Z",
          payload: { kcal: 2400 },
        },
      ]),
    );

    const pullA = await pullSyncRecords(client, { ownerId: "owner-a" });
    const pullB = await pullSyncRecords(client, { ownerId: "owner-b" });

    expect(pullA.records).toHaveLength(1);
    expect(pullA.records[0]?.payload).toEqual({ owner: "A" });
    expect(pullB.records).toHaveLength(2);
    expect(pullB.records.map((r) => r.recordId)).toEqual(["shared-id", "singleton"]);

    const statusA = await getSyncStatus(client, "sqlite", "owner-a");
    expect(statusA.ownerId).toBe("owner-a");
    expect(statusA.totalRecords).toBe(1);
    expect(statusA.countsByType).toEqual({ food_entry: 1 });
    expect(statusA.serverSeq).toBe(1);
    expect(statusA.lastSyncAt).not.toBeNull();

    const statusAll = await getSyncStatus(client, "sqlite");
    expect(statusAll.ownerId).toBeUndefined();
    expect(statusAll.totalRecords).toBe(3);
    expect(statusAll.countsByType).toEqual({ food_entry: 2, daily_targets: 1 });
    expect(statusAll.serverSeq).toBe(3);
  });

  it("reads sync status in a single read batch with and without an owner", async () => {
    const record = (ownerId: string, recordId: string, entityType: "food_entry" | "weight_entry") => ({
      mutationId: `${ownerId}-${recordId}`,
      ownerId,
      entityType,
      recordId,
      op: "upsert" as const,
      updatedAt: "2026-12-25T08:00:00.000Z",
      dateKey: "2026-12-25",
      payload: { recordId },
    });
    await applySyncPush(
      client,
      makePushRequest("owner-a", [record("owner-a", "f-1", "food_entry"), record("owner-a", "w-1", "weight_entry")]),
    );
    await applySyncPush(client, makePushRequest("owner-b", [record("owner-b", "f-1", "food_entry")]));
    // Distinct timestamps prove which owner's devices lastSyncAt was read from.
    await client.execute(
      "UPDATE sync_devices SET last_sync_at = '2026-12-25T09:00:00.000Z' WHERE owner_id = 'owner-a'",
    );
    await client.execute(
      "UPDATE sync_devices SET last_sync_at = '2026-12-25T10:00:00.000Z' WHERE owner_id = 'owner-b'",
    );

    const executeSpy = vi.spyOn(client, "execute");
    const batchSpy = vi.spyOn(client, "batch");
    const expectSingleReadBatch = () => {
      expect(executeSpy).not.toHaveBeenCalled();
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(batchSpy.mock.calls[0]?.[0]).toHaveLength(3);
      expect(batchSpy.mock.calls[0]?.[1]).toBe("read");
      batchSpy.mockClear();
    };

    expect(await getSyncStatus(client, "sqlite", "owner-a")).toStrictEqual({
      ok: true,
      driver: "sqlite",
      ownerId: "owner-a",
      serverSeq: 2,
      totalRecords: 2,
      countsByType: { food_entry: 1, weight_entry: 1 },
      lastSyncAt: "2026-12-25T09:00:00.000Z",
    });
    expectSingleReadBatch();

    expect(await getSyncStatus(client, "sqlite")).toStrictEqual({
      ok: true,
      driver: "sqlite",
      serverSeq: 3,
      totalRecords: 3,
      countsByType: { food_entry: 2, weight_entry: 1 },
      lastSyncAt: "2026-12-25T10:00:00.000Z",
    });
    expectSingleReadBatch();
  });

  it("returns zeroed sync status when the tables are empty", async () => {
    await ensureSyncSchema(client);
    const empty = { ok: true, driver: "sqlite", serverSeq: 0, totalRecords: 0, countsByType: {}, lastSyncAt: null };

    expect(await getSyncStatus(client, "sqlite")).toStrictEqual(empty);
    expect(await getSyncStatus(client, "sqlite", "owner-none")).toStrictEqual({ ...empty, ownerId: "owner-none" });
  });

  it("supports sinceSeq pagination and entityType/dateFrom/dateTo filters", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "m-1",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "f-1",
          op: "upsert",
          updatedAt: "2026-12-20T08:00:00.000Z",
          dateKey: "2026-12-20",
          payload: { day: 20 },
        },
        {
          mutationId: "m-2",
          ownerId: "owner-a",
          entityType: "weight_entry",
          recordId: "w-1",
          op: "upsert",
          updatedAt: "2026-12-22T08:00:00.000Z",
          dateKey: "2026-12-22",
          payload: { weightKg: 74.2 },
        },
        {
          mutationId: "m-3",
          ownerId: "owner-a",
          entityType: "food_entry",
          recordId: "f-2",
          op: "upsert",
          updatedAt: "2026-12-24T08:00:00.000Z",
          dateKey: "2026-12-24",
          payload: { day: 24 },
        },
        {
          mutationId: "m-4",
          ownerId: "owner-a",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-25T08:00:00.000Z",
          payload: { showAllHours: true },
        },
      ]),
    );

    const page1 = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: 0, limit: 2 });
    expect(page1.hasMore).toBe(true);
    expect(page1.records.map((r) => r.recordId)).toEqual(["f-1", "w-1"]);
    expect(page1.serverSeq).toBe(2);

    const page2 = await pullSyncRecords(client, { ownerId: "owner-a", sinceSeq: page1.serverSeq, limit: 2 });
    expect(page2.hasMore).toBe(false);
    expect(page2.records.map((r) => r.recordId)).toEqual(["f-2", "singleton"]);
    expect(page2.serverSeq).toBe(4);

    const foodOnly = await pullSyncRecords(client, { ownerId: "owner-a", entityType: "food_entry" });
    expect(foodOnly.records.map((r) => r.recordId)).toEqual(["f-1", "f-2"]);

    const dateFiltered = await pullSyncRecords(client, {
      ownerId: "owner-a",
      dateFrom: "2026-12-21",
      dateTo: "2026-12-24",
    });
    expect(dateFiltered.records.map((r) => r.recordId)).toEqual(["w-1", "f-2"]);
  });

  it("verifies optional Bearer token authentication with timing-safe comparison", () => {
    const unauthReq = new Request("http://localhost:8000/api/sync/status");
    expect(verifySyncAuth(unauthReq)).toBe(true);

    process.env.DIANA_SYNC_TOKEN = "super-secret-token";
    expect(verifySyncAuth(unauthReq)).toBe(false);

    const wrongReq = new Request("http://localhost:8000/api/sync/status", {
      headers: { Authorization: "Bearer wrong" },
    });
    expect(verifySyncAuth(wrongReq)).toBe(false);

    const malformedReq = new Request("http://localhost:8000/api/sync/status", {
      headers: { Authorization: "Basic super-secret-token" },
    });
    expect(verifySyncAuth(malformedReq)).toBe(false);

    const validReq = new Request("http://localhost:8000/api/sync/status", {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    expect(verifySyncAuth(validReq)).toBe(true);
  });

  it("serves push, pull, status, and OPTIONS route handlers with auth and validation", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    process.env.DIANA_SYNC_TOKEN = "route-secret";
    process.env.DIANA_REQUIRE_AUTH = "true";

    const optRes = pushOptions();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(optRes.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");

    const unauthStatus = await statusGet(new Request("http://localhost:8000/api/sync/status"));
    expect(unauthStatus.status).toBe(401);

    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: "Bearer route-secret",
    };

    const missingOwnerPull = await pullGet(
      new Request("http://localhost:8000/api/sync/pull", { headers: authHeaders }),
    );
    expect(missingOwnerPull.status).toBe(400);

    const badPush = await pushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ schemaVersion: 1, ownerId: "o1", records: [] }),
      }),
    );
    expect(badPush.status).toBe(400);

    const okPush = await pushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(
          makePushRequest("owner-route", [
            {
              mutationId: "r-1",
              ownerId: "owner-route",
              entityType: "food_entry",
              recordId: "food-r1",
              op: "upsert",
              updatedAt: "2026-12-25T11:00:00.000Z",
              dateKey: "2026-12-25",
              payload: { name: "Kefir", kcal: 180 },
            },
          ]),
        ),
      }),
    );
    expect(okPush.status).toBe(200);
    const pushBody = (await okPush.json()) as { applied: number; serverSeq: number };
    expect(pushBody.applied).toBe(1);
    expect(pushBody.serverSeq).toBe(1);

    const okPull = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-route", { headers: authHeaders }),
    );
    expect(okPull.status).toBe(200);
    const pullBody = (await okPull.json()) as { records: Array<{ recordId: string }> };
    expect(pullBody.records).toHaveLength(1);
    expect(pullBody.records[0]?.recordId).toBe("food-r1");

    const okStatus = await statusGet(
      new Request("http://localhost:8000/api/sync/status?ownerId=owner-route", { headers: authHeaders }),
    );
    expect(okStatus.status).toBe(200);
    const statusBody = (await okStatus.json()) as { driver: string; totalRecords: number };
    expect(statusBody.driver).toBe("sqlite");
    expect(statusBody.totalRecords).toBe(1);
    delete process.env.DIANA_REQUIRE_AUTH;
  });

  it("handles intra-batch duplicate keys with LWW, stale rejection, and exact-duplicate idempotency", async () => {
    // Seed an existing record so we verify both DB-backed and in-batch state transitions.
    await applySyncPush(
      client,
      makePushRequest("owner-dup", [
        {
          mutationId: "seed-1",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-seeded",
          op: "upsert",
          updatedAt: "2026-12-25T09:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Seeded", kcal: 200 },
        },
      ]),
    );

    const res = await applySyncPush(
      client,
      makePushRequest("owner-dup", [
        // 1. Newer overwrites older within the same batch
        {
          mutationId: "m-new-1",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-a",
          op: "upsert",
          updatedAt: "2026-12-25T10:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "V1", kcal: 300 },
        },
        {
          mutationId: "m-new-2",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-a",
          op: "upsert",
          updatedAt: "2026-12-25T11:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "V2", kcal: 450 },
        },
        // 2. Older after newer within the same batch is ignored as stale
        {
          mutationId: "m-stale-after-new",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-a",
          op: "upsert",
          updatedAt: "2026-12-25T10:30:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Stale", kcal: 999 },
        },
        // 3. Exact duplicate within the same batch is acknowledged idempotently without bumping serverSeq
        {
          mutationId: "m-exact-dup",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-a",
          op: "upsert",
          updatedAt: "2026-12-25T11:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "V2", kcal: 450 },
        },
        // 4. Seeded key updated then followed by stale mutation in same batch
        {
          mutationId: "m-seeded-update",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-seeded",
          op: "upsert",
          updatedAt: "2026-12-25T12:00:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Seeded V2", kcal: 250 },
        },
        {
          mutationId: "m-seeded-stale",
          ownerId: "owner-dup",
          entityType: "food_entry",
          recordId: "item-seeded",
          op: "upsert",
          updatedAt: "2026-12-25T11:30:00.000Z",
          dateKey: "2026-12-25",
          payload: { name: "Seeded Stale", kcal: 111 },
        },
      ]),
    );

    // Applied: m-new-1 (seq 2), m-new-2 (seq 3), m-seeded-update (seq 4)
    // Ignored stale: m-stale-after-new, m-seeded-stale
    // Exact duplicate: m-exact-dup (acked, neither applied nor ignoredStale)
    expect(res.applied).toBe(3);
    expect(res.ignoredStale).toBe(2);
    expect(res.serverSeq).toBe(4);
    expect(res.ackedMutationIds).toEqual([
      "m-new-1",
      "m-new-2",
      "m-stale-after-new",
      "m-exact-dup",
      "m-seeded-update",
      "m-seeded-stale",
    ]);

    const pulled = await pullSyncRecords(client, { ownerId: "owner-dup" });
    expect(pulled.records).toHaveLength(2);
    const byId = new Map(pulled.records.map((r) => [r.recordId, r]));
    expect(byId.get("item-a")?.payload).toEqual({ name: "V2", kcal: 450 });
    expect(byId.get("item-a")?.serverSeq).toBe(3);
    expect(byId.get("item-seeded")?.payload).toEqual({ name: "Seeded V2", kcal: 250 });
    expect(byId.get("item-seeded")?.serverSeq).toBe(4);
  });

  it("batches pushes into 2 DB round-trips (1 read batch + 1 write batch), incl. multi-chunk prefetch", async () => {
    await ensureSyncSchema(client);

    let txExecuteCalls = 0;
    let txBatchCalls = 0;
    let batchSizes: number[] = [];

    const spiedClient = new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === "transaction") {
          return async (...args: Parameters<Client["transaction"]>) => {
            const tx = await target.transaction(...args);
            return new Proxy(tx, {
              get(txTarget, txProp, txReceiver) {
                if (txProp === "execute") {
                  return (...execArgs: Parameters<Transaction["execute"]>) => {
                    txExecuteCalls += 1;
                    return txTarget.execute(...execArgs);
                  };
                }
                if (txProp === "batch") {
                  return (stmts: Parameters<Transaction["batch"]>[0]) => {
                    txBatchCalls += 1;
                    batchSizes.push(stmts.length);
                    return txTarget.batch(stmts);
                  };
                }
                const val: unknown = Reflect.get(txTarget, txProp, txReceiver);
                return typeof val === "function" ? (val as (...a: unknown[]) => unknown).bind(txTarget) : val;
              },
            });
          };
        }
        const val: unknown = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? (val as (...a: unknown[]) => unknown).bind(target) : val;
      },
    });

    const resetCounters = () => {
      txExecuteCalls = 0;
      txBatchCalls = 0;
      batchSizes = [];
    };

    const makeRecords = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({
        mutationId: `mut-${prefix}-${i}`,
        ownerId: "owner-batch",
        entityType: "food_entry" as const,
        recordId: `${prefix}-${i}`,
        op: "upsert" as const,
        updatedAt: "2026-12-25T10:00:00.000Z",
        dateKey: "2026-12-25",
        payload: { name: `Food ${i}`, kcal: 100 + i },
      }));

    // Warm ensureSyncSchema cache for the proxy wrapper before counting.
    await ensureSyncSchema(spiedClient);

    // 1. 100-record batch: 1 read batch (deleted_owners + sync_meta + 1 prefetch chunk) + 1 write batch (100 upserts + sync_meta + sync_devices)
    const pushRes = await applySyncPush(spiedClient, makePushRequest("owner-batch", makeRecords(100, "food")));
    expect(pushRes.applied).toBe(100);
    expect(pushRes.ignoredStale).toBe(0);
    expect(pushRes.serverSeq).toBe(100);
    expect(txExecuteCalls).toBe(0);
    expect(txBatchCalls).toBe(2);
    expect(batchSizes).toEqual([3, 102]);

    // 2. 250-record batch spans 2 prefetch chunks (200 + 50), still 2 round-trips.
    //    The 100 already-stored records are re-pushed with an older timestamp at positions 150-249, so they
    //    straddle both prefetch chunks; all must be detected as stale via the batched prefetch results.
    resetCounters();
    const staleRecords = makeRecords(100, "food").map((r) => ({ ...r, updatedAt: "2026-12-24T10:00:00.000Z" }));
    const records250 = [...makeRecords(150, "food-more"), ...staleRecords];
    const multiRes = await applySyncPush(spiedClient, makePushRequest("owner-batch", records250));
    expect(multiRes.applied).toBe(150);
    expect(multiRes.ignoredStale).toBe(100);
    expect(multiRes.serverSeq).toBe(250);
    expect(txExecuteCalls).toBe(0);
    expect(txBatchCalls).toBe(2);
    expect(batchSizes).toEqual([4, 152]);

    // 3. Empty batch: read batch holds deleted_owners + sync_meta SELECTs (prefetch skipped) + write batch (sync_devices only)
    resetCounters();
    const emptyRes = await applySyncPush(spiedClient, makePushRequest("owner-batch", []));
    expect(emptyRes.applied).toBe(0);
    expect(emptyRes.serverSeq).toBe(250);
    expect(txExecuteCalls).toBe(0);
    expect(txBatchCalls).toBe(2);
    const [readBatchSize, writeBatchSize] = batchSizes;
    expect(readBatchSize).toBe(2);
    expect(writeBatchSize).toBe(1);
  });

  it("throws DeletedOwnerError and leaves sync_records empty when ownerId is tombstoned in deleted_owners", async () => {
    await ensureSyncSchema(client);
    await client.execute({
      sql: `INSERT INTO deleted_owners (owner_id_hash, deleted_at) VALUES (?, ?)`,
      args: [hashOwnerId("owner-tombstoned"), "2026-12-27T10:00:00.000Z"],
    });

    await expect(
      applySyncPush(
        client,
        makePushRequest("owner-tombstoned", [
          {
            mutationId: "mut-del-1",
            ownerId: "owner-tombstoned",
            entityType: "food_entry",
            recordId: "food-1",
            op: "upsert",
            updatedAt: "2026-12-27T10:05:00.000Z",
            dateKey: "2026-12-27",
            payload: { name: "Owsianka", kcal: 350 },
          },
        ]),
      ),
    ).rejects.toThrow(DeletedOwnerError);

    const records = await client.execute({
      sql: `SELECT * FROM sync_records WHERE owner_id = ?`,
      args: ["owner-tombstoned"],
    });
    expect(records.rows).toHaveLength(0);

    const devices = await client.execute({
      sql: `SELECT * FROM sync_devices WHERE owner_id = ?`,
      args: ["owner-tombstoned"],
    });
    expect(devices.rows).toHaveLength(0);
  });

  it("pushes and pulls recipe records and omits them when excludeEntityTypes includes recipe or syncCaps omits recipe", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-recipe", [
        {
          mutationId: "mut-food-1",
          ownerId: "owner-recipe",
          entityType: "food_entry",
          recordId: "food-1",
          op: "upsert",
          updatedAt: "2026-12-27T10:00:00.000Z",
          dateKey: "2026-12-27",
          payload: { name: "Owsianka", kcal: 350 },
        },
        {
          mutationId: "mut-recipe-1",
          ownerId: "owner-recipe",
          entityType: "recipe",
          recordId: "recipe-neapolitan",
          op: "upsert",
          updatedAt: "2026-12-27T10:01:00.000Z",
          payload: { kind: "bakers", id: "recipe-neapolitan", name: "Neapolitan Pizza" },
        },
        {
          mutationId: "mut-meal-1",
          ownerId: "owner-recipe",
          entityType: "saved_meal",
          recordId: "meal-1",
          op: "upsert",
          updatedAt: "2026-12-27T10:02:00.000Z",
          payload: { name: "Breakfast Bowl" },
        },
      ]),
    );

    // Full pull includes recipe records
    const fullPull = await pullSyncRecords(client, { ownerId: "owner-recipe" });
    expect(fullPull.records.map((r) => `${r.entityType}:${r.recordId}`)).toEqual([
      "food_entry:food-1",
      "recipe:recipe-neapolitan",
      "saved_meal:meal-1",
    ]);
    expect(fullPull.serverSeq).toBe(3);

    // Pull with excludeEntityTypes: ["recipe"] omits recipe while returning food_entry & saved_meal cleanly
    const legacyPull = await pullSyncRecords(client, {
      ownerId: "owner-recipe",
      excludeEntityTypes: ["recipe"],
    });
    expect(legacyPull.records.map((r) => `${r.entityType}:${r.recordId}`)).toEqual([
      "food_entry:food-1",
      "saved_meal:meal-1",
    ]);
    expect(legacyPull.serverSeq).toBe(3);

    // Route handler: without syncCaps=recipe, omits recipe; with syncCaps=recipe or entityType=recipe, includes it
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    const pushRes = await pushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          makePushRequest("owner-caps", [
            {
              mutationId: "c-food-1",
              ownerId: "owner-caps",
              entityType: "food_entry",
              recordId: "food-c1",
              op: "upsert",
              updatedAt: "2026-12-27T10:00:00.000Z",
              dateKey: "2026-12-27",
              payload: { name: "Kefir", kcal: 150 },
            },
            {
              mutationId: "c-recipe-1",
              ownerId: "owner-caps",
              entityType: "recipe",
              recordId: "recipe-c1",
              op: "upsert",
              updatedAt: "2026-12-27T10:01:00.000Z",
              payload: { kind: "standard", id: "recipe-c1", name: "Chili" },
            },
          ]),
        ),
      }),
    );
    expect(pushRes.status).toBe(200);

    const legacyRouteRes = await pullGet(new Request("http://localhost:8000/api/sync/pull?ownerId=owner-caps"));
    expect(legacyRouteRes.status).toBe(200);
    const legacyRouteBody = (await legacyRouteRes.json()) as {
      records: Array<{ entityType: string; recordId: string }>;
    };
    expect(legacyRouteBody.records.map((r) => r.entityType)).toEqual(["food_entry"]);

    const capsRouteRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-caps&syncCaps=recipe"),
    );
    expect(capsRouteRes.status).toBe(200);
    const capsRouteBody = (await capsRouteRes.json()) as {
      records: Array<{ entityType: string; recordId: string }>;
    };
    expect(capsRouteBody.records.map((r) => r.entityType)).toEqual(["food_entry", "recipe"]);

    const explicitRecipeRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-caps&entityType=recipe"),
    );
    expect(explicitRecipeRes.status).toBe(200);
    const explicitRecipeBody = (await explicitRecipeRes.json()) as {
      records: Array<{ entityType: string; recordId: string }>;
    };
    expect(explicitRecipeBody.records.map((r) => r.entityType)).toEqual(["recipe"]);
  });

  it("pushes, pulls, tombstones, and isolates food_photo records across owners", async () => {
    const photoPayloadA = {
      id: "photo-shared-id",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 480,
      height: 360,
      imageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/ownerA==",
      createdAt: "2026-12-29T10:00:00.000Z",
    };
    const photoPayloadB = {
      id: "photo-shared-id",
      date: "2026-12-29",
      mimeType: "image/jpeg",
      width: 320,
      height: 240,
      imageBase64: "/9j/4AAQSkZJRgABAQAAAQABAAD/ownerB==",
      createdAt: "2026-12-29T10:05:00.000Z",
    };

    const pushA = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-photo-a-1",
          ownerId: "owner-a",
          entityType: "food_photo",
          recordId: "photo-shared-id",
          op: "upsert",
          updatedAt: "2026-12-29T10:00:00.000Z",
          dateKey: "2026-12-29",
          payload: photoPayloadA,
        },
      ]),
    );
    expect(pushA.applied).toBe(1);

    const pushB = await applySyncPush(
      client,
      makePushRequest("owner-b", [
        {
          mutationId: "mut-photo-b-1",
          ownerId: "owner-b",
          entityType: "food_photo",
          recordId: "photo-shared-id",
          op: "upsert",
          updatedAt: "2026-12-29T10:05:00.000Z",
          dateKey: "2026-12-29",
          payload: photoPayloadB,
        },
      ]),
    );
    expect(pushB.applied).toBe(1);

    const pullA = await pullSyncRecords(client, { ownerId: "owner-a", entityType: "food_photo" });
    expect(pullA.records).toHaveLength(1);
    expect(pullA.records[0]?.entityType).toBe("food_photo");
    expect(pullA.records[0]?.payload).toEqual(photoPayloadA);

    const pullB = await pullSyncRecords(client, { ownerId: "owner-b", entityType: "food_photo" });
    expect(pullB.records).toHaveLength(1);
    expect(pullB.records[0]?.payload).toEqual(photoPayloadB);

    // Delete owner-a's photo with a tombstone; owner-b's photo remains intact
    const delA = await applySyncPush(
      client,
      makePushRequest("owner-a", [
        {
          mutationId: "mut-photo-a-del",
          ownerId: "owner-a",
          entityType: "food_photo",
          recordId: "photo-shared-id",
          op: "delete",
          updatedAt: "2026-12-29T11:00:00.000Z",
          dateKey: "2026-12-29",
        },
      ]),
    );
    expect(delA.applied).toBe(1);

    const pullAAfterDelete = await pullSyncRecords(client, { ownerId: "owner-a", entityType: "food_photo" });
    expect(pullAAfterDelete.records).toHaveLength(1);
    expect(pullAAfterDelete.records[0]?.op).toBe("delete");
    expect(pullAAfterDelete.records[0]?.payload).toBeNull();

    const pullBAfterADelete = await pullSyncRecords(client, { ownerId: "owner-b", entityType: "food_photo" });
    expect(pullBAfterADelete.records).toHaveLength(1);
    expect(pullBAfterADelete.records[0]?.op).toBe("upsert");
    expect(pullBAfterADelete.records[0]?.payload).toEqual(photoPayloadB);
  });

  it("excludes food_photo from GET /api/sync/pull unless syncCaps=food_photo or entityType=food_photo", async () => {
    process.env.DIANA_SYNC_DB_URL = ":memory:";
    const pushRes = await pushPost(
      new Request("http://localhost:8000/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          makePushRequest("owner-photo-caps", [
            {
              mutationId: "pc-food-1",
              ownerId: "owner-photo-caps",
              entityType: "food_entry",
              recordId: "food-pc1",
              op: "upsert",
              updatedAt: "2026-12-29T10:00:00.000Z",
              dateKey: "2026-12-29",
              payload: { name: "Kefir", kcal: 150 },
            },
            {
              mutationId: "pc-photo-1",
              ownerId: "owner-photo-caps",
              entityType: "food_photo",
              recordId: "photo-pc1",
              op: "upsert",
              updatedAt: "2026-12-29T10:01:00.000Z",
              dateKey: "2026-12-29",
              payload: {
                id: "photo-pc1",
                date: "2026-12-29",
                mimeType: "image/jpeg",
                width: 480,
                height: 360,
                imageBase64: "/9j/4AAQSkZJRg==",
                createdAt: "2026-12-29T10:01:00.000Z",
              },
            },
          ]),
        ),
      }),
    );
    expect(pushRes.status).toBe(200);

    const legacyRes = await pullGet(new Request("http://localhost:8000/api/sync/pull?ownerId=owner-photo-caps"));
    expect(legacyRes.status).toBe(200);
    const legacyBody = (await legacyRes.json()) as { records: Array<{ entityType: string; recordId: string }> };
    expect(legacyBody.records.map((r) => r.entityType)).toEqual(["food_entry"]);

    const capsRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-photo-caps&syncCaps=food_photo"),
    );
    expect(capsRes.status).toBe(200);
    const capsBody = (await capsRes.json()) as { records: Array<{ entityType: string; recordId: string }> };
    expect(capsBody.records.map((r) => r.entityType)).toEqual(["food_entry", "food_photo"]);

    const explicitRes = await pullGet(
      new Request("http://localhost:8000/api/sync/pull?ownerId=owner-photo-caps&entityType=food_photo"),
    );
    expect(explicitRes.status).toBe(200);
    const explicitBody = (await explicitRes.json()) as { records: Array<{ entityType: string; recordId: string }> };
    expect(explicitBody.records.map((r) => r.entityType)).toEqual(["food_photo"]);
  });

  it("preserves existing storeAiFoodPhotos privacy opt-out when older clients push preferences without it", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-privacy", [
        {
          mutationId: "pref-opt-out",
          ownerId: "owner-privacy",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-29T10:00:00.000Z",
          payload: { showAllHours: false, storeAiFoodPhotos: false },
        },
      ]),
    );

    // Older build pushes preferences without storeAiFoodPhotos -> must preserve false
    await applySyncPush(
      client,
      makePushRequest("owner-privacy", [
        {
          mutationId: "pref-legacy-update",
          ownerId: "owner-privacy",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-29T11:00:00.000Z",
          payload: { showAllHours: true },
        },
      ]),
    );

    const afterLegacy = await pullSyncRecords(client, { ownerId: "owner-privacy", entityType: "preferences" });
    expect(afterLegacy.records).toHaveLength(1);
    expect(afterLegacy.records[0]?.payload).toEqual({ showAllHours: true, storeAiFoodPhotos: false });

    // Explicit opt-in updates storeAiFoodPhotos to true
    await applySyncPush(
      client,
      makePushRequest("owner-privacy", [
        {
          mutationId: "pref-explicit-opt-in",
          ownerId: "owner-privacy",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-29T12:00:00.000Z",
          payload: { showAllHours: true, storeAiFoodPhotos: true },
        },
      ]),
    );

    const afterOptIn = await pullSyncRecords(client, { ownerId: "owner-privacy", entityType: "preferences" });
    expect(afterOptIn.records).toHaveLength(1);
    expect(afterOptIn.records[0]?.payload).toEqual({ showAllHours: true, storeAiFoodPhotos: true });
  });

  it("preserves existing logFoodLocation opt-in when older clients push preferences without it", async () => {
    await applySyncPush(
      client,
      makePushRequest("owner-loc-privacy", [
        {
          mutationId: "pref-loc-opt-in",
          ownerId: "owner-loc-privacy",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-31T10:00:00.000Z",
          payload: { showAllHours: true, logFoodLocation: true },
        },
      ]),
    );

    await applySyncPush(
      client,
      makePushRequest("owner-loc-privacy", [
        {
          mutationId: "pref-loc-legacy",
          ownerId: "owner-loc-privacy",
          entityType: "preferences",
          recordId: "singleton",
          op: "upsert",
          updatedAt: "2026-12-31T11:00:00.000Z",
          payload: { showAllHours: false },
        },
      ]),
    );

    const afterLegacy = await pullSyncRecords(client, { ownerId: "owner-loc-privacy", entityType: "preferences" });
    expect(afterLegacy.records).toHaveLength(1);
    expect(afterLegacy.records[0]?.payload).toEqual({ showAllHours: false, logFoodLocation: true });
  });

  it("paginates large food_photo batches across multiple pages under maxBytes without deadlocking", async () => {
    const chunkBase64 = "/9j/" + "A".repeat(400);
    await applySyncPush(
      client,
      makePushRequest(
        "owner-bytes",
        [1, 2, 3, 4].map((n) => ({
          mutationId: `mut-big-photo-${n}`,
          ownerId: "owner-bytes",
          entityType: "food_photo" as const,
          recordId: `photo-${n}`,
          op: "upsert" as const,
          updatedAt: `2026-12-29T10:0${n}:00.000Z`,
          dateKey: "2026-12-29",
          payload: {
            id: `photo-${n}`,
            date: "2026-12-29",
            mimeType: "image/jpeg",
            width: 480,
            height: 360,
            imageBase64: chunkBase64,
            createdAt: `2026-12-29T10:0${n}:00.000Z`,
          },
        })),
      ),
    );

    // Each payload_json is ~550 bytes; maxBytes=1200 fits 2 records per page.
    const pulledIds: string[] = [];
    let sinceSeq = 0;
    let pages = 0;
    for (;;) {
      const page = await pullSyncRecords(client, {
        ownerId: "owner-bytes",
        sinceSeq,
        entityType: "food_photo",
        maxBytes: 1200,
      });
      pages += 1;
      pulledIds.push(...page.records.map((r) => r.recordId));
      sinceSeq = page.serverSeq;
      if (!page.hasMore) break;
    }

    expect(pages).toBe(2);
    expect(pulledIds).toEqual(["photo-1", "photo-2", "photo-3", "photo-4"]);

    // Even when a single record exceeds maxBytes, pull always includes at least the first record and advances.
    const tinyBudgetPage1 = await pullSyncRecords(client, {
      ownerId: "owner-bytes",
      sinceSeq: 0,
      entityType: "food_photo",
      maxBytes: 100,
    });
    expect(tinyBudgetPage1.records.map((r) => r.recordId)).toEqual(["photo-1"]);
    expect(tinyBudgetPage1.hasMore).toBe(true);
    expect(tinyBudgetPage1.serverSeq).toBe(1);
  });

  it("uses a two-step query in pullSyncRecords so payload_json is only fetched for rows fitting in maxBytes", async () => {
    const chunkBase64 = "/9j/" + "B".repeat(400);
    await applySyncPush(
      client,
      makePushRequest(
        "owner-two-step",
        [1, 2, 3, 4].map((n) => ({
          mutationId: `mut-two-step-${n}`,
          ownerId: "owner-two-step",
          entityType: "food_photo" as const,
          recordId: `photo-${n}`,
          op: "upsert" as const,
          updatedAt: `2026-12-29T10:0${n}:00.000Z`,
          dateKey: "2026-12-29",
          payload: {
            id: `photo-${n}`,
            date: "2026-12-29",
            mimeType: "image/jpeg",
            width: 480,
            height: 360,
            imageBase64: chunkBase64,
            createdAt: `2026-12-29T10:0${n}:00.000Z`,
          },
        })),
      ),
    );

    const executed: Array<{ sql: string; args: unknown[]; columns: string[]; rowCount: number }> = [];
    const origExecute = client.execute.bind(client);
    const executeSpy = vi.spyOn(client, "execute").mockImplementation(async (stmt: InStatement) => {
      const res = await origExecute(stmt);
      const sql = typeof stmt === "string" ? stmt : stmt.sql;
      const args = typeof stmt === "string" ? [] : Array.isArray(stmt.args) ? stmt.args : [];
      executed.push({ sql, args, columns: res.columns, rowCount: res.rows.length });
      return res;
    });

    // Page 1: maxBytes=1200 fits 2 of the 4 records (~550 bytes each).
    const page1 = await pullSyncRecords(client, {
      ownerId: "owner-two-step",
      sinceSeq: 0,
      entityType: "food_photo",
      maxBytes: 1200,
    });
    expect(page1.records.map((r) => r.recordId)).toEqual(["photo-1", "photo-2"]);
    expect(page1.hasMore).toBe(true);
    expect(page1.serverSeq).toBe(2);

    expect(executed).toHaveLength(2);
    // First query must only select server_seq and payload_bytes (never raw payload_json).
    expect(executed[0]?.columns).toEqual(["server_seq", "payload_bytes"]);
    expect(executed[0]?.rowCount).toBe(4);
    // Second query fetches full rows only for the 2 rows that fit in maxBytes.
    expect(executed[1]?.columns).toContain("payload_json");
    expect(executed[1]?.rowCount).toBe(2);
    expect(executed[1]?.args.slice(-1)).toEqual([2]);

    // Page 2: drains remaining 2 records.
    executed.length = 0;
    const page2 = await pullSyncRecords(client, {
      ownerId: "owner-two-step",
      sinceSeq: page1.serverSeq,
      entityType: "food_photo",
      maxBytes: 1200,
    });
    expect(page2.records.map((r) => r.recordId)).toEqual(["photo-3", "photo-4"]);
    expect(page2.hasMore).toBe(false);
    expect(page2.serverSeq).toBe(4);
    expect(executed).toHaveLength(2);
    expect(executed[0]?.columns).toEqual(["server_seq", "payload_bytes"]);
    expect(executed[1]?.rowCount).toBe(2);

    // Empty page: skips the second query entirely.
    executed.length = 0;
    const emptyPage = await pullSyncRecords(client, {
      ownerId: "owner-two-step",
      sinceSeq: page2.serverSeq,
      entityType: "food_photo",
      maxBytes: 1200,
    });
    expect(emptyPage.records).toEqual([]);
    expect(emptyPage.hasMore).toBe(false);
    expect(emptyPage.serverSeq).toBe(4);
    expect(executed).toHaveLength(1);
    expect(executed[0]?.columns).toEqual(["server_seq", "payload_bytes"]);

    executeSpy.mockRestore();
  });
});
