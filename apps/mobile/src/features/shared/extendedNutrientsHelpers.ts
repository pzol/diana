import {
  formatGrams,
  pickExtendedNutrients,
  POLISH_FOOD_STAPLES,
  roundMacro,
  roundSalt,
  scaleExtendedNutrients,
  type ExtendedNutrients,
  type FoodEntry,
  type FoodItem,
  type RecentFood,
} from "@diana/contracts";

export type FormatExtendedNutrientsOptions = {
  showAlcohol?: boolean;
  omitFiber?: boolean;
};

export function formatCompactAlcohol(alcohol: number | undefined, showAlcohol: boolean): string | null {
  if (!showAlcohol || alcohol === undefined || !Number.isFinite(alcohol) || alcohol <= 0) {
    return null;
  }
  const rounded = roundMacro(alcohol);
  return rounded > 0 ? `Alc ${rounded}g` : null;
}

export function formatExtendedNutrientsSummary(
  nutrients: ExtendedNutrients,
  options?: FormatExtendedNutrientsOptions,
): string | null {
  const parts: string[] = [];
  if (!options?.omitFiber && nutrients.fiber !== undefined) parts.push(`Fiber ${formatGrams(nutrients.fiber)}g`);
  if (nutrients.sugars !== undefined) parts.push(`Sugars ${formatGrams(nutrients.sugars)}g`);
  if (nutrients.saturatedFat !== undefined) parts.push(`Sat. fat ${formatGrams(nutrients.saturatedFat)}g`);
  if (nutrients.salt !== undefined) parts.push(`Salt ${roundSalt(nutrients.salt)}g`);
  if (options?.showAlcohol !== false && nutrients.alcohol !== undefined && nutrients.alcohol > 0) {
    parts.push(`Alcohol ${roundMacro(nutrients.alcohol)}g`);
  }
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
