import type { InAppNotification } from "@diana/contracts";
import { dismissInAppNotification, fetchInAppNotifications } from "../lib/notificationsClient";

export type NotificationsStoreState = {
  notifications: InAppNotification[];
  locallyDismissedIds: Record<string, true>;
};

export type NotificationsSessionContext = {
  apiUrl: string;
  bearerToken: string;
  fetchImpl?: typeof fetch;
};

export type NotificationsStoreClient = {
  fetchInAppNotifications: typeof fetchInAppNotifications;
  dismissInAppNotification: typeof dismissInAppNotification;
};

export type NotificationsStoreDeps = {
  getSession: () => NotificationsSessionContext | null;
  client?: Partial<NotificationsStoreClient>;
};

export type TabBadgeCounts = {
  moreCount: number;
  planCount: number;
};

function createInitialState(): NotificationsStoreState {
  return {
    notifications: [],
    locallyDismissedIds: {},
  };
}

export function getVisibleBannerNotifications(
  state: NotificationsStoreState,
  pathname: string | null | undefined,
  shoppingTabActive = false,
): InAppNotification[] {
  const path = (pathname ?? "").trim();
  return state.notifications.filter((notification) => {
    if (Object.hasOwn(state.locallyDismissedIds, notification.id)) {
      return false;
    }
    if (notification.kind === "friend_invite" && path.startsWith("/settings/friends")) {
      return false;
    }
    if (notification.kind === "shopping_list_invite" && shoppingTabActive) {
      return false;
    }
    if (notification.kind === "meal_share" && path.startsWith("/share/")) {
      return false;
    }
    return true;
  });
}

export function getTabBadgeCounts(state: NotificationsStoreState): TabBadgeCounts {
  let moreCount = 0;
  let planCount = 0;
  for (const notification of state.notifications) {
    if (notification.kind === "friend_invite") {
      moreCount += 1;
    } else if (notification.kind === "shopping_list_invite") {
      planCount += 1;
    }
  }
  return { moreCount, planCount };
}

export function createNotificationsStore(deps: NotificationsStoreDeps) {
  let state: NotificationsStoreState = createInitialState();
  let sessionGeneration = 0;
  let mutationEpoch = 0;
  let refreshSeq = 0;
  let inFlightRefresh: Promise<void> | null = null;
  const pendingServerDismissIds = new Set<string>();
  const inFlightDismissIds = new Set<string>();

  const listeners = new Set<() => void>();

  const client: NotificationsStoreClient = {
    fetchInAppNotifications: deps.client?.fetchInAppNotifications ?? fetchInAppNotifications,
    dismissInAppNotification: deps.client?.dismissInAppNotification ?? dismissInAppNotification,
  };

  function emit(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(next: NotificationsStoreState): void {
    state = next;
    emit();
  }

  function pruneLocallyDismissed(
    current: Record<string, true>,
    notifications: readonly InAppNotification[],
  ): Record<string, true> {
    const activeIds = new Set(notifications.map((item) => item.id));
    const next: Record<string, true> = {};
    for (const id of Object.keys(current)) {
      if (activeIds.has(id)) {
        next[id] = true;
      }
    }
    return next;
  }

  async function sendDismissToServer(
    notificationId: string,
    session: NotificationsSessionContext,
    gen: number,
  ): Promise<void> {
    if (inFlightDismissIds.has(notificationId)) return;
    inFlightDismissIds.add(notificationId);
    try {
      await client.dismissInAppNotification({
        apiUrl: session.apiUrl,
        bearerToken: session.bearerToken,
        fetchImpl: session.fetchImpl,
        notificationId,
      });
      if (gen === sessionGeneration) {
        pendingServerDismissIds.delete(notificationId);
      }
    } catch {
      // Non-fatal: keep in locallyDismissedIds and pendingServerDismissIds to retry on next refresh.
    } finally {
      inFlightDismissIds.delete(notificationId);
    }
  }

  return {
    getSnapshot: (): NotificationsStoreState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    refresh: async (opts?: { force?: boolean }): Promise<void> => {
      if (!opts?.force && inFlightRefresh) {
        return inFlightRefresh;
      }

      const session = deps.getSession();
      if (!session || !session.bearerToken.trim()) {
        return;
      }

      const gen = sessionGeneration;
      const startEpoch = mutationEpoch;
      const seq = refreshSeq + 1;
      refreshSeq = seq;

      const promise = (async (): Promise<void> => {
        try {
          const res = await client.fetchInAppNotifications({
            apiUrl: session.apiUrl,
            bearerToken: session.bearerToken,
            fetchImpl: session.fetchImpl,
          });
          if (gen !== sessionGeneration || seq !== refreshSeq) return;
          if (mutationEpoch !== startEpoch) {
            return;
          }

          const activeIds = new Set(res.notifications.map((item) => item.id));
          for (const id of [...pendingServerDismissIds]) {
            if (!activeIds.has(id)) {
              pendingServerDismissIds.delete(id);
            } else {
              void sendDismissToServer(id, session, gen);
            }
          }

          setState({
            notifications: res.notifications.filter((item) => !pendingServerDismissIds.has(item.id)),
            locallyDismissedIds: pruneLocallyDismissed(state.locallyDismissedIds, res.notifications),
          });
        } catch {
          // Non-fatal: retain existing notifications when offline or temporarily unreachable.
        } finally {
          if (gen === sessionGeneration && seq === refreshSeq) {
            inFlightRefresh = null;
          }
        }
      })();

      inFlightRefresh = promise;
      return promise;
    },

    dismissLocally: (notificationId: string): void => {
      if (Object.hasOwn(state.locallyDismissedIds, notificationId)) {
        return;
      }
      setState({
        ...state,
        locallyDismissedIds: {
          ...state.locallyDismissedIds,
          [notificationId]: true,
        },
      });
    },

    dismissOnServer: async (notificationId: string): Promise<void> => {
      mutationEpoch += 1;
      pendingServerDismissIds.add(notificationId);
      setState({
        notifications: state.notifications.filter((item) => item.id !== notificationId),
        locallyDismissedIds: {
          ...state.locallyDismissedIds,
          [notificationId]: true,
        },
      });

      const session = deps.getSession();
      if (!session || !session.bearerToken.trim()) {
        return;
      }

      const gen = sessionGeneration;
      await sendDismissToServer(notificationId, session, gen);
    },

    removeNotificationById: (notificationId: string): void => {
      const exists =
        state.notifications.some((item) => item.id === notificationId) ||
        Object.hasOwn(state.locallyDismissedIds, notificationId) ||
        pendingServerDismissIds.has(notificationId);
      if (!exists) return;

      mutationEpoch += 1;
      pendingServerDismissIds.delete(notificationId);
      const nextLocallyDismissed = { ...state.locallyDismissedIds };
      delete nextLocallyDismissed[notificationId];
      setState({
        notifications: state.notifications.filter((item) => item.id !== notificationId),
        locallyDismissedIds: nextLocallyDismissed,
      });
    },

    reset: (): void => {
      sessionGeneration += 1;
      mutationEpoch += 1;
      refreshSeq += 1;
      inFlightRefresh = null;
      pendingServerDismissIds.clear();
      inFlightDismissIds.clear();
      setState(createInitialState());
    },
  };
}
