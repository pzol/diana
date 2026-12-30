import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createShoppingListStore,
  type AddManualShoppingItemInput,
  type SetItemAcquiredInput,
  type ShoppingListStoreSnapshot,
  type ShoppingRangeCarryContext,
  type ShoppingTripRange,
  type ShoppingTripStartContext,
} from "./shoppingListStoreCore";

const store = createShoppingListStore(AsyncStorage);

export function useShoppingListStore(): ShoppingListStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export const shoppingListActions = {
  hydrate: store.hydrate,
  getSnapshot: store.getSnapshot,
  setItemAcquired: store.setItemAcquired,
  unacquireItem: store.unacquireItem,
  toggleRecipeBatchRoundUp: store.toggleRecipeBatchRoundUp,
  addManualItem: store.addManualItem,
  toggleManualItem: store.toggleManualItem,
  removeManualItem: store.removeManualItem,
  setDateRange: store.setDateRange,
  setAisleOverride: store.setAisleOverride,
  resetWeekList: store.resetWeekList,
  clear: store.clear,
};

export type {
  AddManualShoppingItemInput,
  SetItemAcquiredInput,
  ShoppingListStoreSnapshot,
  ShoppingRangeCarryContext,
  ShoppingTripRange,
  ShoppingTripStartContext,
};
