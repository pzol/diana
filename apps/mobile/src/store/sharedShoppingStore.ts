import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { DateKey } from "@diana/contracts";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import {
  createSharedShoppingStore,
  deriveSharedSyncStatus,
  summarizePartnerActivity,
  type DeriveSharedSyncStatusInput,
  type PartnerActivitySummary,
  type QueuedSharedMutation,
  type SharedShoppingAuthContext,
  type SharedShoppingStoreSnapshot,
  type SharedSyncStatus,
  type SharedSyncStatusKind,
} from "./sharedShoppingStoreCore";

const DEFAULT_POLL_INTERVAL_MS = 7_000;

const store = createSharedShoppingStore(AsyncStorage);

export function useSharedShoppingStore(): SharedShoppingStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export type UseSharedShoppingPollingOptions = {
  enabled: boolean;
  bearerToken: string | null;
  currentOwnerId: string | null;
  currentUserName?: string;
  weekKey?: DateKey;
  intervalMs?: number;
};

/**
 * Foreground polling hook for live shared shopping lists.
 * Only polls while `enabled` is true, user is signed in, and `AppState` is `"active"`.
 * Also flushes pending offline mutations and refreshes immediately when returning to foreground.
 */
export function useSharedShoppingPolling(options: UseSharedShoppingPollingOptions): void {
  const {
    enabled,
    bearerToken,
    currentOwnerId,
    currentUserName,
    weekKey,
    intervalMs = DEFAULT_POLL_INTERVAL_MS,
  } = options;
  const appStateRef = useRef<string>(AppState.currentState ?? "active");

  useEffect(() => {
    if (!enabled || !bearerToken || !currentOwnerId) return;

    const auth: SharedShoppingAuthContext = {
      apiUrl: getSyncApiUrl(),
      bearerToken,
      currentOwnerId,
      ...(currentUserName ? { currentUserName } : {}),
    };

    const runRefresh = () => {
      if (appStateRef.current !== "active") return;
      void store.refresh(auth, weekKey ? { weekKey } : undefined);
    };

    runRefresh();

    const timer = setInterval(runRefresh, Math.max(3_000, intervalMs));
    const subscription = AppState.addEventListener("change", (nextState) => {
      const wasBackground = appStateRef.current !== "active";
      appStateRef.current = nextState;
      if (wasBackground && nextState === "active") {
        void store.refresh(auth, weekKey ? { weekKey } : undefined);
      }
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [enabled, bearerToken, currentOwnerId, currentUserName, weekKey, intervalMs]);
}

export const sharedShoppingActions = {
  setSelectedListOwnerId: store.setSelectedListOwnerId,
  flushRemotelyCheckedInPlace: store.flushRemotelyCheckedInPlace,
  markActivitySeen: store.markActivitySeen,
  refresh: store.refresh,
  enqueueAndMutate: store.enqueueAndMutate,
  publishSnapshot: store.publishSnapshot,
  inviteMember: store.inviteMember,
  inviteFriend: store.inviteFriend,
  respondInvite: store.respondInvite,
  revokeMember: store.revokeMember,
  clear: store.clear,
};

export { deriveSharedSyncStatus, summarizePartnerActivity };
export type {
  DeriveSharedSyncStatusInput,
  PartnerActivitySummary,
  QueuedSharedMutation,
  SharedShoppingAuthContext,
  SharedShoppingStoreSnapshot,
  SharedSyncStatus,
  SharedSyncStatusKind,
};
