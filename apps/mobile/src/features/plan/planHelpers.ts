import {
  computeEntryNutrition,
  computeTotalGrams,
  normalizePolish,
  pickExtendedNutrients,
  pickFoodHealthMetadata,
  resolveServing,
  roundKcal,
  roundMacro,
  scaleExtendedNutrients,
  type FoodItem,
  type SavedMealItem,
  type ServingOption,
} from "@diana/contracts";
import { generateId, type FrequentMealBundle, type FrequentMealItemSnapshot } from "@/store/foodLogEngine";

export type FrequentMealSortMode = "hour-frequency" | "frequency";

export type TimeOfDayFilter = "all" | "morning" | "midday" | "afternoon" | "evening";

export type FrequentMealFilters = {
  query: string;
  timeOfDay: TimeOfDayFilter;
  minKcal: number | null;
  maxKcal: number | null;
  minProtein: number | null;
  maxFat: number | null;
  maxCarbs: number | null;
};

export const EMPTY_FREQUENT_MEAL_FILTERS: FrequentMealFilters = {
  query: "",
  timeOfDay: "all",
  minKcal: null,
  maxKcal: null,
  minProtein: null,
  maxFat: null,
  maxCarbs: null,
};

export function parseFilterNumber(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function matchesTimeOfDay(hour: number, filter: TimeOfDayFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "morning":
      return hour < 11;
    case "midday":
      return hour >= 11 && hour <= 14;
    case "afternoon":
      return hour >= 15 && hour <= 17;
    case "evening":
      return hour >= 18;
  }
}

export function countActiveAdvancedFilters(filters: FrequentMealFilters): number {
  let count = 0;
  if (filters.timeOfDay !== "all") count += 1;
  if (filters.minKcal !== null) count += 1;
  if (filters.maxKcal !== null) count += 1;
  if (filters.minProtein !== null) count += 1;
  if (filters.maxFat !== null) count += 1;
  if (filters.maxCarbs !== null) count += 1;
  return count;
}

export function hasAnyActiveFilter(filters: FrequentMealFilters): boolean {
  return filters.query.trim().length > 0 || countActiveAdvancedFilters(filters) > 0;
}

export function filterFrequentMeals(
  bundles: readonly FrequentMealBundle[],
  filters: FrequentMealFilters,
): FrequentMealBundle[] {
  const normalizedQuery = normalizePolish(filters.query);
  const tokens = normalizedQuery ? normalizedQuery.split(" ").filter(Boolean) : [];

  return bundles.filter((bundle) => {
    if (!matchesTimeOfDay(bundle.typicalHour, filters.timeOfDay)) return false;
    if (filters.minKcal !== null && bundle.totals.kcal < filters.minKcal) return false;
    if (filters.maxKcal !== null && bundle.totals.kcal > filters.maxKcal) return false;
    if (filters.minProtein !== null && bundle.totals.protein < filters.minProtein) return false;
    if (filters.maxFat !== null && bundle.totals.fat > filters.maxFat) return false;
    if (filters.maxCarbs !== null && bundle.totals.carbs > filters.maxCarbs) return false;

    if (tokens.length > 0) {
      const haystack = normalizePolish(`${bundle.title} ${bundle.items.map((item) => item.name).join(" ")}`);
      for (const token of tokens) {
        if (!haystack.includes(token)) return false;
      }
    }

    return true;
  });
}

export function sortFrequentMeals(
  bundles: readonly FrequentMealBundle[],
  mode: FrequentMealSortMode = "hour-frequency",
): FrequentMealBundle[] {
  return [...bundles].sort((a, b) => {
    if (mode === "hour-frequency") {
      if (a.typicalHour !== b.typicalHour) return a.typicalHour - b.typicalHour;
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
    } else {
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
      if (a.typicalHour !== b.typicalHour) return a.typicalHour - b.typicalHour;
    }
    const aSaved = a.saved ? 1 : 0;
    const bSaved = b.saved ? 1 : 0;
    if (bSaved !== aSaved) return bSaved - aSaved;
    const recency = b.lastLoggedDate.localeCompare(a.lastLoggedDate);
    if (recency !== 0) return recency;
    return a.title.localeCompare(b.title);
  });
}

export function getSelectedBundles(
  bundles: readonly FrequentMealBundle[],
  selectedIds: ReadonlySet<string>,
): FrequentMealBundle[] {
  return bundles.filter((b) => selectedIds.has(b.id));
}

export function areAllBundlesSelected(
  bundles: readonly FrequentMealBundle[],
  selectedIds: ReadonlySet<string>,
): boolean {
  return bundles.length > 0 && bundles.every((b) => selectedIds.has(b.id));
}

export function toggleSelectAllBundles(
  bundles: readonly FrequentMealBundle[],
  selectedIds: ReadonlySet<string>,
): Set<string> {
  if (areAllBundlesSelected(bundles, selectedIds)) {
    return new Set();
  }
  return new Set(bundles.map((b) => b.id));
}

export function describeBulkRemoveAction(selectedBundles: readonly FrequentMealBundle[]): {
  label: string;
  icon: "trash" | "eyeOff";
  savedCount: number;
  hiddenCount: number;
} {
  let savedCount = 0;
  let hiddenCount = 0;
  for (const bundle of selectedBundles) {
    if (bundle.saved && bundle.savedMealId) savedCount += 1;
    else hiddenCount += 1;
  }
  if (savedCount > 0 && hiddenCount === 0) {
    return { label: "Delete", icon: "trash", savedCount, hiddenCount };
  }
  if (hiddenCount > 0 && savedCount === 0) {
    return { label: "Hide", icon: "eyeOff", savedCount, hiddenCount };
  }
  return { label: "Delete / Hide", icon: "trash", savedCount, hiddenCount };
}

export function describeBulkRemoveUndoLabel(savedCount: number, hiddenCount: number, singleTitle?: string): string {
  const total = savedCount + hiddenCount;
  if (total === 1 && singleTitle) {
    return savedCount === 1 ? `Deleted "${singleTitle}"` : `Hidden "${singleTitle}"`;
  }
  if (savedCount > 0 && hiddenCount === 0) {
    return `Deleted ${savedCount} saved ${savedCount === 1 ? "meal" : "meals"}`;
  }
  if (hiddenCount > 0 && savedCount === 0) {
    return `Hidden ${hiddenCount} frequent ${hiddenCount === 1 ? "meal" : "meals"}`;
  }
  return `Removed ${total} meals (${savedCount} deleted, ${hiddenCount} hidden)`;
}

export function bundleItemsToSavedMealItems(items: readonly FrequentMealItemSnapshot[]): SavedMealItem[] {
  return items.map((item) => ({
    id: generateId("smi"),
    foodId: item.foodId,
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    source: item.source,
    ...(item.aiRecognized ? { aiRecognized: true } : {}),
    servingId: item.servingId,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
    totalGrams: item.totalGrams,
    kcal: item.kcal,
    protein: item.protein,
    fat: item.fat,
    carbs: item.carbs,
    ...pickExtendedNutrients(item),
    ...(item.glycemicIndex !== undefined ? { glycemicIndex: item.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(item),
  }));
}

export function foodToSavedMealItem(food: FoodItem, servingId?: string, amountOverride?: number): SavedMealItem {
  const serving = resolveServing(food, servingId ?? food.defaultServingId);
  const amount = Math.max(0.1, amountOverride ?? food.defaultAmount);
  const totalGrams = computeTotalGrams(serving.grams, amount);
  const macros = computeEntryNutrition(food.per100g, totalGrams);
  return {
    id: generateId("smi"),
    foodId: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    source: food.source,
    ...(food.aiRecognized ? { aiRecognized: true } : {}),
    servingId: serving.id,
    servingLabel: serving.label,
    servingGrams: serving.grams,
    amount,
    totalGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
    ...pickExtendedNutrients(macros),
    ...(food.glycemicIndex !== undefined ? { glycemicIndex: food.glycemicIndex } : {}),
    ...pickFoodHealthMetadata(food),
  };
}

export function stepSavedMealItem(item: SavedMealItem, direction: -1 | 1): SavedMealItem {
  const step = item.servingId === "g" ? 25 : 0.5;
  const minAmount = item.servingId === "g" ? 1 : 0.1;
  const rawNext = Math.round((item.amount + direction * step) * 10) / 10;
  const nextAmount = direction < 0 ? Math.min(item.amount, Math.max(minAmount, rawNext)) : Math.max(minAmount, rawNext);
  const nextTotalGrams = Math.max(0.1, computeTotalGrams(item.servingGrams, nextAmount));
  const ratio = item.totalGrams > 0 ? nextTotalGrams / item.totalGrams : item.amount > 0 ? nextAmount / item.amount : 1;
  return {
    ...item,
    amount: nextAmount,
    totalGrams: nextTotalGrams,
    kcal: roundKcal(item.kcal * ratio),
    protein: roundMacro(item.protein * ratio),
    fat: roundMacro(item.fat * ratio),
    carbs: roundMacro(item.carbs * ratio),
    ...scaleExtendedNutrients(item, ratio),
  };
}

export function cycleSavedMealItemUnit(item: SavedMealItem, options: readonly ServingOption[]): SavedMealItem {
  if (item.source === "quick-add" || options.length <= 1) return item;
  const currentIdx = options.findIndex((o) => o.id === item.servingId);
  const nextOpt = options[(currentIdx + 1) % options.length];
  if (!nextOpt) return item;
  const converted = nextOpt.grams > 0 ? item.totalGrams / nextOpt.grams : item.amount;
  const nextAmount =
    nextOpt.id === "g" || nextOpt.label === "g"
      ? Math.max(1, Math.round(converted))
      : Math.max(0.1, Math.round(converted * 10) / 10);
  const nextTotalGrams = Math.max(0.1, computeTotalGrams(nextOpt.grams, nextAmount));
  const ratio = item.totalGrams > 0 ? nextTotalGrams / item.totalGrams : 1;

  return {
    ...item,
    servingId: nextOpt.id,
    servingLabel: nextOpt.label,
    servingGrams: nextOpt.grams,
    amount: nextAmount,
    totalGrams: nextTotalGrams,
    kcal: roundKcal(item.kcal * ratio),
    protein: roundMacro(item.protein * ratio),
    fat: roundMacro(item.fat * ratio),
    carbs: roundMacro(item.carbs * ratio),
    ...scaleExtendedNutrients(item, ratio),
  };
}
