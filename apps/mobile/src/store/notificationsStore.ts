import { useSyncExternalStore } from "react";
import { getAuthSessionSnapshot } from "@/lib/auth/authStore";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import {
  createNotificationsStore,
  getTabBadgeCounts,
  getVisibleBannerNotifications,
  type NotificationsStoreState,
} from "./notificationsStoreCore";

const store = createNotificationsStore({
  getSession: () => {
    const token = getAuthSessionSnapshot().sessionToken?.trim() ?? "";
    if (!token) return null;
    return {
      apiUrl: getSyncApiUrl(),
      bearerToken: token,
    };
  },
});

let shoppingTabActive = false;
const shoppingTabListeners = new Set<() => void>();

function getShoppingTabActive(): boolean {
  return shoppingTabActive;
}

function subscribeShoppingTabActive(listener: () => void): () => void {
  shoppingTabListeners.add(listener);
  return () => {
    shoppingTabListeners.delete(listener);
  };
}

function setShoppingTabActive(active: boolean): void {
  if (shoppingTabActive === active) return;
  shoppingTabActive = active;
  for (const listener of shoppingTabListeners) {
    listener();
  }
}

export function useNotificationsStore(): NotificationsStoreState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useShoppingTabActive(): boolean {
  return useSyncExternalStore(subscribeShoppingTabActive, getShoppingTabActive, getShoppingTabActive);
}

export function resetNotificationsState(): void {
  store.reset();
}

export const notificationsActions = {
  refresh: store.refresh,
  dismissLocally: store.dismissLocally,
  dismissOnServer: store.dismissOnServer,
  removeNotificationById: store.removeNotificationById,
  setShoppingTabActive,
};

export { getTabBadgeCounts, getVisibleBannerNotifications };
export type { NotificationsStoreState };
