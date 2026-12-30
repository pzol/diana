import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  SharedShoppingActivityEvent,
  SharedShoppingListEnvelope,
  SharedShoppingSnapshotPayload,
} from "@diana/contracts";
import {
  createSharedShoppingStore,
  deriveSharedSyncStatus,
  SHARED_SHOPPING_STORAGE_KEY,
  summarizePartnerActivity,
  type SharedShoppingAuthContext,
  type SharedShoppingStorageLike,
} from "./sharedShoppingStoreCore";

function makeMemoryStorage(initial?: Record<string, string>): SharedShoppingStorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: async (key: string) => {
      data.delete(key);
    },
  };
}

function makeSnapshot(overrides: Partial<SharedShoppingSnapshotPayload> = {}): SharedShoppingSnapshotPayload {
  return {
    weekKey: "2026-05-04",
    rangeStart: "2026-05-04",
    rangeEnd: "2026-05-10",
    ownerName: "Piotr",
    items: [
      {
        key: "food-tomato:raw",
        foodId: "food-tomato",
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
            title: "Makaron",
            mealCount: 2,
            grams: 500,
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

function makeEnvelope(overrides: Partial<SharedShoppingListEnvelope> = {}): SharedShoppingListEnvelope {
  return {
    ownerId: "owner-piotr",
    ownerName: "Piotr",
    role: "member",
    weekKey: "2026-05-04",
    rangeStart: "2026-05-04",
    rangeEnd: "2026-05-10",
    rev: 1,
    updatedAt: "2026-05-04T10:00:00.000Z",
    snapshot: makeSnapshot(),
    recentActivity: [],
    ...overrides,
  };
}

function makeAuth(
  fetchImpl: typeof fetch,
  overrides: Partial<SharedShoppingAuthContext> = {},
): SharedShoppingAuthContext {
  return {
    apiUrl: "https://sync.example.test",
    bearerToken: "tok-anna",
    currentOwnerId: "owner-anna",
    currentUserName: "Anna",
    fetchImpl,
    ...overrides,
  };
}

describe("deriveSharedSyncStatus", () => {
  it("returns live with green dot only when online, 0 pending, and synced within 60s", () => {
    const nowMs = Date.parse("2026-05-04T10:00:45.000Z");
    const status = deriveSharedSyncStatus({
      lastSyncedAt: "2026-05-04T10:00:00.000Z",
      pendingCount: 0,
      isOffline: false,
      accessRemoved: false,
      nowMs,
    });
    assert.deepEqual(status, {
      kind: "live",
      label: "Live",
      showGreenDot: true,
      pendingCount: 0,
    });
  });

  it("returns stale without green dot when lastSyncedAt is older than 60s", () => {
    const nowMs = Date.parse("2026-05-04T10:12:30.000Z");
    const status = deriveSharedSyncStatus({
      lastSyncedAt: "2026-05-04T10:00:00.000Z",
      pendingCount: 0,
      isOffline: false,
      accessRemoved: false,
      nowMs,
    });
    assert.deepEqual(status, {
      kind: "stale",
      label: "Last synced 12 min ago",
      showGreenDot: false,
      pendingCount: 0,
    });
  });

  it("returns syncing when online with pending changes actively flushing", () => {
    const status = deriveSharedSyncStatus({
      lastSyncedAt: "2026-05-04T10:00:00.000Z",
      pendingCount: 1,
      isOffline: false,
      isFlushing: true,
      accessRemoved: false,
    });
    assert.deepEqual(status, {
      kind: "syncing",
      label: "Syncing…",
      showGreenDot: false,
      pendingCount: 1,
    });
  });

  it("returns offline with pending count when offline or queue non-empty while not flushing", () => {
    const status = deriveSharedSyncStatus({
      lastSyncedAt: "2026-05-04T10:00:00.000Z",
      pendingCount: 3,
      isOffline: true,
      isFlushing: false,
      accessRemoved: false,
      nowMs: Date.parse("2026-05-04T10:00:10.000Z"),
    });
    assert.deepEqual(status, {
      kind: "offline",
      label: "Offline · 3 changes waiting",
      showGreenDot: false,
      pendingCount: 3,
    });
  });

  it("returns access-removed when access was revoked", () => {
    const status = deriveSharedSyncStatus({
      lastSyncedAt: "2026-05-04T10:00:00.000Z",
      pendingCount: 0,
      isOffline: false,
      accessRemoved: true,
    });
    assert.equal(status.kind, "access-removed");
    assert.equal(status.showGreenDot, false);
    assert.equal(status.label, "Access removed");
  });
});

describe("summarizePartnerActivity", () => {
  it("ignores current user's own events and summarizes remote adds + needsMore", () => {
    const events: SharedShoppingActivityEvent[] = [
      {
        id: "e1",
        actorOwnerId: "owner-piotr",
        actorName: "Piotr",
        kind: "added-item",
        itemName: "Skyr",
        createdAt: "2026-05-04T10:01:00.000Z",
      },
      {
        id: "e2",
        actorOwnerId: "owner-anna",
        actorName: "Anna",
        kind: "added-item",
        itemName: "Banany",
        createdAt: "2026-05-04T10:02:00.000Z",
      },
      {
        id: "e3",
        actorOwnerId: "owner-anna",
        actorName: "Anna",
        kind: "added-meal",
        itemName: "Makaron z indykiem",
        needsMore: true,
        createdAt: "2026-05-04T10:03:00.000Z",
      },
    ];

    const summary = summarizePartnerActivity(events, "owner-piotr", "2026-05-04T10:00:00.000Z");
    assert.ok(summary);
    assert.equal(summary.actorName, "Anna");
    assert.equal(summary.addedCount, 2);
    assert.equal(summary.needsMoreCount, 1);
    assert.equal(summary.label, "Anna added 2 items · 1 needs more");

    // Events at or before sinceIso return null.
    assert.equal(summarizePartnerActivity(events, "owner-piotr", "2026-05-04T10:03:00.000Z"), null);
  });
});

describe("sharedShoppingStoreCore", () => {
  it("applies optimistic mutation immediately, queues when offline, and replays FIFO on reconnect", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T10:05:00.000Z",
    });

    // Seed initial list via refresh.
    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-1",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [
            {
              shareId: "share-1",
              ownerId: "owner-piotr",
              ownerName: "Piotr",
              ownerEmailMasked: "p•••@example.com",
              status: "active",
              createdAt: "2026-05-04T09:00:00.000Z",
            },
          ],
          lists: [makeEnvelope()],
        }),
      ),
    );
    assert.equal(store.getSnapshot().cachedListsByOwner["owner-piotr"]?.snapshot?.items[0]?.status, "to-buy");

    // Enqueue two mutations while offline (network throws).
    const offlineAuth = makeAuth(async () => {
      throw new TypeError("Network request failed");
    });

    await store.enqueueAndMutate(offlineAuth, {
      ownerId: "owner-piotr",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      mutation: {
        type: "set-acquired",
        itemKey: "food-tomato:raw",
        grams: 500,
        name: "Pomidory krojone",
        aisle: "produce",
        updatedAt: "2026-05-04T10:05:00.000Z",
      },
    });
    await store.enqueueAndMutate(offlineAuth, {
      ownerId: "owner-piotr",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      mutation: {
        type: "add-manual-item",
        item: {
          id: "m-skyr",
          name: "Skyr",
          aisle: "dairy-eggs",
          checked: false,
          createdAt: "2026-05-04T10:05:01.000Z",
        },
        updatedAt: "2026-05-04T10:05:01.000Z",
      },
    });

    // Optimistically reflected locally & persisted in queue.
    const snapOffline = store.getSnapshot();
    assert.equal(snapOffline.isOffline, true);
    assert.equal(snapOffline.pendingQueue.length, 2);
    assert.equal(snapOffline.cachedListsByOwner["owner-piotr"]?.snapshot?.items[0]?.status, "acquired");
    assert.equal(snapOffline.cachedListsByOwner["owner-piotr"]?.snapshot?.manualItems.length, 1);

    // Reconnect and replay FIFO.
    const replayedTypes: string[] = [];
    let rev = 1;
    const onlineAuth = makeAuth(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { mutation: { type: string } };
      replayedTypes.push(body.mutation.type);
      rev += 1;
      return Response.json({
        ok: true,
        rev,
        updatedAt: "2026-05-04T10:06:00.000Z",
        snapshot: makeSnapshot({
          acquiredByKey: {
            "food-tomato:raw": {
              grams: 500,
              name: "Pomidory krojone",
              checkedByOwnerId: "owner-anna",
              checkedByName: "Anna",
              updatedAt: "2026-05-04T10:05:00.000Z",
            },
          },
          manualItems:
            replayedTypes.length >= 2
              ? [
                  {
                    id: "m-skyr",
                    name: "Skyr",
                    aisle: "dairy-eggs",
                    checked: false,
                    createdAt: "2026-05-04T10:05:01.000Z",
                  },
                ]
              : [],
        }),
      });
    });

    await store.flushPendingQueue(onlineAuth);
    assert.deepEqual(replayedTypes, ["set-acquired", "add-manual-item"]);
    assert.equal(store.getSnapshot().pendingQueue.length, 0);
    assert.equal(store.getSnapshot().isOffline, false);
    assert.equal(store.getSnapshot().isFlushing, false);
    assert.equal(store.getSnapshot().cachedListsByOwner["owner-piotr"]?.rev, 3);
  });

  it("handles opaque cursor unchanged short-circuit and tracks remotely checked keys for anti-jump", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T10:10:00.000Z",
    });

    const piotrMembership = {
      shareId: "share-1",
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmailMasked: "p•••@example.com",
      status: "active" as const,
      createdAt: "2026-05-04T09:00:00.000Z",
    };

    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-v2",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [piotrMembership],
          lists: [makeEnvelope({ rev: 2 })],
        }),
      ),
    );

    // Next refresh passes cursor=cur-v2 and gets unchanged: true with empty arrays (matching real server).
    let capturedUrl = "";
    await store.setSelectedListOwnerId("owner-piotr");
    await store.refresh(
      makeAuth(async (url) => {
        capturedUrl = String(url);
        return Response.json({
          ok: true,
          unchanged: true,
          cursor: "cur-v2",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [],
          lists: [],
        });
      }),
    );
    assert.match(capturedUrl, /cursor=cur-v2/);
    assert.equal(store.getSnapshot().cursor, "cur-v2");
    assert.equal(store.getSnapshot().cachedListsByOwner["owner-piotr"]?.rev, 2);
    assert.equal(store.getSnapshot().activeMemberships.length, 1);
    assert.deepEqual(store.getSnapshot().accessRemovedOwnerIds, []);

    // Next refresh gets rev=3 where Piotr checked off Pomidory krojone remotely.
    const checkedSnap = makeSnapshot({
      items: [
        {
          ...makeSnapshot().items[0]!,
          acquiredGrams: 500,
          status: "acquired",
          checkedByOwnerId: "owner-piotr",
          checkedByName: "Piotr",
        },
      ],
    });
    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-v3",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [piotrMembership],
          lists: [makeEnvelope({ rev: 3, snapshot: checkedSnap })],
        }),
      ),
    );

    assert.deepEqual(store.getSnapshot().remotelyCheckedKeysInPlace, ["food-tomato:raw"]);
    store.flushRemotelyCheckedInPlace();
    assert.deepEqual(store.getSnapshot().remotelyCheckedKeysInPlace, []);
  });

  it("ignores stale rev envelopes so a slow poll never overwrites a newer check-off", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T10:15:00.000Z",
    });

    const piotrMembership = {
      shareId: "share-1",
      ownerId: "owner-piotr",
      ownerName: "Piotr",
      ownerEmailMasked: "p•••@example.com",
      status: "active" as const,
      createdAt: "2026-05-04T09:00:00.000Z",
    };

    const checkedSnap = makeSnapshot({
      items: [
        {
          ...makeSnapshot().items[0]!,
          acquiredGrams: 500,
          status: "acquired",
          checkedByOwnerId: "owner-anna",
          checkedByName: "Anna",
        },
      ],
    });

    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-5",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [piotrMembership],
          lists: [makeEnvelope({ rev: 5, snapshot: checkedSnap })],
        }),
      ),
    );
    assert.equal(store.getSnapshot().cachedListsByOwner["owner-piotr"]?.rev, 5);

    // Incoming stale rev=4 with unchecked item must be ignored.
    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-4",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [piotrMembership],
          lists: [makeEnvelope({ rev: 4, snapshot: makeSnapshot() })],
        }),
      ),
      { force: true },
    );

    const cached = store.getSnapshot().cachedListsByOwner["owner-piotr"];
    assert.equal(cached?.rev, 5);
    assert.equal(cached?.snapshot?.items[0]?.status, "acquired");
  });

  it("derives access-removed from activeMemberships, not from missing unpublished list envelope", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage);
    await store.setSelectedListOwnerId("owner-piotr");

    // Piotr has an active membership, but hasn't published a list envelope yet -> NOT access-removed.
    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-empty",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [
            {
              shareId: "share-1",
              ownerId: "owner-piotr",
              ownerName: "Piotr",
              ownerEmailMasked: "p•••@example.com",
              status: "active",
              createdAt: "2026-05-04T09:00:00.000Z",
            },
          ],
          lists: [],
        }),
      ),
    );
    assert.deepEqual(store.getSnapshot().accessRemovedOwnerIds, []);

    // Once Piotr revokes membership, activeMemberships no longer contains owner-piotr -> access-removed.
    await store.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-revoked",
          ownedMembers: [],
          pendingInvites: [],
          activeMemberships: [],
          lists: [],
        }),
      ),
    );
    assert.deepEqual(store.getSnapshot().accessRemovedOwnerIds, ["owner-piotr"]);
  });

  it("discards late in-flight refresh and publishSnapshot responses after clear() via sessionGeneration", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage);
    await store.hydrate();

    let resolveRefresh!: (res: Response) => void;
    const refreshStarted = new Promise<void>((resolve) => {
      void store.refresh(
        makeAuth(
          () =>
            new Promise<Response>((resolveFetch) => {
              resolveRefresh = resolveFetch;
              resolve();
            }),
        ),
      );
    });

    await refreshStarted;
    await store.clear();

    resolveRefresh(
      Response.json({
        ok: true,
        cursor: "cur-late",
        ownedMembers: [],
        pendingInvites: [],
        activeMemberships: [],
        lists: [makeEnvelope({ rev: 9 })],
      }),
    );
    await new Promise((r) => setTimeout(r, 0));

    assert.deepEqual(store.getSnapshot().cachedListsByOwner, {});
    assert.equal(store.getSnapshot().cursor, null);

    // Also test publishSnapshot returning merged snapshot and caching it.
    const mergedSnap = makeSnapshot({
      manualItems: [
        {
          id: "m-partner",
          name: "Banany",
          aisle: "produce",
          checked: false,
          createdAt: "2026-05-04T10:00:00.000Z",
        },
      ],
    });
    const pubResult = await store.publishSnapshot(
      makeAuth(
        async () =>
          Response.json({
            ok: true,
            rev: 10,
            updatedAt: "2026-05-04T10:20:00.000Z",
            snapshot: mergedSnap,
          }),
        { currentOwnerId: "owner-piotr" },
      ),
      {
        ownerId: "owner-piotr",
        weekKey: "2026-05-04",
        rangeStart: "2026-05-04",
        rangeEnd: "2026-05-10",
        snapshot: makeSnapshot(),
      },
    );
    assert.ok(pubResult);
    assert.equal(pubResult.rev, 10);
    assert.equal(pubResult.snapshot.manualItems.length, 1);
    assert.equal(store.getSnapshot().cachedListsByOwner["owner-piotr"]?.snapshot?.manualItems.length, 1);
  });

  it("persists selectedListOwnerId and marks access-removed on 403", async () => {
    const storage = makeMemoryStorage();
    const store1 = createSharedShoppingStore(storage);
    await store1.setSelectedListOwnerId("owner-piotr");

    const store2 = createSharedShoppingStore(storage);
    await store2.hydrate();
    assert.equal(store2.getSnapshot().selectedListOwnerId, "owner-piotr");

    await store2.refresh(makeAuth(async () => Response.json({ error: "Forbidden" }, { status: 403 })));
    assert.deepEqual(store2.getSnapshot().accessRemovedOwnerIds, ["owner-piotr"]);

    await store2.clear();
    assert.equal(storage.data.has(SHARED_SHOPPING_STORAGE_KEY), false);
    assert.equal(store2.getSnapshot().selectedListOwnerId, null);
  });

  it("persists ownedMembers/pendingInvites/activeMemberships without cursor so cold restart fetches fresh state", async () => {
    const storage = makeMemoryStorage();
    const store1 = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T11:00:00.000Z",
    });

    await store1.refresh(
      makeAuth(async () =>
        Response.json({
          ok: true,
          cursor: "cur-live-1",
          ownedMembers: [
            {
              shareId: "share-owned-1",
              ownerId: "owner-anna",
              memberOwnerId: "owner-bob",
              memberEmailMasked: "b•••@example.com",
              memberName: "Bob",
              status: "active",
              createdAt: "2026-05-04T09:00:00.000Z",
              acceptedAt: "2026-05-04T09:05:00.000Z",
            },
          ],
          pendingInvites: [
            {
              shareId: "share-inv-1",
              ownerId: "owner-claire",
              ownerName: "Claire",
              ownerEmailMasked: "c•••@example.com",
              status: "pending",
              createdAt: "2026-05-04T09:10:00.000Z",
            },
          ],
          activeMemberships: [
            {
              shareId: "share-1",
              ownerId: "owner-piotr",
              ownerName: "Piotr",
              ownerEmailMasked: "p•••@example.com",
              status: "active",
              createdAt: "2026-05-04T09:00:00.000Z",
            },
          ],
          lists: [makeEnvelope({ rev: 2 })],
        }),
      ),
    );
    assert.equal(store1.getSnapshot().cursor, "cur-live-1");

    // Cold restart: new store instance reading the same storage.
    const store2 = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T11:01:00.000Z",
    });
    await store2.hydrate();

    assert.equal(store2.getSnapshot().cursor, null);
    assert.equal(store2.getSnapshot().ownedMembers.length, 1);
    assert.equal(store2.getSnapshot().pendingInvites.length, 1);
    assert.equal(store2.getSnapshot().activeMemberships.length, 1);
    assert.equal(store2.getSnapshot().cachedListsByOwner["owner-piotr"]?.rev, 2);

    // First poll after cold restart must NOT pass a cursor parameter.
    let firstUrl = "";
    await store2.refresh(
      makeAuth(async (url) => {
        firstUrl = String(url);
        return Response.json({
          ok: true,
          cursor: "cur-live-2",
          ownedMembers: store2.getSnapshot().ownedMembers,
          pendingInvites: store2.getSnapshot().pendingInvites,
          activeMemberships: store2.getSnapshot().activeMemberships,
          lists: [makeEnvelope({ rev: 3 })],
        });
      }),
    );
    assert.doesNotMatch(firstUrl, /cursor=/);
    assert.equal(store2.getSnapshot().cursor, "cur-live-2");
    assert.equal(store2.getSnapshot().cachedListsByOwner["owner-piotr"]?.rev, 3);
  });

  it("drops 409 range-mismatch mutations from offline queue, refreshes, and continues flushing subsequent mutations", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage, {
      nowIso: () => "2026-05-04T12:00:00.000Z",
    });

    const offlineAuth = makeAuth(async () => {
      throw new TypeError("Network down");
    });

    // Enqueue a stale-range mutation and a valid mutation while offline.
    await store.enqueueAndMutate(offlineAuth, {
      ownerId: "owner-piotr",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-06",
      mutation: {
        type: "set-acquired",
        itemKey: "food-tomato:raw",
        grams: 500,
        name: "Pomidory krojone",
        aisle: "produce",
        updatedAt: "2026-05-04T12:00:00.000Z",
      },
    });
    await store.enqueueAndMutate(offlineAuth, {
      ownerId: "owner-piotr",
      weekKey: "2026-05-04",
      rangeStart: "2026-05-04",
      rangeEnd: "2026-05-10",
      mutation: {
        type: "add-manual-item",
        item: {
          id: "m-valid",
          name: "Banany",
          aisle: "produce",
          checked: false,
          createdAt: "2026-05-04T12:00:01.000Z",
        },
        updatedAt: "2026-05-04T12:00:01.000Z",
      },
    });
    assert.equal(store.getSnapshot().pendingQueue.length, 2);

    const calls: string[] = [];
    const onlineAuth = makeAuth(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes("/mutate")) {
        const body = JSON.parse(String(init?.body)) as { rangeEnd: string; mutation: { type: string } };
        calls.push(`mutate:${body.mutation.type}:${body.rangeEnd}`);
        if (body.rangeEnd === "2026-05-06") {
          return Response.json({ error: "Range mismatch" }, { status: 409 });
        }
        return Response.json({
          ok: true,
          rev: 4,
          updatedAt: "2026-05-04T12:01:00.000Z",
          snapshot: makeSnapshot({
            manualItems: [
              {
                id: "m-valid",
                name: "Banany",
                aisle: "produce",
                checked: false,
                createdAt: "2026-05-04T12:00:01.000Z",
              },
            ],
          }),
        });
      }
      calls.push("refresh");
      return Response.json({
        ok: true,
        cursor: "cur-4",
        ownedMembers: [],
        pendingInvites: [],
        activeMemberships: [
          {
            shareId: "share-1",
            ownerId: "owner-piotr",
            ownerName: "Piotr",
            ownerEmailMasked: "p•••@example.com",
            status: "active",
            createdAt: "2026-05-04T09:00:00.000Z",
          },
        ],
        lists: [makeEnvelope({ rev: 4 })],
      });
    });

    await store.flushPendingQueue(onlineAuth);
    assert.deepEqual(calls, ["mutate:set-acquired:2026-05-06", "mutate:add-manual-item:2026-05-10", "refresh"]);
    assert.equal(store.getSnapshot().pendingQueue.length, 0);
    assert.equal(store.getSnapshot().isOffline, false);
  });

  it("inviteFriend posts friendOwnerId and upserts the returned member into ownedMembers", async () => {
    const storage = makeMemoryStorage();
    const store = createSharedShoppingStore(storage);

    let capturedBody: unknown;
    const res = await store.inviteFriend(
      makeAuth(async (_url, init) => {
        capturedBody = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        return Response.json({
          ok: true,
          status: "invited",
          member: {
            shareId: "share-friend-1",
            ownerId: "owner-anna",
            memberOwnerId: "owner-marek",
            memberEmailMasked: "m•••@example.com",
            memberName: "Marek",
            status: "pending",
            createdAt: "2026-05-04T12:10:00.000Z",
          },
        });
      }),
      "owner-marek",
    );

    assert.deepEqual(capturedBody, { friendOwnerId: "owner-marek" });
    assert.equal(res.status, "invited");
    assert.equal(store.getSnapshot().ownedMembers.length, 1);
    assert.equal(store.getSnapshot().ownedMembers[0]?.shareId, "share-friend-1");
    assert.equal(store.getSnapshot().ownedMembers[0]?.memberOwnerId, "owner-marek");
    assert.equal(store.getSnapshot().ownedMembers[0]?.memberName, "Marek");

    // Re-inviting the same shareId updates in place without duplicating.
    await store.inviteFriend(
      makeAuth(async () =>
        Response.json({
          ok: true,
          status: "already-shared",
          member: {
            shareId: "share-friend-1",
            ownerId: "owner-anna",
            memberOwnerId: "owner-marek",
            memberEmailMasked: "m•••@example.com",
            memberName: "Marek Z.",
            status: "active",
            createdAt: "2026-05-04T12:10:00.000Z",
            acceptedAt: "2026-05-04T12:15:00.000Z",
          },
        }),
      ),
      "owner-marek",
    );

    assert.equal(store.getSnapshot().ownedMembers.length, 1);
    assert.equal(store.getSnapshot().ownedMembers[0]?.status, "active");
    assert.equal(store.getSnapshot().ownedMembers[0]?.memberName, "Marek Z.");
  });
});
