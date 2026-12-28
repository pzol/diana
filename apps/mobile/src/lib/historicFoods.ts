import {
  EXTENDED_NUTRIENT_KEYS,
  pickFoodHealthMetadata,
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  scaleExtendedNutrients,
  scoreFoodMatch,
  type FoodEntry,
  type FoodItem,
  type Macros,
  type RecentFood,
  type ServingOption,
} from "@diana/contracts";

export type LoggedFoodOrigin = "recent" | "history";

export type LoggedFoodRecord = RecentFood & {
  origin: LoggedFoodOrigin;
};

type HistoricAccumulator = {
  latestEntry: FoodEntry;
  useCount: number;
  servingsById: Map<string, ServingOption>;
};

function sanitizePer100g(entry: FoodEntry): Macros {
  const factor = entry.totalGrams > 0 ? 100 / entry.totalGrams : 1;
  const clamp = (value: number, max: number, roundFn: (n: number) => number): number => {
    const scaled = value * factor;
    if (!Number.isFinite(scaled) || scaled <= 0) return 0;
    return Math.min(max, roundFn(scaled));
  };
  const scaledExtended = scaleExtendedNutrients(entry, factor);
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    const val = scaledExtended[key];
    if (val !== undefined) {
      scaledExtended[key] = Math.min(1000, val);
    }
  }
  return {
    kcal: clamp(entry.kcal, 10_000, roundKcal),
    protein: clamp(entry.protein, 1000, roundMacro),
    fat: clamp(entry.fat, 1000, roundMacro),
    carbs: clamp(entry.carbs, 1000, roundMacro),
    ...scaledExtended,
  };
}

function buildHistoricFoodItem(acc: HistoricAccumulator, knownFood: FoodItem | undefined): FoodItem {
  const latest = acc.latestEntry;
  const safeServingGrams = latest.servingGrams > 0 ? latest.servingGrams : 100;
  const safeAmount = latest.amount > 0 ? latest.amount : 1;

  if (knownFood) {
    const hasLatestServing = knownFood.servings.some((s) => s.id === latest.servingId);
    const shouldAddAiBadge = Boolean(latest.aiRecognized && !knownFood.aiRecognized);
    const shouldCopyGi = latest.glycemicIndex !== undefined && knownFood.glycemicIndex === undefined;
    const shouldCopyHealth =
      knownFood.ingredientMetadataSource === undefined && latest.ingredientMetadataSource !== undefined;
    if (hasLatestServing && !shouldAddAiBadge && !shouldCopyGi && !shouldCopyHealth) {
      return knownFood;
    }
    return {
      ...knownFood,
      ...(shouldAddAiBadge ? { aiRecognized: true } : {}),
      ...(shouldCopyGi ? { glycemicIndex: latest.glycemicIndex } : {}),
      ...(shouldCopyHealth ? pickFoodHealthMetadata(latest) : {}),
      ...(hasLatestServing
        ? {}
        : {
            servings: [
              ...knownFood.servings,
              { id: latest.servingId, label: latest.servingLabel, grams: safeServingGrams },
            ],
          }),
    };
  }

  const servings: ServingOption[] = [{ id: latest.servingId, label: latest.servingLabel, grams: safeServingGrams }];
  const seen = new Set<string>([latest.servingId]);

  for (const option of acc.servingsById.values()) {
    if (!seen.has(option.id)) {
      seen.add(option.id);
      servings.push(option);
    }
  }

  if (latest.source !== "quick-add" && !seen.has("g")) {
    servings.push({ id: "g", label: "g", grams: 1 });
  }

  return {
    id: latest.foodId,
    name: latest.name,
    ...(latest.brand ? { brand: latest.brand } : {}),
    source: latest.source,
    ...(latest.aiRecognized ? { aiRecognized: true } : {}),
    per100g: sanitizePer100g(latest),
    ...(latest.glycemicIndex !== undefined ? { glycemicIndex: latest.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(latest),
    servings,
    defaultServingId: latest.servingId,
    defaultAmount: safeAmount,
  };
}

function enrichRecentFoodFromStaple(food: FoodItem, staple: FoodItem | undefined): FoodItem {
  if (!staple) return food;
  let patched: Partial<Macros> | null = null;
  for (const key of EXTENDED_NUTRIENT_KEYS) {
    if (food.per100g[key] === undefined && staple.per100g[key] !== undefined) {
      if (!patched) patched = {};
      patched[key] = staple.per100g[key];
    }
  }
  if (!patched) return food;
  return {
    ...food,
    per100g: {
      ...food.per100g,
      ...patched,
    },
  };
}

/**
 * Combines active `recents` with older historic foods reconstructed from `entries`
 * (including foods evicted past `MAX_RECENTS` or imported from MacroFactor history).
 * Ordered most-recently-used first.
 */
export function buildLoggedFoodCatalog(
  recents: readonly RecentFood[],
  entries: readonly FoodEntry[],
  customFoods: readonly FoodItem[] = [],
): LoggedFoodRecord[] {
  const staplesById = new Map<string, FoodItem>();
  for (const staple of POLISH_FOOD_STAPLES) staplesById.set(staple.id, staple);

  const recentIds = new Set<string>();
  const catalog: LoggedFoodRecord[] = [];

  for (const recent of recents) {
    if (recentIds.has(recent.food.id)) continue;
    recentIds.add(recent.food.id);
    const enrichedFood = enrichRecentFoodFromStaple(recent.food, staplesById.get(recent.food.id));
    catalog.push({ ...recent, food: enrichedFood, origin: "recent" });
  }

  if (entries.length === 0) {
    return catalog;
  }

  const knownById = new Map<string, FoodItem>(staplesById);
  for (const custom of customFoods) knownById.set(custom.id, custom);

  const historicByFoodId = new Map<string, HistoricAccumulator>();

  for (const entry of entries) {
    if (recentIds.has(entry.foodId)) continue;

    const servingOption: ServingOption = {
      id: entry.servingId,
      label: entry.servingLabel,
      grams: entry.servingGrams > 0 ? entry.servingGrams : 100,
    };

    const existing = historicByFoodId.get(entry.foodId);
    if (!existing) {
      historicByFoodId.set(entry.foodId, {
        latestEntry: entry,
        useCount: 1,
        servingsById: new Map([[servingOption.id, servingOption]]),
      });
      continue;
    }

    existing.useCount += 1;
    if (!existing.servingsById.has(servingOption.id)) {
      existing.servingsById.set(servingOption.id, servingOption);
    }
    if (entry.loggedAt.localeCompare(existing.latestEntry.loggedAt) >= 0) {
      existing.latestEntry = entry;
    }
  }

  for (const [foodId, acc] of historicByFoodId) {
    const latest = acc.latestEntry;
    const food = buildHistoricFoodItem(acc, knownById.get(foodId));
    catalog.push({
      food,
      lastServingId: latest.servingId,
      lastAmount: latest.amount > 0 ? latest.amount : 1,
      lastUsedAt: latest.loggedAt,
      useCount: acc.useCount,
      origin: "history",
    });
  }

  return catalog.sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}

/**
 * Searches combined recent + historic logged foods by query using Polish-aware scoring.
 * When `query` is empty, returns the top `emptyLimit` most recently used foods.
 */
export function searchLoggedFoods(
  catalog: readonly LoggedFoodRecord[],
  rawQuery: string,
  options?: { emptyLimit?: number; searchLimit?: number },
): LoggedFoodRecord[] {
  const trimmed = rawQuery.trim();
  const emptyLimit = options?.emptyLimit ?? 15;
  const searchLimit = options?.searchLimit ?? 25;

  if (!trimmed) {
    return catalog.slice(0, emptyLimit);
  }

  return catalog
    .map((item) => ({ item, score: scoreFoodMatch(item.food, trimmed) }))
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || b.item.lastUsedAt.localeCompare(a.item.lastUsedAt))
    .slice(0, searchLimit)
    .map((hit) => hit.item);
}
