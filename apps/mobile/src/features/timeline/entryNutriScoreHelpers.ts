import {
  aggregateMealNutriScoreInput,
  computeMealNutriScore,
  type FoodEntry,
  type FoodItem,
  type MealNutriScoreInput,
  type MealNutriScoreResult,
  type NutriScoreSystem,
  type RecentFood,
} from "@diana/contracts";
import { resolveEntryExtendedNutrients } from "../shared/extendedNutrientsHelpers";

export function computePreviewNutriScore(
  preview: MealNutriScoreInput,
  system: NutriScoreSystem,
): MealNutriScoreResult | null {
  return computeMealNutriScore(aggregateMealNutriScoreInput([preview]), system);
}

export function computeEntryNutriScore(
  entry: FoodEntry,
  system: NutriScoreSystem,
  recents: readonly RecentFood[] = [],
  customFoods: readonly FoodItem[] = [],
): MealNutriScoreResult | null {
  if (system === "off") {
    return null;
  }
  const extended = resolveEntryExtendedNutrients(entry, entry.totalGrams, recents, customFoods);
  return computePreviewNutriScore(
    {
      totalGrams: entry.totalGrams,
      kcal: entry.kcal,
      protein: entry.protein,
      fat: entry.fat,
      carbs: entry.carbs,
      fiber: extended.fiber,
      sugars: extended.sugars,
      saturatedFat: extended.saturatedFat,
      salt: extended.salt,
    },
    system,
  );
}
