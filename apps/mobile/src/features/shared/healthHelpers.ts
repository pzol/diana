import {
  computeMealGlycemicSummary,
  evaluateMealHealth,
  pickFoodHealthMetadata,
  type FoodEntry,
  type FoodItem,
  type HealthPreferences,
  type Macros,
  type MealGlycemicSummary,
  type MealHealthEntryInput,
  type MealHealthSummary,
  type RecentFood,
} from "@diana/contracts";
import { findCandidateFoods, toGlycemicMealItems } from "./glycemicHelpers";

export type HealthResolvableMealItem = Pick<
  FoodEntry,
  | "foodId"
  | "name"
  | "brand"
  | "source"
  | "totalGrams"
  | "kcal"
  | "protein"
  | "fat"
  | "carbs"
  | "fiber"
  | "sugars"
  | "saturatedFat"
  | "salt"
  | "alcohol"
  | "glycemicIndex"
  | "novaGroup"
  | "allergens"
  | "traces"
  | "dietaryTags"
  | "ingredientMetadataSource"
>;

export function hasActiveHealthPreferences(preferences: HealthPreferences): boolean {
  return preferences.enabledProfiles.length > 0 || preferences.enabledAllergens.length > 0;
}

function hasAnyHealthMetadata(
  food: Partial<Pick<FoodItem, "novaGroup" | "allergens" | "traces" | "dietaryTags">>,
): boolean {
  return (
    food.novaGroup !== undefined ||
    (food.allergens !== undefined && food.allergens.length > 0) ||
    (food.traces !== undefined && food.traces.length > 0) ||
    (food.dietaryTags !== undefined && food.dietaryTags.length > 0)
  );
}

export function evaluateMealHealthForItems(input: {
  items: readonly HealthResolvableMealItem[];
  preferences: HealthPreferences;
  mealGlycemic?: MealGlycemicSummary | null;
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
}): MealHealthSummary | null {
  if (input.items.length === 0 || !hasActiveHealthPreferences(input.preferences)) {
    return null;
  }

  const recents = input.recents ?? [];
  const customFoods = input.customFoods ?? [];

  const entries: MealHealthEntryInput[] = input.items.map((item) => {
    const candidates = findCandidateFoods(item.foodId, recents, customFoods);
    const category = candidates.find((c) => c.category)?.category;
    const healthMeta =
      item.ingredientMetadataSource !== undefined
        ? pickFoodHealthMetadata(item)
        : pickFoodHealthMetadata(
            candidates.find((c) => c.ingredientMetadataSource !== undefined) ??
              candidates.find(hasAnyHealthMetadata) ??
              item,
          );

    return {
      name: item.name,
      ...(item.brand ? { brand: item.brand } : {}),
      ...(category ? { category } : {}),
      source: item.source,
      totalGrams: item.totalGrams,
      kcal: item.kcal,
      protein: item.protein,
      fat: item.fat,
      carbs: item.carbs,
      ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
      ...(item.sugars !== undefined ? { sugars: item.sugars } : {}),
      ...(item.saturatedFat !== undefined ? { saturatedFat: item.saturatedFat } : {}),
      ...(item.salt !== undefined ? { salt: item.salt } : {}),
      ...(item.alcohol !== undefined ? { alcohol: item.alcohol } : {}),
      ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
      ...healthMeta,
    };
  });

  return evaluateMealHealth({
    entries,
    preferences: input.preferences,
    ...(input.mealGlycemic !== undefined ? { mealGlycemic: input.mealGlycemic } : {}),
  });
}

export function evaluateSingleEntryHealth(input: {
  item: HealthResolvableMealItem;
  preferences: HealthPreferences;
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
}): MealHealthSummary | null {
  if (!hasActiveHealthPreferences(input.preferences)) {
    return null;
  }

  const mealGlycemic = computeMealGlycemicSummary(toGlycemicMealItems([input.item], input.recents, input.customFoods));

  return evaluateMealHealthForItems({
    items: [input.item],
    preferences: input.preferences,
    mealGlycemic,
    recents: input.recents,
    customFoods: input.customFoods,
  });
}

export function evaluateFoodItemHealth(input: {
  food: FoodItem;
  totalGrams: number;
  nutrition: Macros;
  preferences: HealthPreferences;
}): MealHealthSummary | null {
  if (!hasActiveHealthPreferences(input.preferences) || !Number.isFinite(input.totalGrams) || input.totalGrams <= 0) {
    return null;
  }

  const entry: MealHealthEntryInput = {
    name: input.food.name,
    ...(input.food.brand ? { brand: input.food.brand } : {}),
    ...(input.food.category ? { category: input.food.category } : {}),
    source: input.food.source,
    totalGrams: input.totalGrams,
    kcal: input.nutrition.kcal,
    protein: input.nutrition.protein,
    fat: input.nutrition.fat,
    carbs: input.nutrition.carbs,
    ...(input.nutrition.fiber !== undefined ? { fiber: input.nutrition.fiber } : {}),
    ...(input.nutrition.sugars !== undefined ? { sugars: input.nutrition.sugars } : {}),
    ...(input.nutrition.saturatedFat !== undefined ? { saturatedFat: input.nutrition.saturatedFat } : {}),
    ...(input.nutrition.salt !== undefined ? { salt: input.nutrition.salt } : {}),
    ...(input.nutrition.alcohol !== undefined ? { alcohol: input.nutrition.alcohol } : {}),
    ...(input.food.glycemicIndex !== undefined ? { glycemicIndex: input.food.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(input.food),
  };

  return evaluateMealHealth({
    entries: [entry],
    preferences: input.preferences,
  });
}
