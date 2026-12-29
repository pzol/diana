import AsyncStorage from "@react-native-async-storage/async-storage";
import type { FoodLogPersistenceDriver, LegacyAsyncStorageBridge } from "./foodLogSqliteCore";
import { createIndexedDbPhotoStore, createWebFoodLogPersistence } from "./foodLogWebPersistence";

export type { FoodLogPersistenceDriver };

const FALLBACK_STORAGE_KEY = "diana.foodlog.v1";

/**
 * Web PWA persistence: keeps main JSON state in AsyncStorage/localStorage (with `foodPhotos: []`)
 * and stores `foodPhotos` differentially in browser IndexedDB (`diana_food_photos_v1`).
 */
export function createNativeFoodLogPersistence(legacy: LegacyAsyncStorageBridge): FoodLogPersistenceDriver | null {
  const idb = typeof globalThis !== "undefined" && "indexedDB" in globalThis ? globalThis.indexedDB : null;
  return createWebFoodLogPersistence({
    readRaw: legacy.readLegacyRaw,
    writeRaw: legacy.writeLegacyRaw ?? ((payload) => AsyncStorage.setItem(FALLBACK_STORAGE_KEY, payload)),
    removeRaw: legacy.removeLegacyRaw,
    parseLegacyState: legacy.parseLegacyState,
    photoStore: createIndexedDbPhotoStore(idb),
  });
}
