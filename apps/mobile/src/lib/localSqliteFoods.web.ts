import type { FoodItem } from "@diana/contracts";

export type LocalSqliteFoodStats = {
  available: boolean;
  productCount: number;
  updatedAt: string | null;
};

/**
 * Web PWA no-op stub. The Web PWA uses online Open Food Facts search & bundled staples only;
 * the 37,447-product SQLite database lives natively inside the Android/iOS APK (`localSqliteFoods.ts`).
 */
export function preloadLocalSqliteFoods(): void {
  // No-op on web PWA (online-only).
}

export async function searchLocalSqliteFoods(_query: string, _limit = 20): Promise<FoodItem[]> {
  return [];
}

export async function lookupLocalSqliteBarcode(_barcode: string): Promise<FoodItem | null> {
  return null;
}

export async function getLocalSqliteFoodStats(_forceReload = false): Promise<LocalSqliteFoodStats> {
  return { available: false, productCount: 0, updatedAt: null };
}
