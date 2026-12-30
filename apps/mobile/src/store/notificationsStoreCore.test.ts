import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  FriendInviteNotification,
  InAppNotification,
  MealShareNotification,
  ShoppingListInviteNotification,
} from "@diana/contracts";
import {
  createNotificationsStore,
  getTabBadgeCounts,
  getVisibleBannerNotifications,
  type NotificationsSessionContext,
} from "./notificationsStoreCore";

function makeFriendInvite(overrides: Partial<FriendInviteNotification> = {}): FriendInviteNotification {
  return {
    id: "friend_invite:fr-1",
    kind: "friend_invite",
    friendshipId: "fr-1",
    senderName: "Anna K.",
    senderEmailMasked: "a•••@example.com",
    requesterSharesLog: true,
    createdAt: "2026-12-30T09:00:00.000Z",
    ...overrides,
  };
}

function makeShoppingInvite(overrides: Partial<ShoppingListInviteNotification> = {}): ShoppingListInviteNotification {
  return {
    id: "shopping_list_invite:sh-1",
    kind: "shopping_list_invite",
    shareId: "sh-1",
    ownerId: "owner-anna",
    senderName: "Anna K.",
    senderEmailMasked: "a•••@example.com",
    createdAt: "2026-12-30T09:05:00.000Z",
    ...overrides,
  };
}

function makeMealShare(overrides: Partial<MealShareNotification> = {}): MealShareNotification {
  return {
    id: "notif-meal-1",
    kind: "meal_share",
    shareId: "AbCdEfGhIjKlMnOpQrStUv",
    senderName: "Marek Z.",
    senderEmailMasked: "m•••@example.com",
    mealTitle: "Owsianka z borówkami",
    mealKcal: 480,
    itemCount: 2,
    createdAt: "2026-12-30T09:10:00.000Z",
    ...overrides,
  };
}

function makeSession(): NotificationsSessionContext {
  return {
    apiUrl: "https://sync.example.test",
    bearerToken: "diana_sess_test",
  };
}

describe("notificationsStoreCore", () => {
  it("refreshes notifications and prunes stale locallyDismissedIds", async () => {
    let serverList: InAppNotification[] = [makeFriendInvite(), makeShoppingInvite()];

    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => ({ ok: true, notifications: serverList }),
      },
    });

    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 2);

    store.dismissLocally("friend_invite:fr-1");
    store.dismissLocally("shopping_list_invite:sh-1");
    assert.deepEqual(Object.keys(store.getSnapshot().locallyDismissedIds).sort(), [
      "friend_invite:fr-1",
      "shopping_list_invite:sh-1",
    ]);

    serverList = [makeShoppingInvite()];
    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 1);
    assert.deepEqual(Object.keys(store.getSnapshot().locallyDismissedIds), ["shopping_list_invite:sh-1"]);
  });

  it("coalesces concurrent non-forced refresh requests", async () => {
    let fetchCount = 0;
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => {
          fetchCount += 1;
          await fetchGate;
          return { ok: true, notifications: [makeMealShare()] };
        },
      },
    });

    const p1 = store.refresh();
    const p2 = store.refresh();
    assert.equal(fetchCount, 1);
    releaseFetch();
    await Promise.all([p1, p2]);
    assert.equal(fetchCount, 1);
    assert.equal(store.getSnapshot().notifications.length, 1);
  });

  it("skips refresh when session is null", async () => {
    let fetchCount = 0;
    const store = createNotificationsStore({
      getSession: () => null,
      client: {
        fetchInAppNotifications: async () => {
          fetchCount += 1;
          return { ok: true, notifications: [makeMealShare()] };
        },
      },
    });

    await store.refresh();
    assert.equal(fetchCount, 0);
    assert.equal(store.getSnapshot().notifications.length, 0);
  });

  it("ignores refresh errors without clearing existing notifications", async () => {
    let shouldFail = false;
    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => {
          if (shouldFail) {
            throw new Error("Network down");
          }
          return { ok: true, notifications: [makeFriendInvite()] };
        },
      },
    });

    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 1);

    shouldFail = true;
    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 1);
  });

  it("keeps failed server dismissals hidden across refreshes and retries dismissal in the background", async () => {
    let serverList: InAppNotification[] = [makeMealShare({ id: "m-1" }), makeMealShare({ id: "m-2" })];
    let failM2 = true;
    const dismissedIds: string[] = [];

    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => ({
          ok: true,
          notifications: serverList,
        }),
        dismissInAppNotification: async ({ notificationId }) => {
          dismissedIds.push(notificationId);
          if (notificationId === "m-2" && failM2) {
            throw new Error("Offline");
          }
          serverList = serverList.filter((item) => item.id !== notificationId);
          return { ok: true };
        },
      },
    });

    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 2);

    await store.dismissOnServer("m-1");
    assert.deepEqual(
      store.getSnapshot().notifications.map((n) => n.id),
      ["m-2"],
    );

    // First dismissal of m-2 fails: m-2 stays hidden locally.
    await store.dismissOnServer("m-2");
    assert.deepEqual(store.getSnapshot().notifications, []);
    assert.equal(store.getSnapshot().locallyDismissedIds["m-2"], true);
    assert.deepEqual(dismissedIds, ["m-1", "m-2"]);

    // Next refresh while server still returns m-2: m-2 remains hidden AND server dismissal is retried.
    failM2 = false;
    await store.refresh();
    assert.deepEqual(store.getSnapshot().notifications, []);
    assert.deepEqual(getVisibleBannerNotifications(store.getSnapshot(), "/"), []);
    // Flush microtask for background retry completion.
    await Promise.resolve();
    assert.deepEqual(dismissedIds, ["m-1", "m-2", "m-2"]);

    // Subsequent refresh after server stops returning m-2 prunes locallyDismissedIds.
    await store.refresh();
    assert.deepEqual(store.getSnapshot().notifications, []);
    assert.deepEqual(store.getSnapshot().locallyDismissedIds, {});
  });

  it("ignores an in-flight refresh that resolves after sign-out reset()", async () => {
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => {
          await fetchGate;
          return { ok: true, notifications: [makeFriendInvite()] };
        },
      },
    });

    const refreshPromise = store.refresh();
    store.reset();
    releaseFetch();
    await refreshPromise;

    assert.deepEqual(store.getSnapshot(), {
      notifications: [],
      locallyDismissedIds: {},
    });
  });

  it("does not resurrect a notification when a refresh completes while dismissal is in flight", async () => {
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let releaseDismiss!: () => void;
    const dismissGate = new Promise<void>((resolve) => {
      releaseDismiss = resolve;
    });

    let callIndex = 0;
    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => {
          callIndex += 1;
          if (callIndex === 2) {
            await fetchGate;
          }
          return { ok: true, notifications: [makeMealShare({ id: "m-1" })] };
        },
        dismissInAppNotification: async () => {
          await dismissGate;
          return { ok: true };
        },
      },
    });

    await store.refresh();
    assert.equal(store.getSnapshot().notifications.length, 1);

    const inFlightRefresh = store.refresh({ force: true });
    const inFlightDismiss = store.dismissOnServer("m-1");

    // Refresh resolves while dismiss is still in flight.
    releaseFetch();
    await inFlightRefresh;
    assert.deepEqual(store.getSnapshot().notifications, []);
    assert.deepEqual(getVisibleBannerNotifications(store.getSnapshot(), "/"), []);

    releaseDismiss();
    await inFlightDismiss;
    assert.deepEqual(store.getSnapshot().notifications, []);
  });

  it("removeNotificationById removes immediately and reset clears all state", async () => {
    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => ({
          ok: true,
          notifications: [makeFriendInvite(), makeShoppingInvite()],
        }),
      },
    });

    await store.refresh();
    store.dismissLocally("friend_invite:fr-1");
    store.removeNotificationById("shopping_list_invite:sh-1");
    assert.deepEqual(
      store.getSnapshot().notifications.map((n) => n.id),
      ["friend_invite:fr-1"],
    );

    store.reset();
    assert.deepEqual(store.getSnapshot(), {
      notifications: [],
      locallyDismissedIds: {},
    });
  });

  it("filters banner notifications by route, shoppingTabActive, and local dismissals while preserving tab badge counts", async () => {
    const friend1 = makeFriendInvite({ id: "friend_invite:fr-1" });
    const friend2 = makeFriendInvite({ id: "friend_invite:fr-2", friendshipId: "fr-2" });
    const shop1 = makeShoppingInvite({ id: "shopping_list_invite:sh-1" });
    const meal1 = makeMealShare({ id: "notif-meal-1" });

    const store = createNotificationsStore({
      getSession: makeSession,
      client: {
        fetchInAppNotifications: async () => ({
          ok: true,
          notifications: [friend1, friend2, shop1, meal1],
        }),
      },
    });

    await store.refresh();
    store.dismissLocally(friend1.id);

    const state = store.getSnapshot();

    assert.deepEqual(getTabBadgeCounts(state), {
      moreCount: 2,
      planCount: 1,
    });

    assert.deepEqual(
      getVisibleBannerNotifications(state, "/", false).map((n) => n.id),
      [friend2.id, shop1.id, meal1.id],
    );

    assert.deepEqual(
      getVisibleBannerNotifications(state, "/settings/friends", false).map((n) => n.id),
      [shop1.id, meal1.id],
    );

    // On /plan Library or Recipes (shoppingTabActive === false), shopping_list_invite is shown.
    assert.deepEqual(
      getVisibleBannerNotifications(state, "/plan", false).map((n) => n.id),
      [friend2.id, shop1.id, meal1.id],
    );

    // On /plan Shopping segment (shoppingTabActive === true), shopping_list_invite is suppressed.
    assert.deepEqual(
      getVisibleBannerNotifications(state, "/plan", true).map((n) => n.id),
      [friend2.id, meal1.id],
    );

    assert.deepEqual(
      getVisibleBannerNotifications(state, "/share/AbCdEfGhIjKlMnOpQrStUv", false).map((n) => n.id),
      [friend2.id, shop1.id],
    );
  });
});
