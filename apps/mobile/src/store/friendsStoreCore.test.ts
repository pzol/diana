import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FriendFoodLogEntry, FriendFoodLogResponse, FriendInvite, FriendMember } from "@diana/contracts";
import { FriendsApiError } from "../lib/friendsClient";
import {
  createFriendsStore,
  friendLogCacheKey,
  getViewableFriends,
  type FriendsSessionContext,
  type FriendsStoreClient,
} from "./friendsStoreCore";

function makeFriend(overrides: Partial<FriendMember> = {}): FriendMember {
  return {
    friendshipId: "fr-1",
    friendOwnerId: "owner-anna",
    friendEmailMasked: "a•••@example.com",
    friendName: "Anna K.",
    canViewMyLog: true,
    canViewTheirLog: true,
    createdAt: "2026-12-30T08:00:00.000Z",
    acceptedAt: "2026-12-30T08:05:00.000Z",
    ...overrides,
  };
}

function makeInvite(overrides: Partial<FriendInvite> = {}): FriendInvite {
  return {
    friendshipId: "inv-1",
    direction: "incoming",
    otherEmailMasked: "m•••@example.com",
    otherName: "Marek Z.",
    requesterSharesLog: true,
    createdAt: "2026-12-30T09:00:00.000Z",
    ...overrides,
  };
}

function makeEntry(overrides: Partial<FriendFoodLogEntry> = {}): FriendFoodLogEntry {
  return {
    id: "entry-1",
    date: "2026-12-30",
    hour: 8,
    status: "eaten",
    foodId: "food-skyr",
    name: "Skyr naturalny",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 150,
    totalGrams: 150,
    kcal: 140,
    protein: 18,
    fat: 0.3,
    carbs: 6,
    loggedAt: "2026-12-30T08:10:00.000Z",
    ...overrides,
  };
}

function makeSession(): FriendsSessionContext {
  return {
    apiUrl: "https://sync.example.test",
    bearerToken: "diana_sess_test_token",
  };
}

function makeStubClient(overrides: Partial<FriendsStoreClient> = {}): FriendsStoreClient {
  return {
    listFriends: async () => ({
      ok: true,
      friends: [],
      incomingInvites: [],
      outgoingInvites: [],
    }),
    inviteFriend: async () => ({
      ok: true,
      status: "invited",
    }),
    respondToFriendInvite: async () => ({
      ok: true,
      status: "declined",
    }),
    updateFriendSharing: async (opts) => ({
      ok: true,
      friend: makeFriend({ friendshipId: opts.friendshipId, canViewMyLog: opts.canViewMyLog }),
    }),
    removeFriend: async () => ({ ok: true }),
    getFriendFoodLog: async (opts) => ({
      ok: true,
      friendOwnerId: opts.friendOwnerId,
      friendName: "Anna K.",
      friendEmailMasked: "a•••@example.com",
      date: opts.date,
      entries: [makeEntry({ date: opts.date })],
      fetchedAt: "2026-12-30T10:00:00.000Z",
    }),
    createFriendInviteLink: async (opts) => ({
      ok: true,
      token: "AbCdEfGhIjKlMnOpQrStUvWx",
      deepLinkUrl: "diana://friends/invite/AbCdEfGhIjKlMnOpQrStUvWx",
      shareUrl: "https://sync.example.test/friends/invite/AbCdEfGhIjKlMnOpQrStUvWx",
      expiresAt: "2027-01-06T12:00:00.000Z",
      creatorSharesLog: opts.shareMyLog ?? true,
    }),
    acceptFriendInviteLink: async () => ({
      ok: true,
      status: "accepted",
      friend: makeFriend(),
    }),
    ...overrides,
  };
}

describe("friendsStoreCore", () => {
  it("refreshes friends and exposes viewable friends via selector", async () => {
    const anna = makeFriend({ friendshipId: "fr-anna", friendOwnerId: "owner-anna", canViewTheirLog: true });
    const marek = makeFriend({
      friendshipId: "fr-marek",
      friendOwnerId: "owner-marek",
      friendName: "Marek Z.",
      canViewTheirLog: false,
    });
    const incoming = makeInvite({ friendshipId: "inv-in", direction: "incoming" });
    const outgoing = makeInvite({ friendshipId: "inv-out", direction: "outgoing", otherName: undefined });

    const store = createFriendsStore({
      getSession: makeSession,
      nowMs: () => Date.parse("2026-12-30T10:00:00.000Z"),
      client: makeStubClient({
        listFriends: async () => ({
          ok: true,
          friends: [anna, marek],
          incomingInvites: [incoming],
          outgoingInvites: [outgoing],
        }),
      }),
    });

    await store.refreshFriends();
    const state = store.getSnapshot();
    assert.equal(state.loading, false);
    assert.equal(state.error, null);
    assert.equal(state.lastFetchedAt, "2026-12-30T10:00:00.000Z");
    assert.equal(state.friends.length, 2);
    assert.equal(state.incomingInvites.length, 1);
    assert.equal(state.outgoingInvites.length, 1);

    const viewable = getViewableFriends(state);
    assert.deepEqual(
      viewable.map((f) => f.friendOwnerId),
      ["owner-anna"],
    );
  });

  it("invites a friend, accepts/declines incoming invites, and removes friends including cached logs", async () => {
    const outgoingInvite = makeInvite({ friendshipId: "inv-out-1", direction: "outgoing", otherName: undefined });
    const incomingAccept = makeInvite({ friendshipId: "inv-in-1", direction: "incoming" });
    const incomingDecline = makeInvite({ friendshipId: "inv-in-2", direction: "incoming" });
    const acceptedFriend = makeFriend({ friendshipId: "inv-in-1", friendOwnerId: "owner-marek", friendName: "Marek" });

    const store = createFriendsStore({
      getSession: makeSession,
      client: makeStubClient({
        listFriends: async () => ({
          ok: true,
          friends: [],
          incomingInvites: [incomingAccept, incomingDecline],
          outgoingInvites: [],
        }),
        inviteFriend: async () => ({
          ok: true,
          status: "invited",
          invite: outgoingInvite,
        }),
        respondToFriendInvite: async (opts) =>
          opts.action === "accept"
            ? { ok: true, status: "accepted", friend: acceptedFriend }
            : { ok: true, status: "declined" },
      }),
    });

    await store.refreshFriends();

    const inviteRes = await store.inviteFriend("new@example.com", true);
    assert.equal(inviteRes.status, "invited");
    assert.equal(store.getSnapshot().outgoingInvites.length, 1);

    await store.respondToInvite("inv-in-1", "accept", true);
    assert.equal(store.getSnapshot().friends.length, 1);
    assert.equal(store.getSnapshot().incomingInvites.length, 1);

    await store.respondToInvite("inv-in-2", "decline", false);
    assert.equal(store.getSnapshot().incomingInvites.length, 0);

    await store.fetchFriendFoodLog("owner-marek", "2026-12-30");
    assert.ok(store.getSnapshot().friendLogsByKey[friendLogCacheKey("owner-marek", "2026-12-30")]);

    await store.removeFriend("inv-in-1");
    assert.equal(store.getSnapshot().friends.length, 0);
    assert.equal(store.getSnapshot().friendLogsByKey[friendLogCacheKey("owner-marek", "2026-12-30")], undefined);
  });

  it("optimistically toggles canViewMyLog and rolls back on API error", async () => {
    const anna = makeFriend({ friendshipId: "fr-anna", canViewMyLog: true });
    let shouldFail = false;
    const observedDuringRequest: boolean[] = [];

    const store = createFriendsStore({
      getSession: makeSession,
      client: makeStubClient({
        listFriends: async () => ({
          ok: true,
          friends: [anna],
          incomingInvites: [],
          outgoingInvites: [],
        }),
        updateFriendSharing: async (opts) => {
          const current = store.getSnapshot().friends.find((f) => f.friendshipId === opts.friendshipId);
          if (current) observedDuringRequest.push(current.canViewMyLog);
          if (shouldFail) {
            throw new FriendsApiError(500, "Server error", "Database unavailable");
          }
          return {
            ok: true,
            friend: { ...anna, canViewMyLog: opts.canViewMyLog },
          };
        },
      }),
    });

    await store.refreshFriends();

    // Success path: optimistic value is visible immediately during request.
    await store.toggleShareMyLog("fr-anna", false);
    assert.deepEqual(observedDuringRequest, [false]);
    assert.equal(store.getSnapshot().friends[0]?.canViewMyLog, false);

    // Failure path: optimistic value flips to true, then rolls back to false on rejection.
    shouldFail = true;
    await assert.rejects(() => store.toggleShareMyLog("fr-anna", true), FriendsApiError);
    assert.deepEqual(observedDuringRequest, [false, true]);
    assert.equal(store.getSnapshot().friends[0]?.canViewMyLog, false);
    assert.equal(store.getSnapshot().error, "Database unavailable");
  });

  it("caches friend food logs for 30s TTL unless force is true, and maps 403 to forbidden and network errors to offline", async () => {
    let now = 1_000_000;
    let fetchCount = 0;
    let mode: "ok" | "forbidden" | "offline" = "ok";

    const store = createFriendsStore({
      getSession: makeSession,
      nowMs: () => now,
      client: makeStubClient({
        getFriendFoodLog: async (opts) => {
          fetchCount += 1;
          if (mode === "forbidden") {
            throw new FriendsApiError(403, "Forbidden", "Friend turned off sharing");
          }
          if (mode === "offline") {
            throw new TypeError("Network request failed");
          }
          return {
            ok: true,
            friendOwnerId: opts.friendOwnerId,
            friendName: "Anna K.",
            friendEmailMasked: "a•••@example.com",
            date: opts.date,
            entries: [makeEntry({ id: `entry-${fetchCount}`, date: opts.date })],
            fetchedAt: new Date(now).toISOString(),
          };
        },
      }),
    });

    const first = await store.fetchFriendFoodLog("owner-anna", "2026-12-30");
    assert.equal(first.status, "ready");
    assert.equal(fetchCount, 1);

    // Within 30s TTL -> cache hit, no network call.
    now += 15_000;
    const cached = await store.fetchFriendFoodLog("owner-anna", "2026-12-30");
    assert.equal(cached.status, "ready");
    assert.equal(fetchCount, 1);

    // force: true bypasses TTL.
    const forced = await store.fetchFriendFoodLog("owner-anna", "2026-12-30", { force: true });
    assert.equal(forced.status, "ready");
    assert.equal(fetchCount, 2);
    assert.equal(forced.entries[0]?.id, "entry-2");

    // Past 30s TTL -> refetches; 403 maps to forbidden.
    now += 31_000;
    mode = "forbidden";
    const forbidden = await store.fetchFriendFoodLog("owner-anna", "2026-12-30");
    assert.equal(forbidden.status, "forbidden");
    assert.equal(forbidden.entries.length, 0);
    assert.equal(forbidden.error, "Friend turned off sharing");

    // Network error maps to offline.
    mode = "offline";
    const offline = await store.fetchFriendFoodLog("owner-anna", "2026-12-31");
    assert.equal(offline.status, "offline");
    assert.match(offline.error ?? "", /Network request failed/);
  });

  it("ignores stale in-flight responses after reset() via sessionGeneration guard", async () => {
    let resolveList!: () => void;
    let resolveLog!: () => void;

    const store = createFriendsStore({
      getSession: makeSession,
      client: makeStubClient({
        listFriends: () =>
          new Promise((resolve) => {
            resolveList = () =>
              resolve({
                ok: true,
                friends: [makeFriend()],
                incomingInvites: [makeInvite()],
                outgoingInvites: [],
              });
          }),
        getFriendFoodLog: (opts) =>
          new Promise((resolve) => {
            resolveLog = () =>
              resolve({
                ok: true,
                friendOwnerId: opts.friendOwnerId,
                friendName: "Anna K.",
                friendEmailMasked: "a•••@example.com",
                date: opts.date,
                entries: [makeEntry()],
                fetchedAt: "2026-12-30T10:00:00.000Z",
              });
          }),
      }),
    });

    const refreshPromise = store.refreshFriends();
    const logPromise = store.fetchFriendFoodLog("owner-anna", "2026-12-30");

    // Sign out / account wipe happens while both requests are in flight.
    store.reset();

    resolveList();
    resolveLog();
    await Promise.all([refreshPromise, logPromise]);

    const state = store.getSnapshot();
    assert.equal(state.friends.length, 0);
    assert.equal(state.incomingInvites.length, 0);
    assert.equal(state.loading, false);
    assert.equal(state.lastFetchedAt, null);
    assert.deepEqual(state.friendLogsByKey, {});
  });

  it("discards stale refreshFriends() response when a mutation occurs while refresh is in flight", async () => {
    const anna = makeFriend({ friendshipId: "fr-anna", canViewMyLog: true });
    let listCallCount = 0;
    let resolveStaleRefresh!: () => void;

    const store = createFriendsStore({
      getSession: makeSession,
      client: makeStubClient({
        listFriends: () => {
          listCallCount += 1;
          if (listCallCount === 1) {
            return Promise.resolve({
              ok: true,
              friends: [anna],
              incomingInvites: [],
              outgoingInvites: [],
            });
          }
          return new Promise((resolve) => {
            resolveStaleRefresh = () =>
              resolve({
                ok: true,
                friends: [anna], // stale: still has canViewMyLog: true
                incomingInvites: [],
                outgoingInvites: [],
              });
          });
        },
        updateFriendSharing: async (opts) => ({
          ok: true,
          friend: { ...anna, canViewMyLog: opts.canViewMyLog },
        }),
      }),
    });

    await store.refreshFriends();
    assert.equal(store.getSnapshot().friends[0]?.canViewMyLog, true);

    // Start a refresh that will resolve late with stale data.
    const staleRefreshPromise = store.refreshFriends();
    assert.equal(store.getSnapshot().loading, true);

    // Mutation completes while the refresh is still in flight.
    await store.toggleShareMyLog("fr-anna", false);
    assert.equal(store.getSnapshot().friends[0]?.canViewMyLog, false);

    // Stale refresh resolves now: must be discarded and loading cleared.
    resolveStaleRefresh();
    await staleRefreshPromise;

    assert.equal(store.getSnapshot().friends[0]?.canViewMyLog, false);
    assert.equal(store.getSnapshot().loading, false);
  });
  it("deduplicates concurrent in-flight fetchFriendFoodLog calls for the same key unless forced", async () => {
    let resolveFetch: ((value: FriendFoodLogResponse) => void) | null = null;
    let fetchCount = 0;

    const store = createFriendsStore({
      getSession: makeSession,
      client: {
        getFriendFoodLog: () => {
          fetchCount += 1;
          return new Promise<FriendFoodLogResponse>((resolve) => {
            resolveFetch = resolve;
          });
        },
      },
    });

    const p1 = store.fetchFriendFoodLog("owner-anna", "2026-12-30");
    const p2 = store.fetchFriendFoodLog("owner-anna", "2026-12-30");
    assert.equal(fetchCount, 1);

    resolveFetch!({
      ok: true,
      friendOwnerId: "owner-anna",
      friendName: "Anna K.",
      friendEmailMasked: "a•••@example.com",
      date: "2026-12-30",
      entries: [makeEntry()],
      fetchedAt: "2026-12-30T12:00:00.000Z",
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.status, "ready");
    assert.equal(r2.status, "ready");
    assert.equal(r1.entries.length, 1);
    assert.equal(fetchCount, 1);
  });

  it("creates an invite link and accepts an invite link, upserting the friend and bumping mutationEpoch", async () => {
    const newFriend = makeFriend({
      friendshipId: "fr-link",
      friendOwnerId: "owner-piotr",
      friendName: "Piotr",
      canViewMyLog: false,
    });
    let resolveStaleRefresh!: () => void;

    const store = createFriendsStore({
      getSession: makeSession,
      client: makeStubClient({
        listFriends: () =>
          new Promise((resolve) => {
            resolveStaleRefresh = () =>
              resolve({
                ok: true,
                friends: [],
                incomingInvites: [],
                outgoingInvites: [],
              });
          }),
        createFriendInviteLink: async (opts) => ({
          ok: true,
          token: "TokEn1234567890abcdef",
          deepLinkUrl: "diana://friends/invite/TokEn1234567890abcdef",
          shareUrl: "https://sync.example.test/friends/invite/TokEn1234567890abcdef",
          expiresAt: "2027-01-06T12:00:00.000Z",
          creatorSharesLog: opts.shareMyLog ?? true,
        }),
        acceptFriendInviteLink: async () => ({
          ok: true,
          status: "accepted",
          friend: newFriend,
        }),
      }),
    });

    const created = await store.createInviteLink(false);
    assert.equal(created.token, "TokEn1234567890abcdef");
    assert.equal(created.creatorSharesLog, false);

    // Start a refresh that will resolve late with an empty list.
    const staleRefresh = store.refreshFriends();

    const accepted = await store.acceptInviteLink("TokEn1234567890abcdef", false);
    assert.equal(accepted.status, "accepted");
    assert.equal(store.getSnapshot().friends.length, 1);
    assert.equal(store.getSnapshot().friends[0]?.friendshipId, "fr-link");

    // Stale refresh resolves after acceptInviteLink: must not wipe out the upserted friend.
    resolveStaleRefresh();
    await staleRefresh;

    assert.equal(store.getSnapshot().friends.length, 1);
    assert.equal(store.getSnapshot().friends[0]?.friendshipId, "fr-link");
    assert.equal(store.getSnapshot().loading, false);
  });
});
