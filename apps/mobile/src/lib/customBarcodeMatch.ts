import type { FoodItem } from "@diana/contracts";

/**
 * Matches a scanned barcode against custom foods using normalized digits and
 * UPC-A (12-digit) / 0-prefixed EAN-13 (13-digit) equivalence.
 */
export function findCustomFoodByBarcode(barcode: string, customFoods: readonly FoodItem[]): FoodItem | null {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 4 || customFoods.length === 0) return null;

  const candidates = new Set<string>([clean]);
  if (clean.length === 12) candidates.add(`0${clean}`);
  if (clean.length === 13 && clean.startsWith("0")) candidates.add(clean.slice(1));

  for (const food of customFoods) {
    const foodCode = food.barcode?.replace(/\D/g, "");
    if (foodCode && candidates.has(foodCode)) {
      return food;
    }
  }
  return null;
}
