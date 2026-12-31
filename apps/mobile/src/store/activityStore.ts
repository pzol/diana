import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createActivityStore, type ActivityStoreSnapshot } from "./activityStoreCore";

const store = createActivityStore(AsyncStorage);

export function useActivityStore(): ActivityStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function getActivitySnapshot(): ActivityStoreSnapshot {
  return store.getSnapshot();
}

export const subscribeActivityStore = store.subscribe;

export const activityStoreActions = {
  hydrate: store.hydrate,
  mergeSyncedActivity: store.mergeSyncedActivity,
  clear: store.clear,
};
