import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createShoppingListStore,
  type AddManualShoppingItemInput,
  type AddMealToShoppingListInput,
  type DismissShoppingItemInput,
  type SetItemAcquiredInput,
  type ShoppingListStoreSnapshot,
  type ShoppingManualItemActor,
  type ShoppingRangeCarryContext,
  type ShoppingTripRange,
  type ShoppingTripStartContext,
  type UpdateManualItemQuantityPatch,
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
  setViewMode: store.setViewMode,
  setItemAcquired: store.setItemAcquired,
  unacquireItem: store.unacquireItem,
  toggleRecipeBatchRoundUp: store.toggleRecipeBatchRoundUp,
  addManualItem: store.addManualItem,
  updateManualItemQuantity: store.updateManualItemQuantity,
  toggleManualItem: store.toggleManualItem,
  removeManualItem: store.removeManualItem,
  addMealToShoppingList: store.addMealToShoppingList,
  removeAddedMeal: store.removeAddedMeal,
  dismissItem: store.dismissItem,
  restoreDismissedItem: store.restoreDismissedItem,
  removeAddedPortionOfItem: store.removeAddedPortionOfItem,
  applySharedSnapshotToLocal: store.applySharedSnapshotToLocal,
  setDateRange: store.setDateRange,
  setAisleOverride: store.setAisleOverride,
  resetWeekList: store.resetWeekList,
  clear: store.clear,
};

export type {
  AddManualShoppingItemInput,
  AddMealToShoppingListInput,
  DismissShoppingItemInput,
  SetItemAcquiredInput,
  ShoppingListStoreSnapshot,
  ShoppingManualItemActor,
  ShoppingRangeCarryContext,
  ShoppingTripRange,
  ShoppingTripStartContext,
  UpdateManualItemQuantityPatch,
};
