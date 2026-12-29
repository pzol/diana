import {
  ALLERGEN_META,
  HEALTH_PROFILE_META,
  computeMealGlycemicSummary,
  evaluateMealHealth,
  pickFoodHealthMetadata,
  type FoodEntry,
  type FoodItem,
  type HealthPreferences,
  type HealthProfileStatus,
  type Macros,
  type MealGlycemicSummary,
  type MealHealthBadgeTone,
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

export type CompactHealthChip = {
  key: string;
  label: string;
  tone: MealHealthBadgeTone;
};

export type CompactHealthSignals = {
  chips: readonly CompactHealthChip[];
  attentionCount: number;
  hasDanger: boolean;
};

const MAX_ALLERGENS_PER_CHIP = 3;

function formatCappedAllergens(labels: readonly string[]): string {
  if (labels.length <= MAX_ALLERGENS_PER_CHIP) {
    return labels.join(", ");
  }
  const visible = labels.slice(0, MAX_ALLERGENS_PER_CHIP).join(", ");
  return `${visible} +${labels.length - MAX_ALLERGENS_PER_CHIP}`;
}

function attentionForProfileStatus(status: HealthProfileStatus): { tone: "danger" | "warning"; word: string } | null {
  switch (status) {
    case "avoid":
      return { tone: "danger", word: "Avoid" };
    case "limit":
      return { tone: "danger", word: "Limit" };
    case "check-label":
      return { tone: "warning", word: "Check" };
    case "moderate":
      return { tone: "warning", word: "Watch" };
    case "supportive":
    case "safe":
      return null;
  }
}

export function buildCompactHealthSignals(summary: MealHealthSummary): CompactHealthSignals {
  const containsLabels: string[] = [];
  const tracesLabels: string[] = [];
  const unverifiedLabels: string[] = [];

  for (const alert of summary.allergenAlerts) {
    const shortLabel = ALLERGEN_META[alert.allergenId].shortLabel;
    switch (alert.status) {
      case "contains":
        containsLabels.push(shortLabel);
        break;
      case "traces":
        tracesLabels.push(shortLabel);
        break;
      case "unverified":
        unverifiedLabels.push(shortLabel);
        break;
      case "clear":
        break;
    }
  }

  const allergenChips: CompactHealthChip[] = [];
  if (containsLabels.length > 0) {
    allergenChips.push({
      key: "allergen-contains",
      label: `! Contains: ${formatCappedAllergens(containsLabels)}`,
      tone: "danger",
    });
  }
  if (tracesLabels.length > 0) {
    allergenChips.push({
      key: "allergen-traces",
      label: `Traces: ${formatCappedAllergens(tracesLabels)}`,
      tone: "warning",
    });
  }
  if (unverifiedLabels.length > 0) {
    allergenChips.push({
      key: "allergen-unverified",
      label: `Check label: ${formatCappedAllergens(unverifiedLabels)}`,
      tone: "warning",
    });
  }

  const dangerProfileChips: CompactHealthChip[] = [];
  const warningProfileChips: CompactHealthChip[] = [];
  let okCount = 0;

  for (const rating of summary.profileRatings) {
    const attention = attentionForProfileStatus(rating.status);
    if (!attention) {
      okCount += 1;
      continue;
    }
    const chip: CompactHealthChip = {
      key: `profile-${rating.profileId}`,
      label: `${HEALTH_PROFILE_META[rating.profileId].shortLabel}: ${attention.word}`,
      tone: attention.tone,
    };
    if (attention.tone === "danger") {
      dangerProfileChips.push(chip);
    } else {
      warningProfileChips.push(chip);
    }
  }

  const chips: CompactHealthChip[] = [...allergenChips, ...dangerProfileChips, ...warningProfileChips];
  if (okCount > 0) {
    chips.push({
      key: "supportive-ok",
      label: `✓ ${okCount} OK`,
      tone: "success",
    });
  } else if (chips.length === 0 && summary.allergenAlerts.length > 0) {
    chips.push({
      key: "allergens-clear",
      label: "✓ Allergens clear",
      tone: "success",
    });
  }

  return {
    chips,
    attentionCount: allergenChips.length + dangerProfileChips.length + warningProfileChips.length,
    hasDanger: chips.some((chip) => chip.tone === "danger"),
  };
}
