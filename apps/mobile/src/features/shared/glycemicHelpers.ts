import {
  classifyFoodGlBand,
  classifyGiBand,
  computeAvailableCarbs,
  computeFoodGlycemicLoad,
  estimateFoodGlycemicIndex,
  normalizeGlycemicIndex,
  POLISH_FOOD_STAPLES,
  resolveMealItemGi,
  type FoodEntry,
  type FoodItem,
  type GlycemicBand,
  type GlycemicIndexEstimate,
  type GlycemicMealItemInput,
  type RecentFood,
} from "@diana/contracts";

export type GlycemicResolvableItem = Pick<
  FoodEntry,
  "foodId" | "name" | "totalGrams" | "carbs" | "fiber" | "sugars" | "source" | "glycemicIndex"
> &
  Partial<Pick<FoodEntry, "kcal" | "protein" | "fat">>;

export interface FoodPortionGlycemic {
  gi: number;
  gl: number;
  giBand: GlycemicBand;
  glBand: GlycemicBand;
  isEstimated: boolean;
}

export function findCandidateFoods(
  foodId: string,
  recents: readonly RecentFood[],
  customFoods: readonly FoodItem[],
): FoodItem[] {
  const candidates: FoodItem[] = [];
  const custom = customFoods.find((f) => f.id === foodId);
  if (custom) candidates.push(custom);
  const recent = recents.find((r) => r.food.id === foodId)?.food;
  if (recent) candidates.push(recent);
  const staple = POLISH_FOOD_STAPLES.find((f) => f.id === foodId);
  if (staple) candidates.push(staple);
  return candidates;
}

function findCandidateMetadata(
  foodId: string,
  recents: readonly RecentFood[],
  customFoods: readonly FoodItem[],
): { gi?: number; category?: string } {
  const candidates = findCandidateFoods(foodId, recents, customFoods);

  let category: string | undefined;
  for (const candidate of candidates) {
    if (!category && candidate.category) category = candidate.category;
    const gi = normalizeGlycemicIndex(candidate.glycemicIndex);
    if (gi !== undefined) {
      return { gi, ...(category ? { category } : {}) };
    }
  }

  return category ? { category } : {};
}

export function formatGlycemicBandLabel(band: GlycemicBand): string {
  switch (band) {
    case "low":
      return "Low";
    case "medium":
      return "Med";
    case "high":
      return "High";
  }
}

export function formatGlycemicLoad(gl: number): string {
  if (!Number.isFinite(gl)) return "0";
  const rounded = Math.round(Math.max(0, gl) * 10) / 10;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

export function parseOptionalGlycemicIndex(raw: string): { value: number | undefined; valid: boolean } {
  const trimmed = raw.trim().replace(",", ".");
  if (trimmed === "") return { value: undefined, valid: true };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    return { value: undefined, valid: false };
  }
  return { value: Math.round(parsed), valid: true };
}

/**
 * Resolves a logged entry's intrinsic GI (0–100):
 * 1. Explicit `entry.glycemicIndex`.
 * 2. Explicit `glycemicIndex` on matching food in `customFoods` -> `recents` -> `POLISH_FOOD_STAPLES`.
 * 3. Deterministic estimator from `@diana/contracts` via `resolveMealItemGi`.
 */
export function resolveEntryGlycemicIndex(
  entry: GlycemicResolvableItem,
  recents: readonly RecentFood[] = [],
  customFoods: readonly FoodItem[] = [],
): GlycemicIndexEstimate | null {
  const [mealItem] = toGlycemicMealItems([entry], recents, customFoods);
  if (!mealItem) return null;
  return resolveMealItemGi(mealItem);
}

/**
 * Resolves GI and live portion-scaled GL for a `FoodItem` at a given gram weight.
 */
export function resolveFoodItemGlycemic(food: FoodItem, totalGrams: number): FoodPortionGlycemic | null {
  const estimate = estimateFoodGlycemicIndex({
    name: food.name,
    category: food.category,
    glycemicIndex: food.glycemicIndex,
    per100g: food.per100g,
    source: food.source,
  });
  if (!estimate) return null;

  const safeGrams = Number.isFinite(totalGrams) ? Math.max(0, totalGrams) : 0;
  const factor = safeGrams / 100;
  const portionCarbs = Math.max(0, food.per100g.carbs) * factor;
  const portionFiber = food.per100g.fiber !== undefined ? Math.max(0, food.per100g.fiber) * factor : undefined;
  const availableCarbs = computeAvailableCarbs(portionCarbs, portionFiber, food.source);
  const gl = computeFoodGlycemicLoad(estimate.gi, availableCarbs);

  return {
    gi: estimate.gi,
    gl,
    giBand: classifyGiBand(estimate.gi),
    glBand: classifyFoodGlBand(gl),
    isEstimated: estimate.isEstimated,
  };
}

export function toGlycemicMealItems(
  items: readonly GlycemicResolvableItem[],
  recents: readonly RecentFood[] = [],
  customFoods: readonly FoodItem[] = [],
): GlycemicMealItemInput[] {
  return items.map((item) => {
    const explicitGi = normalizeGlycemicIndex(item.glycemicIndex);
    const candidate = findCandidateMetadata(item.foodId, recents, customFoods);
    const resolvedGi = explicitGi ?? candidate.gi;

    return {
      name: item.name,
      totalGrams: item.totalGrams,
      carbs: item.carbs,
      ...(item.fiber !== undefined ? { fiber: item.fiber } : {}),
      ...(item.sugars !== undefined ? { sugars: item.sugars } : {}),
      ...(item.kcal !== undefined ? { kcal: item.kcal } : {}),
      ...(item.protein !== undefined ? { protein: item.protein } : {}),
      ...(item.fat !== undefined ? { fat: item.fat } : {}),
      source: item.source,
      ...(candidate.category ? { category: candidate.category } : {}),
      ...(resolvedGi !== undefined ? { glycemicIndex: resolvedGi } : {}),
    };
  });
}
