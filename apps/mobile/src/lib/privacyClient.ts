import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createPrivacyStore, type PrivacySnapshot } from "./privacyStore";

export type { PrivacySnapshot };

const privacyStore = createPrivacyStore(AsyncStorage);

export function hydratePrivacyPrefs(): Promise<void> {
  return privacyStore.hydrate();
}

export function getPrivacySnapshot(): PrivacySnapshot {
  return privacyStore.getSnapshot();
}

export function subscribePrivacyPrefs(listener: () => void): () => void {
  return privacyStore.subscribe(listener);
}

export function setAnalyticsEnabled(enabled: boolean): Promise<void> {
  return privacyStore.setAnalyticsEnabled(enabled);
}

export function setErrorReportingEnabled(enabled: boolean): Promise<void> {
  return privacyStore.setErrorReportingEnabled(enabled);
}

export function usePrivacyPrefs(): PrivacySnapshot {
  return useSyncExternalStore(privacyStore.subscribe, privacyStore.getSnapshot, privacyStore.getSnapshot);
}
