import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import type { DateKey, SharedShoppingMutation, SharedShoppingSnapshotPayload } from "@diana/contracts";
import { bindGoogleAccountAndCreateSession } from "./authDb";
import {
  applySharedShoppingMutation,
  ensureSharedShoppingSchema,
  ForbiddenShareError,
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
import { createSyncDbClient } from "./syncDb";
import {
  createSharedShoppingStore,
  type SharedShoppingAuthContext,
  type SharedShoppingStorageLike,
} from "../../../mobile/src/store/sharedShoppingStoreCore";
import {
  buildShoppingListViewFromSnapshot,
  serializeSnapshotForPublishDiff,
} from "../../../mobile/src/features/plan/shoppingSheetHelpers";

const OWNER_PIOTR = "owner-piotr-e2e";
const OWNER_ANNA = "owner-anna-e2e";
const WEEK_KEY: DateKey = "2026-12-28";
const RANGE_START: DateKey = "2026-12-28";
const RANGE_END: DateKey = "2027-01-03";

function makeMemoryStorage(): SharedShoppingStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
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

function makeBaseSnapshot(overrides: Partial<SharedShoppingSnapshotPayload> = {}): SharedShoppingSnapshotPayload {
  return {
    weekKey: WEEK_KEY,
    rangeStart: RANGE_START,
    rangeEnd: RANGE_END,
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

type ActorDirectoryEntry = {
  ownerId: string;
  email: string;
  name: string;
};

/**
 * Thin in-process fetch adapter connecting the real mobile sharedShoppingStoreCore
 * directly to the real SQLite-backed sharedShoppingDb functions.
 */
function createInProcessSharedShoppingFetch(
  client: Client,
  actorsByToken: Record<string, ActorDirectoryEntry>,
  nowIsoRef: { current: string },
  onRequest?: (info: { method: string; url: string; ownerId: string }) => void,
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr);
    const method = (init?.method ?? "GET").toUpperCase();
    const authHeader = new Headers(init?.headers).get("authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const actor = actorsByToken[token];
    if (!actor) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    onRequest?.({ method, url: urlStr, ownerId: actor.ownerId });

    const parseBody = (): Record<string, unknown> => {
      if (!init?.body) return {};
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    };

    try {
      // GET /api/shopping-lists/shared
      if (method === "GET" && url.pathname === "/api/shopping-lists/shared") {
        const cursor = url.searchParams.get("cursor") ?? undefined;
        const weekKey = url.searchParams.get("weekKey") ?? undefined;
        const res = await listSharedShoppingListsForUser(client, {
          ownerId: actor.ownerId,
          ...(cursor ? { cursor } : {}),
          ...(weekKey ? { weekKey } : {}),
        });
        return Response.json(res);
      }

      // POST /api/shopping-lists/shared/members
      if (method === "POST" && url.pathname === "/api/shopping-lists/shared/members") {
        const body = parseBody();
        const res = await inviteShoppingListMember(client, {
          ownerId: actor.ownerId,
          ownerEmail: actor.email,
          ownerName: actor.name,
          targetEmail: String(body.email ?? ""),
          nowIso: nowIsoRef.current,
        });
        return Response.json(res);
      }

      // PATCH /api/shopping-lists/shared/members/:shareId
      const memberMatch = /^\/api\/shopping-lists\/shared\/members\/([^/]+)$/.exec(url.pathname);
      if (memberMatch) {
        const shareId = decodeURIComponent(memberMatch[1]!);
        if (method === "PATCH") {
          const body = parseBody();
          const res = await respondToShoppingListInvite(client, {
            shareId,
            memberOwnerId: actor.ownerId,
            action: body.action as "accept" | "decline",
            nowIso: nowIsoRef.current,
          });
          return Response.json(res);
        }
        if (method === "DELETE") {
          const res = await revokeShoppingListMember(client, {
            shareId,
            actorOwnerId: actor.ownerId,
          });
          return Response.json(res);
        }
      }

      // PUT /api/shopping-lists/shared/:ownerId/snapshot
      const snapshotMatch = /^\/api\/shopping-lists\/shared\/([^/]+)\/snapshot$/.exec(url.pathname);
      if (method === "PUT" && snapshotMatch) {
        const targetOwnerId = decodeURIComponent(snapshotMatch[1]!);
        if (targetOwnerId !== actor.ownerId) {
          throw new ForbiddenShareError("Only the owner can publish snapshots");
        }
        const body = parseBody();
        const res = await publishOwnerShoppingListSnapshot(client, {
          ownerId: actor.ownerId,
          ownerName: actor.name,
          weekKey: body.weekKey as DateKey,
          rangeStart: body.rangeStart as DateKey,
          rangeEnd: body.rangeEnd as DateKey,
          snapshot: body.snapshot as SharedShoppingSnapshotPayload,
          nowIso: nowIsoRef.current,
        });
        return Response.json(res);
      }

      // POST /api/shopping-lists/shared/:ownerId/mutate
      const mutateMatch = /^\/api\/shopping-lists\/shared\/([^/]+)\/mutate$/.exec(url.pathname);
      if (method === "POST" && mutateMatch) {
        const listOwnerId = decodeURIComponent(mutateMatch[1]!);
        const body = parseBody();
        const res = await applySharedShoppingMutation(client, {
          listOwnerId,
          actorOwnerId: actor.ownerId,
          actorName: actor.name,
          weekKey: body.weekKey as DateKey,
          rangeStart: body.rangeStart as DateKey,
          rangeEnd: body.rangeEnd as DateKey,
          mutation: body.mutation as SharedShoppingMutation,
          nowIso: nowIsoRef.current,
        });
        return Response.json(res);
      }

      return Response.json({ error: `Unhandled route: ${method} ${url.pathname}` }, { status: 404 });
    } catch (err) {
      if (
        err instanceof SelfShareError ||
        err instanceof ForbiddenShareError ||
        err instanceof NotFoundShareError ||
        err instanceof RangeMismatchShareError ||
        err instanceof PayloadTooLargeShareError ||
        err instanceof InviteCooldownError
      ) {
        return Response.json({ error: err.message }, { status: err.status });
      }
      throw err;
    }
  }) as typeof fetch;
}

describe("Shared Shopping End-to-End (Real SQLite DB <-> Mobile Store)", () => {
  let client: Client;
  const nowIsoRef = { current: "2026-12-30T10:00:00.000Z" };
  const actorsByToken: Record<string, ActorDirectoryEntry> = {
    "tok-piotr": { ownerId: OWNER_PIOTR, email: "piotr@example.com", name: "Piotr" },
    "tok-anna": { ownerId: OWNER_ANNA, email: "anna@example.com", name: "Anna" },
  };

  function makeAuth(token: "tok-piotr" | "tok-anna", fetchImpl: typeof fetch): SharedShoppingAuthContext {
    const actor = actorsByToken[token]!;
    return {
      apiUrl: "https://sync.example.test",
      bearerToken: token,
      currentOwnerId: actor.ownerId,
      currentUserName: actor.name,
      fetchImpl,
    };
  }

  beforeEach(async () => {
    nowIsoRef.current = "2026-12-30T10:00:00.000Z";
    client = createSyncDbClient(":memory:");
    await ensureSharedShoppingSchema(client);
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-piotr-e2e", email: "piotr@example.com", name: "Piotr" },
      { currentOwnerId: OWNER_PIOTR },
    );
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-anna-e2e", email: "anna@example.com", name: "Anna" },
      { currentOwnerId: OWNER_ANNA },
    );

    // Establish active share between Piotr (owner) and Anna (collaborator).
    const inv = await inviteShoppingListMember(client, {
      ownerId: OWNER_PIOTR,
      ownerEmail: "piotr@example.com",
      ownerName: "Piotr",
      targetEmail: "anna@example.com",
      nowIso: "2026-12-30T08:05:00.000Z",
    });
    expect(inv.member?.shareId).toBeTruthy();
    await respondToShoppingListInvite(client, {
      shareId: inv.member!.shareId,
      memberOwnerId: OWNER_ANNA,
      action: "accept",
      nowIso: "2026-12-30T08:06:00.000Z",
    });
  });

  afterEach(() => {
    client.close();
  });

  it("1. keeps memberships and access intact across two consecutive polls (unchanged: true) AND cold restart for both roles", async () => {
    const requests: Array<{ method: string; url: string; ownerId: string }> = [];
    const fetchImpl = createInProcessSharedShoppingFetch(client, actorsByToken, nowIsoRef, (info) =>
      requests.push(info),
    );
    const piotrAuth = makeAuth("tok-piotr", fetchImpl);
    const annaAuth = makeAuth("tok-anna", fetchImpl);

    const piotrStorage = makeMemoryStorage();
    const annaStorage = makeMemoryStorage();
    const piotrStore = createSharedShoppingStore(piotrStorage, { nowIso: () => nowIsoRef.current });
    const annaStore = createSharedShoppingStore(annaStorage, { nowIso: () => nowIsoRef.current });

    // Owner publishes initial snapshot.
    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      snapshot: makeBaseSnapshot(),
    });

    // Owner polls twice (2nd poll returns real server unchanged: true with empty arrays).
    await piotrStore.refresh(piotrAuth);
    expect(piotrStore.getSnapshot().ownedMembers).toHaveLength(1);
    const piotrCursorAfterPoll1 = piotrStore.getSnapshot().cursor;
    expect(piotrCursorAfterPoll1).toBeTruthy();

    await piotrStore.refresh(piotrAuth);
    expect(piotrStore.getSnapshot().ownedMembers).toHaveLength(1);
    expect(piotrStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.rev).toBe(1);
    expect(piotrStore.getSnapshot().accessRemovedOwnerIds).toEqual([]);

    // Collaborator selects owner's list and polls twice (2nd poll returns real server unchanged: true).
    await annaStore.setSelectedListOwnerId(OWNER_PIOTR);
    await annaStore.refresh(annaAuth);
    expect(annaStore.getSnapshot().activeMemberships).toHaveLength(1);
    expect(annaStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.rev).toBe(1);
    expect(annaStore.getSnapshot().accessRemovedOwnerIds).toEqual([]);

    await annaStore.refresh(annaAuth);
    expect(annaStore.getSnapshot().activeMemberships).toHaveLength(1);
    expect(annaStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.rev).toBe(1);
    expect(annaStore.getSnapshot().accessRemovedOwnerIds).toEqual([]);

    // Cold restart both stores from persisted storage.
    const piotrColdStore = createSharedShoppingStore(piotrStorage, { nowIso: () => nowIsoRef.current });
    const annaColdStore = createSharedShoppingStore(annaStorage, { nowIso: () => nowIsoRef.current });
    await piotrColdStore.hydrate();
    await annaColdStore.hydrate();

    // Cursor must NOT be persisted across cold restart, while memberships & lists ARE immediately hydrated.
    expect(piotrColdStore.getSnapshot().cursor).toBeNull();
    expect(piotrColdStore.getSnapshot().ownedMembers).toHaveLength(1);
    expect(annaColdStore.getSnapshot().cursor).toBeNull();
    expect(annaColdStore.getSnapshot().activeMemberships).toHaveLength(1);
    expect(annaColdStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.rev).toBe(1);

    // First poll after cold restart must omit cursor and fetch fresh memberships & lists.
    const reqCountBeforeColdPoll = requests.length;
    await piotrColdStore.refresh(piotrAuth);
    await annaColdStore.refresh(annaAuth);

    const coldPollUrls = requests.slice(reqCountBeforeColdPoll).map((r) => r.url);
    expect(coldPollUrls).toHaveLength(2);
    expect(coldPollUrls[0]).not.toContain("cursor=");
    expect(coldPollUrls[1]).not.toContain("cursor=");
    expect(piotrColdStore.getSnapshot().ownedMembers).toHaveLength(1);
    expect(annaColdStore.getSnapshot().activeMemberships).toHaveLength(1);
    expect(annaColdStore.getSnapshot().accessRemovedOwnerIds).toEqual([]);
  });

  it("2. drops a 409 range-mismatch mutation from offline queue, refreshes, and succeeds on the subsequent valid mutation", async () => {
    const fetchImpl = createInProcessSharedShoppingFetch(client, actorsByToken, nowIsoRef);
    const piotrAuth = makeAuth("tok-piotr", fetchImpl);
    const annaOnlineAuth = makeAuth("tok-anna", fetchImpl);
    const annaOfflineAuth = makeAuth("tok-anna", (async () => {
      throw new TypeError("Network offline");
    }) as typeof fetch);

    const piotrStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });
    const annaStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });

    // Owner publishes initial range Dec 28..Jan 3, then changes range to Dec 30..Jan 3.
    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      snapshot: makeBaseSnapshot({ rangeStart: "2026-12-28", rangeEnd: "2027-01-03" }),
    });
    await annaStore.refresh(annaOnlineAuth);

    nowIsoRef.current = "2026-12-30T10:05:00.000Z";
    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: "2026-12-30",
      rangeEnd: "2027-01-03",
      snapshot: makeBaseSnapshot({ rangeStart: "2026-12-30", rangeEnd: "2027-01-03" }),
    });

    // Collaborator enqueues an old-range mutation (will 409) followed by a valid current-range mutation while offline.
    await annaStore.enqueueAndMutate(annaOfflineAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: "2026-12-28",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 500,
        name: "Pomidory krojone",
        aisle: "produce",
        updatedAt: "2026-12-30T10:06:00.000Z",
      },
    });
    await annaStore.enqueueAndMutate(annaOfflineAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: "2026-12-30",
      rangeEnd: "2027-01-03",
      mutation: {
        type: "add-manual-item",
        item: {
          id: "m-bananas",
          name: "Banany",
          aisle: "produce",
          checked: false,
          createdAt: "2026-12-30T10:06:01.000Z",
        },
        updatedAt: "2026-12-30T10:06:01.000Z",
      },
    });
    expect(annaStore.getSnapshot().pendingQueue).toHaveLength(2);

    // Reconnect and flush: 409 is dropped, valid mutation lands, refresh pulls current range!
    nowIsoRef.current = "2026-12-30T10:07:00.000Z";
    await annaStore.flushPendingQueue(annaOnlineAuth);

    const finalAnna = annaStore.getSnapshot();
    expect(finalAnna.pendingQueue).toHaveLength(0);
    expect(finalAnna.isOffline).toBe(false);
    const cachedEnv = finalAnna.cachedListsByOwner[OWNER_PIOTR];
    expect(cachedEnv?.rangeStart).toBe("2026-12-30");
    expect(cachedEnv?.rangeEnd).toBe("2027-01-03");
    expect(cachedEnv?.snapshot?.manualItems.some((m) => m.id === "m-bananas")).toBe(true);
    // The 409'd mutation was NOT applied on the server.
    expect(cachedEnv?.snapshot?.acquiredByKey["food:tomatoes"]).toBeUndefined();
  });

  it("2b. clears rejected optimistic state when a 409 mutation is dropped inside refresh() even with a matching cursor", async () => {
    const baseFetch = createInProcessSharedShoppingFetch(client, actorsByToken, nowIsoRef);
    let failMutateOnce = true;
    const flakyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/mutate") && failMutateOnce) {
        failMutateOnce = false;
        throw new Error("Simulated transient network drop");
      }
      return baseFetch(input, init);
    };

    const piotrAuth = makeAuth("tok-piotr", baseFetch);
    const annaAuth = makeAuth("tok-anna", flakyFetch);

    const piotrStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });
    const annaStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });

    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      snapshot: makeBaseSnapshot(),
    });
    await annaStore.refresh(annaAuth);

    // 1. Collaborator ticks item while offline (fails once on network error, stays queued & optimistically acquired).
    nowIsoRef.current = "2026-12-30T10:02:00.000Z";
    await annaStore.enqueueAndMutate(annaAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      mutation: {
        type: "set-acquired",
        itemKey: "food:tomatoes",
        grams: 500,
        name: "Pomidory krojone",
        aisle: "produce",
        updatedAt: "2026-12-30T10:02:00.000Z",
      },
    });
    expect(annaStore.getSnapshot().pendingQueue).toHaveLength(1);
    expect(annaStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.snapshot?.items[0]?.status).toBe("acquired");

    // 2. Owner shifts date range on server, and Anna's cursor catches up before the 409 drop happens inside refresh().
    nowIsoRef.current = "2026-12-30T10:03:00.000Z";
    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: "2026-12-30",
      rangeEnd: "2027-01-03",
      snapshot: makeBaseSnapshot({ rangeStart: "2026-12-30", rangeEnd: "2027-01-03" }),
    });

    // Trigger a poll where mutate fails (stays queued) while list succeeds and advances cursor to the new range.
    failMutateOnce = true;
    await annaStore.refresh(annaAuth);
    expect(annaStore.getSnapshot().pendingQueue).toHaveLength(1);
    expect(annaStore.getSnapshot().cachedListsByOwner[OWNER_PIOTR]?.snapshot?.items[0]?.status).toBe("acquired");

    // 3. Next poll via refresh() flushes the queued mutation -> gets real 409 & drops it -> MUST omit cursor!
    nowIsoRef.current = "2026-12-30T10:04:00.000Z";
    await annaStore.refresh(annaAuth);

    const annaAfter = annaStore.getSnapshot();
    expect(annaAfter.pendingQueue).toHaveLength(0);
    expect(annaAfter.cachedListsByOwner[OWNER_PIOTR]?.rangeStart).toBe("2026-12-30");
    // Optimistic rejected check-off MUST be cleared from screen!
    expect(annaAfter.cachedListsByOwner[OWNER_PIOTR]?.snapshot?.items[0]?.status).toBe("to-buy");
    expect(annaAfter.cachedListsByOwner[OWNER_PIOTR]?.snapshot?.acquiredByKey["food:tomatoes"]).toBeUndefined();
  });

  it("3. stabilizes in 1 publish (no endless loop) after collaborator unticks an item and creates a tombstone", async () => {
    const fetchImpl = createInProcessSharedShoppingFetch(client, actorsByToken, nowIsoRef);
    const piotrAuth = makeAuth("tok-piotr", fetchImpl);
    const annaAuth = makeAuth("tok-anna", fetchImpl);

    const piotrStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });
    const annaStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });

    // Owner publishes with food:tomatoes already ticked.
    const initialTickedSnapshot = makeBaseSnapshot({
      items: [
        {
          ...makeBaseSnapshot().items[0]!,
          acquiredGrams: 500,
          status: "acquired",
          checkedByOwnerId: OWNER_PIOTR,
          checkedByName: "Piotr",
        },
      ],
      acquiredByKey: {
        "food:tomatoes": {
          grams: 500,
          name: "Pomidory krojone",
          checkedByOwnerId: OWNER_PIOTR,
          checkedByName: "Piotr",
          updatedAt: "2026-12-30T10:00:00.000Z",
        },
      },
    });

    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      snapshot: initialTickedSnapshot,
    });

    // Collaborator unticks food:tomatoes -> server creates an acquiredDeletedAtByKey tombstone.
    nowIsoRef.current = "2026-12-30T10:05:00.000Z";
    await annaStore.enqueueAndMutate(annaAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      mutation: {
        type: "unacquire",
        itemKey: "food:tomatoes",
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
    });

    // Simulate ShoppingListView's auto-publish + reconcile loop using serializeSnapshotForPublishDiff.
    // Local owner state starts stale (still ticked, without tombstones).
    let localOwnerSnapshot: SharedShoppingSnapshotPayload = initialTickedSnapshot;
    let lastPublishedSig = "";
    let publishCount = 0;

    nowIsoRef.current = "2026-12-30T10:06:00.000Z";
    for (let i = 0; i < 12; i += 1) {
      const outgoingSig = serializeSnapshotForPublishDiff(localOwnerSnapshot);
      if (outgoingSig === lastPublishedSig) {
        break;
      }

      const res = await piotrStore.publishSnapshot(piotrAuth, {
        ownerId: OWNER_PIOTR,
        weekKey: WEEK_KEY,
        rangeStart: RANGE_START,
        rangeEnd: RANGE_END,
        snapshot: localOwnerSnapshot,
      });
      publishCount += 1;
      expect(res).toBeTruthy();

      // Server returns merged snapshot WITH tombstones.
      expect(res!.snapshot.tombstones?.unacquiredAtByKey?.["food:tomatoes"]).toBeTruthy();
      const mergedSig = serializeSnapshotForPublishDiff(res!.snapshot);
      lastPublishedSig = mergedSig;

      // Local store reconciles res.snapshot into local state (which drops server-only tombstones).
      const reconciledLocal: SharedShoppingSnapshotPayload = { ...res!.snapshot };
      delete reconciledLocal.tombstones;
      localOwnerSnapshot = reconciledLocal;
    }

    // Must stabilize in exactly 1 publish, and the untick must be preserved!
    expect(publishCount).toBe(1);
    expect(localOwnerSnapshot.acquiredByKey["food:tomatoes"]).toBeUndefined();
    expect(localOwnerSnapshot.items[0]?.status).toBe("to-buy");
    expect(localOwnerSnapshot.items[0]?.acquiredGrams).toBe(0);
  });

  it("4. preserves per-meal tick (Meal B ticked, Meal A unticked) AND partial remove-added-portion across a stale owner publish", async () => {
    const fetchImpl = createInProcessSharedShoppingFetch(client, actorsByToken, nowIsoRef);
    const piotrAuth = makeAuth("tok-piotr", fetchImpl);
    const annaAuth = makeAuth("tok-anna", fetchImpl);

    const piotrStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });
    const annaStore = createSharedShoppingStore(makeMemoryStorage(), { nowIso: () => nowIsoRef.current });

    const initialSnapshot = makeBaseSnapshot({
      items: [
        {
          key: "food:chicken",
          foodId: "food:chicken",
          name: "Pierś z kurczaka",
          aisle: "meat-fish",
          requiredGrams: 600,
          requiredLabel: "600 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 2,
          plannedGrams: 600,
          addedMealGrams: 0,
          addedMealCount: 0,
          mealContributions: [
            {
              sourceKind: "week-plan",
              sourceId: "meal-a",
              title: "Meal A",
              mealCount: 1,
              grams: 200,
            },
            {
              sourceKind: "week-plan",
              sourceId: "meal-b",
              title: "Meal B",
              mealCount: 1,
              grams: 400,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
        {
          key: "food:tomatoes:raw",
          foodId: "food:tomatoes",
          name: "Pomidory krojone",
          aisle: "produce",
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
              sourceId: "added-pasta",
              title: "Makaron",
              mealCount: 1,
              grams: 400,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
        {
          key: "food:pasta:raw",
          foodId: "food:pasta",
          name: "Makaron pełnoziarnisty",
          aisle: "pantry-dry",
          requiredGrams: 250,
          requiredLabel: "250 g",
          hasMixedUnknownUnits: false,
          isCooked: false,
          mealCount: 1,
          plannedGrams: 0,
          addedMealGrams: 250,
          addedMealCount: 1,
          mealContributions: [
            {
              sourceKind: "added-meal",
              sourceId: "added-pasta",
              title: "Makaron",
              mealCount: 1,
              grams: 250,
            },
          ],
          acquiredGrams: 0,
          status: "to-buy",
        },
      ],
      addedMeals: [
        {
          id: "added-pasta",
          title: "Makaron",
          sourceKind: "recipe",
          sourceId: "rec-pasta",
          multiplierLabel: "1×",
          ingredients: [
            { foodId: "food:tomatoes", name: "Pomidory krojone", aisle: "produce", grams: 400 },
            { foodId: "food:pasta", name: "Makaron pełnoziarnisty", aisle: "pantry-dry", grams: 250 },
          ],
          createdAt: "2026-12-30T09:50:00.000Z",
        },
      ],
    });

    await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      snapshot: initialSnapshot,
    });
    await annaStore.refresh(annaAuth);

    // Collaborator ticks Meal B (400 g of chicken) and removes only tomatoes from added-pasta.
    nowIsoRef.current = "2026-12-30T10:05:00.000Z";
    await annaStore.enqueueAndMutate(annaAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      mutation: {
        type: "set-acquired",
        itemKey: "food:chicken",
        grams: 400,
        name: "Pierś z kurczaka",
        aisle: "meat-fish",
        mealSourceKey: "week-plan:meal-b",
        updatedAt: "2026-12-30T10:05:00.000Z",
      },
    });
    await annaStore.enqueueAndMutate(annaAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      mutation: {
        type: "remove-added-portion",
        itemKey: "food:tomatoes:raw",
        updatedAt: "2026-12-30T10:05:01.000Z",
      },
    });

    // Owner publishes a STALE snapshot (still unticked chicken and both ingredients in added-pasta).
    nowIsoRef.current = "2026-12-30T10:06:00.000Z";
    const pubRes = await piotrStore.publishSnapshot(piotrAuth, {
      ownerId: OWNER_PIOTR,
      weekKey: WEEK_KEY,
      rangeStart: RANGE_START,
      rangeEnd: RANGE_END,
      snapshot: initialSnapshot,
    });
    expect(pubRes).toBeTruthy();

    const merged = pubRes!.snapshot;

    // 1. Meal B stays ticked (400 g), Meal A stays unticked!
    const mealA = merged.mealGroups.find((g) => g.sourceId === "meal-a");
    const mealB = merged.mealGroups.find((g) => g.sourceId === "meal-b");
    expect(mealB?.items.find((i) => i.key === "food:chicken")?.checked).toBe(true);
    expect(mealA?.items.find((i) => i.key === "food:chicken")?.checked).toBe(false);
    expect(merged.acquiredByKey["food:chicken"]?.grams).toBe(400);
    expect(merged.acquiredByKey["food:chicken"]?.acquiredByMealSource?.["week-plan:meal-b"]).toBe(400);

    // 2. Removed ingredient (tomatoes) stays removed from added-pasta while pasta remains!
    const addedPasta = merged.addedMeals.find((m) => m.id === "added-pasta");
    expect(addedPasta?.ingredients.map((i) => i.foodId)).toEqual(["food:pasta"]);
    expect(merged.items.some((i) => i.key === "food:tomatoes:raw")).toBe(false);
    expect(merged.items.some((i) => i.key === "food:pasta:raw")).toBe(true);

    // Also verify collaborator view rendering does not duplicate foldable manual items.
    const view = buildShoppingListViewFromSnapshot({
      snapshot: merged,
      todayDateKey: "2026-12-30",
    });
    expect(view.aisleGroups.flatMap((g) => g.items).some((i) => i.key === "food:tomatoes:raw")).toBe(false);
    expect(view.aisleGroups.flatMap((g) => g.items).some((i) => i.key === "food:pasta:raw")).toBe(true);
  });
});
