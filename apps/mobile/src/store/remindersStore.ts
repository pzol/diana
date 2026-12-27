import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createRemindersStore, type RemindersStoreSnapshot } from "./remindersStoreCore";

const store = createRemindersStore(AsyncStorage);

export function useRemindersStore(): RemindersStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function getRemindersSnapshot(): RemindersStoreSnapshot {
  return store.getSnapshot();
}

export const remindersStoreActions = {
  hydrate: store.hydrate,
  updatePreferences: store.updatePreferences,
  clear: store.clear,
};
