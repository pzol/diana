import { getBarcodeLookupCandidates, type FoodItem } from "@diana/contracts";

/**
 * Matches a scanned barcode against a food list using normalized digits and
 * UPC-A (12-digit) / 0-prefixed EAN-13 (13-digit) equivalence.
 */
export function findCustomFoodByBarcode(barcode: string, foods: readonly FoodItem[]): FoodItem | null {
  if (foods.length === 0) return null;
  const candidates = getBarcodeLookupCandidates(barcode);
  if (candidates.length === 0) return null;

  const candidateSet = new Set<string>(candidates);
  for (const food of foods) {
    const foodCode = food.barcode?.replace(/\D/g, "");
    if (foodCode && candidateSet.has(foodCode)) {
      return food;
    }
  }
  return null;
}
