import { useSyncExternalStore } from "react";
import { AppState, Platform, type NativeEventSubscription } from "react-native";
import * as Network from "expo-network";
import {
  BACK_ONLINE_BANNER_DURATION_MS,
  nextBannerPhase,
  resolveIsOnline,
  type NetworkStateSnapshot,
} from "./networkStateCore";

let snapshot: NetworkStateSnapshot = {
  isOnline: true,
  initialized: false,
  bannerPhase: "hidden",
  lastChangedAtMs: null,
};

const stateListeners = new Set<() => void>();
const reconnectListeners = new Set<() => void>();

let monitorRefCount = 0;
let updateSeq = 0;
let backOnlineTimer: ReturnType<typeof setTimeout> | null = null;
let teardownActiveMonitor: (() => void) | null = null;

function clearBackOnlineTimer() {
  if (backOnlineTimer !== null) {
    clearTimeout(backOnlineTimer);
    backOnlineTimer = null;
  }
}

function emitState() {
  for (const listener of stateListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors so other subscribers still receive updates.
    }
  }
}

function emitReconnect() {
  for (const listener of reconnectListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors so other reconnect hooks still run.
    }
  }
}

function scheduleBackOnlineDismiss() {
  clearBackOnlineTimer();
  backOnlineTimer = setTimeout(() => {
    backOnlineTimer = null;
    if (snapshot.bannerPhase !== "back-online") return;
    snapshot = {
      ...snapshot,
      bannerPhase: "hidden",
    };
    emitState();
  }, BACK_ONLINE_BANNER_DURATION_MS);
}

function applyConnectivity(nextIsOnline: boolean) {
  updateSeq += 1;
  const prev = snapshot;
  const nextPhase = nextBannerPhase(prev.bannerPhase, prev.isOnline, nextIsOnline);
  const reconnected = !prev.isOnline && nextIsOnline;
  const connectivityChanged = prev.isOnline !== nextIsOnline;

  if (prev.initialized && !connectivityChanged && nextPhase === prev.bannerPhase) {
    return;
  }

  snapshot = {
    isOnline: nextIsOnline,
    initialized: true,
    bannerPhase: nextPhase,
    lastChangedAtMs: connectivityChanged ? Date.now() : prev.lastChangedAtMs,
  };

  if (nextPhase === "back-online") {
    scheduleBackOnlineDismiss();
  } else {
    clearBackOnlineTimer();
  }

  emitState();

  if (reconnected) {
    emitReconnect();
  }
}

function readWebOnline(): boolean {
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    return navigator.onLine;
  }
  return true;
}

export function getIsOnline(): boolean {
  return snapshot.isOnline;
}

export function getNetworkStateSnapshot(): NetworkStateSnapshot {
  return snapshot;
}

export async function checkIsOnlineNow(): Promise<boolean> {
  if (Platform.OS === "web") {
    const online = readWebOnline();
    applyConnectivity(online);
    return online;
  }
  const startSeq = updateSeq;
  try {
    const state = await Network.getNetworkStateAsync();
    if (updateSeq !== startSeq) {
      return snapshot.isOnline;
    }
    const online = resolveIsOnline(state);
    applyConnectivity(online);
    return online;
  } catch {
    return snapshot.isOnline;
  }
}

export function subscribeNetworkState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function subscribeReconnect(listener: () => void): () => void {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
}

function startMonitor(): () => void {
  if (Platform.OS === "web") {
    const onOnline = () => applyConnectivity(true);
    const onOffline = () => applyConnectivity(false);
    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
    }
    void checkIsOnlineNow();
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
      clearBackOnlineTimer();
    };
  }

  const networkSub = Network.addNetworkStateListener((state) => {
    applyConnectivity(resolveIsOnline(state));
  });

  const appStateSub: NativeEventSubscription = AppState.addEventListener("change", (nextState) => {
    if (nextState === "active") {
      void checkIsOnlineNow();
    }
  });

  void checkIsOnlineNow();

  return () => {
    networkSub.remove();
    appStateSub.remove();
    clearBackOnlineTimer();
  };
}

export function initNetworkMonitor(): () => void {
  monitorRefCount += 1;
  if (monitorRefCount === 1) {
    teardownActiveMonitor = startMonitor();
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    monitorRefCount = Math.max(0, monitorRefCount - 1);
    if (monitorRefCount === 0 && teardownActiveMonitor) {
      const teardown = teardownActiveMonitor;
      teardownActiveMonitor = null;
      teardown();
    }
  };
}

export function useNetworkState(): NetworkStateSnapshot {
  return useSyncExternalStore(subscribeNetworkState, getNetworkStateSnapshot, getNetworkStateSnapshot);
}
