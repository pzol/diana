import type { FoodItem } from "@diana/contracts";

/**
 * Native no-op stub. On web (`webSqliteFoods.web.ts`), this lazily loads the
 * 37,447-product Polish SQLite database inside the browser via sql.js WASM.
 */
export function preloadWebSqliteFoods(): void {
  // No-op on native iOS/Android.
}

export async function searchWebSqliteFoods(_query: string, _limit = 20): Promise<FoodItem[]> {
  return [];
}

export async function lookupWebSqliteBarcode(_barcode: string): Promise<FoodItem | null> {
  return null;
}
