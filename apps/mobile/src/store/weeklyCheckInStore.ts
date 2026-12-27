import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { WeeklyCheckInPreferences } from "@diana/contracts";
import { createWeeklyCheckInStore, type WeeklyCheckInStoreSnapshot } from "./weeklyCheckInStoreCore";

let localChangeHandler: ((prefs: WeeklyCheckInPreferences) => void) | null = null;

export function setWeeklyCheckInLocalChangeHandler(handler: ((prefs: WeeklyCheckInPreferences) => void) | null): void {
  localChangeHandler = handler;
}

const store = createWeeklyCheckInStore(AsyncStorage, {
  onLocalChange: (prefs) => {
    localChangeHandler?.(prefs);
  },
});

export function useWeeklyCheckInStore(): WeeklyCheckInStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export const weeklyCheckInStoreActions = {
  updatePreferences: store.updatePreferences,
  recordDecision: store.recordDecision,
  snoozeUntil: store.snoozeUntil,
  applySyncedPreferences: store.applySyncedPreferences,
  clear: store.clear,
};
