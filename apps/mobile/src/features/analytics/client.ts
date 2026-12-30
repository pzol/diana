import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AppAnalyticsEventId, AppAnalyticsEventParamsMap } from "@diana/contracts";
import { dianaApiFetch } from "@/lib/dianaApiFetch";
import { getPrivacySnapshot, hydratePrivacyPrefs, subscribePrivacyPrefs } from "@/lib/privacyClient";
import {
  getSyncApiUrl,
  makeUuidV4,
  resolveAppVersion,
  resolveBuildNumber,
  resolveOsVersion,
  resolveRuntimePlatform,
} from "@/lib/runtimeInfo";
import { AnalyticsEngine, type AnalyticsDebugSnapshot } from "./core";

export type { AnalyticsDebugSnapshot };

let engineInstance: AnalyticsEngine | null = null;
let privacySubscribed = false;

function getEngine(): AnalyticsEngine {
  if (!engineInstance) {
    const privacy = getPrivacySnapshot();
    engineInstance = new AnalyticsEngine({
      storage: AsyncStorage,
      fetchFn: (url, init) => dianaApiFetch(url, init),
      serverUrl: getSyncApiUrl,
      platform: resolveRuntimePlatform(),
      appVersion: resolveAppVersion(),
      build: resolveBuildNumber(),
      osVersion: resolveOsVersion(),
      randomUUID: makeUuidV4,
      isDev: typeof __DEV__ !== "undefined" ? __DEV__ : false,
      initialEnabled: privacy.analyticsEnabled,
      initialReady: !privacy.loading,
    });
  }
  if (!privacySubscribed) {
    privacySubscribed = true;
    subscribePrivacyPrefs(() => {
      const snap = getPrivacySnapshot();
      if (!snap.loading) {
        engineInstance?.setPrivacyReady(snap.analyticsEnabled);
      }
    });
  }
  return engineInstance;
}

export async function initAnalytics(): Promise<void> {
  const engine = getEngine();
  await Promise.all([hydratePrivacyPrefs(), engine.init()]);
  engine.setPrivacyReady(getPrivacySnapshot().analyticsEnabled);
}

export function track<K extends AppAnalyticsEventId>(id: K, params?: AppAnalyticsEventParamsMap[K]): boolean {
  return getEngine().track(id, params);
}

export function setAnalyticsScreen(screenId: string | null): void {
  getEngine().setScreen(screenId);
}

export function setAnalyticsLoggedIn(loggedIn: boolean): void {
  getEngine().setLoggedIn(loggedIn);
}

export function flushAnalytics(options?: { keepalive?: boolean; drainAll?: boolean }): Promise<void> {
  return getEngine().flush(options);
}

export function handleAnalyticsAppStateChange(nextState: "active" | "background" | "inactive"): void {
  getEngine().onAppStateChange(nextState);
}

export function handleAnalyticsWebVisibilityChange(hidden: boolean): void {
  getEngine().onWebVisibilityChange(hidden);
}

export function useAnalyticsDebugSnapshot(): AnalyticsDebugSnapshot {
  return useSyncExternalStore(
    (listener) => getEngine().subscribe(listener),
    () => getEngine().getDebugSnapshot(),
    () => getEngine().getDebugSnapshot(),
  );
}
