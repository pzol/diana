import type { FoodLogPersistenceDriver, LegacyAsyncStorageBridge } from "./foodLogSqliteCore";

export type { FoodLogPersistenceDriver };

/**
 * Web PWA fallback: returns `null` so `foodLogStore.ts` continues using `AsyncStorage` (localStorage).
 */
export function createNativeFoodLogPersistence(_legacy: LegacyAsyncStorageBridge): FoodLogPersistenceDriver | null {
  return null;
}
