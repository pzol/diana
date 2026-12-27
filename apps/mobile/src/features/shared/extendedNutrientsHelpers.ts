import {
  formatGrams,
  pickExtendedNutrients,
  POLISH_FOOD_STAPLES,
  roundSalt,
  scaleExtendedNutrients,
  type ExtendedNutrients,
  type FoodEntry,
  type FoodItem,
  type RecentFood,
} from "@diana/contracts";

export function formatExtendedNutrientsSummary(nutrients: ExtendedNutrients): string | null {
  const parts: string[] = [];
  if (nutrients.fiber !== undefined) parts.push(`Fiber ${formatGrams(nutrients.fiber)}g`);
  if (nutrients.sugars !== undefined) parts.push(`Sugars ${formatGrams(nutrients.sugars)}g`);
  if (nutrients.saturatedFat !== undefined) parts.push(`Sat. fat ${formatGrams(nutrients.saturatedFat)}g`);
  if (nutrients.salt !== undefined) parts.push(`Salt ${roundSalt(nutrients.salt)}g`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function resolveEntryExtendedNutrients(
  entry: FoodEntry,
  nextTotalGrams: number,
  recents: readonly RecentFood[] = [],
  customFoods: readonly FoodItem[] = [],
): ExtendedNutrients {
  const entryExtended = pickExtendedNutrients(entry);
  if (entry.source === "quick-add") {
    return entryExtended;
  }

  if (Object.keys(entryExtended).length > 0) {
    const ratio = entry.totalGrams > 0 ? nextTotalGrams / entry.totalGrams : 1;
    return scaleExtendedNutrients(entryExtended, ratio);
  }

  const candidates = [
    customFoods.find((f) => f.id === entry.foodId),
    recents.find((r) => r.food.id === entry.foodId)?.food,
    POLISH_FOOD_STAPLES.find((f) => f.id === entry.foodId),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const foodExtended = pickExtendedNutrients(candidate.per100g);
    if (Object.keys(foodExtended).length > 0) {
      return scaleExtendedNutrients(foodExtended, Math.max(0, nextTotalGrams) / 100);
    }
  }

  return {};
}
