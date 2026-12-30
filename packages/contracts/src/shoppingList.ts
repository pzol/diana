import { z } from "zod";
import { shiftDateKey } from "./nutrition";
import { normalizePolish } from "./polishText";
import { DateKeySchema } from "./schemas";
import type { DateKey, FoodEntry } from "./schemas";
import { getWeekDateKeys, getWeekStartDateKey, resolveWeekDayMeals } from "./weekPlan";
import type { WeekPlan, WeekPlanMealItemSnapshot } from "./weekPlan";
import { isCountableMealItem } from "./weekPlanScaling";

// ---------------------------------------------------------------------------
// Schemas & Constants
// ---------------------------------------------------------------------------

export const ShoppingAisleSchema = z.enum([
  "produce",
  "dairy-eggs",
  "meat-fish",
  "bakery",
  "pantry-dry",
  "frozen",
  "drinks",
  "other",
]);
export type ShoppingAisle = z.infer<typeof ShoppingAisleSchema>;

export const SHOPPING_AISLE_ORDER: readonly ShoppingAisle[] = [
  "produce",
  "dairy-eggs",
  "meat-fish",
  "bakery",
  "pantry-dry",
  "frozen",
  "drinks",
  "other",
];

export const SHOPPING_AISLE_LABELS: Readonly<Record<ShoppingAisle, string>> = {
  "produce": "Produce",
  "dairy-eggs": "Dairy & Eggs",
  "meat-fish": "Meat & Fish",
  "bakery": "Bakery",
  "pantry-dry": "Pantry & Dry",
  "frozen": "Frozen",
  "drinks": "Drinks",
  "other": "Other",
};

export const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const ShoppingListViewModeSchema = z.enum(["aisle", "meal"]);
export type ShoppingListViewMode = z.infer<typeof ShoppingListViewModeSchema>;

export const ShoppingItemStatusSchema = z.enum(["to-buy", "need-more", "acquired", "no-longer-needed"]);
export type ShoppingItemStatus = z.infer<typeof ShoppingItemStatusSchema>;

export const ShoppingItemMealContributionSchema = z.object({
  sourceKind: z.enum(["week-plan", "added-meal", "added-item"]),
  sourceId: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  mealCount: z.number().int().min(0),
  grams: z.number().min(0),
  count: z.number().min(0).optional(),
});
export type ShoppingItemMealContribution = z.infer<typeof ShoppingItemMealContributionSchema>;

export const ShoppingAcquiredRecordSchema = z.object({
  grams: z.number().min(0),
  count: z.number().min(0).optional(),
  name: z.string().min(1).max(200),
  aisle: ShoppingAisleSchema.optional(),
  coveredDates: z.array(DateKeySchema).max(31).optional(),
  acquiredByMealSource: z.record(z.string().min(1).max(200), z.number().min(0)).optional(),
  checkedByOwnerId: z.string().min(1).max(200).optional(),
  checkedByName: z.string().min(1).max(200).optional(),
  updatedAt: z.string().min(1).max(100),
});
export type ShoppingAcquiredRecord = z.infer<typeof ShoppingAcquiredRecordSchema>;

export const ShoppingManualItemSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  quantityLabel: z.string().min(1).max(200).optional(),
  foodId: z.string().min(1).max(200).optional(),
  grams: z.number().min(0).optional(),
  count: z.number().min(0).optional(),
  unitLabel: z.string().min(1).max(100).optional(),
  aisle: ShoppingAisleSchema,
  checked: z.boolean(),
  addedByOwnerId: z.string().min(1).max(200).optional(),
  addedByName: z.string().min(1).max(200).optional(),
  checkedByOwnerId: z.string().min(1).max(200).optional(),
  checkedByName: z.string().min(1).max(200).optional(),
  createdAt: z.string().min(1).max(100),
  updatedAt: z.string().min(1).max(100).optional(),
});
export type ShoppingManualItem = z.infer<typeof ShoppingManualItemSchema>;

export const ShoppingAddedMealIngredientSchema = z.object({
  foodId: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  grams: z.number().min(0),
  count: z.number().min(0).optional(),
  unitLabel: z.string().min(1).max(100).optional(),
  aisle: ShoppingAisleSchema.optional(),
  isCooked: z.boolean().optional(),
});
export type ShoppingAddedMealIngredient = z.infer<typeof ShoppingAddedMealIngredientSchema>;

export const ShoppingAddedMealSchema = z.object({
  id: z.string().min(1).max(200),
  sourceKind: z.enum(["recipe", "saved-meal", "frequent-meal"]),
  sourceId: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  multiplierLabel: z.string().min(1).max(200),
  servings: z.number().positive().optional(),
  batches: z.number().positive().optional(),
  ingredients: z.array(ShoppingAddedMealIngredientSchema).max(100),
  addedByOwnerId: z.string().min(1).max(200).optional(),
  addedByName: z.string().min(1).max(200).optional(),
  createdAt: z.string().min(1).max(100),
});
export type ShoppingAddedMeal = z.infer<typeof ShoppingAddedMealSchema>;

export const ShoppingDismissedRecordSchema = z.object({
  key: z.string().min(1).max(200),
  foodId: z.string().min(1).max(200).optional(),
  name: z.string().min(1).max(200),
  aisle: ShoppingAisleSchema,
  dismissedRequiredGrams: z.number().min(0),
  reason: z.enum(["already-have", "removed"]),
  plannedGrams: z.number().min(0).optional(),
  addedMealGrams: z.number().min(0).optional(),
  addedMealCount: z.number().int().min(0).optional(),
  mealContributions: z.array(ShoppingItemMealContributionSchema).max(100).optional(),
  dismissedByOwnerId: z.string().min(1).max(200).optional(),
  dismissedByName: z.string().min(1).max(200).optional(),
  dismissedAt: z.string().min(1).max(100),
});
export type ShoppingDismissedRecord = z.infer<typeof ShoppingDismissedRecordSchema>;

export const ShoppingTripRecordSchema = z.object({
  rangeStart: DateKeySchema,
  rangeEnd: DateKeySchema,
  listStartedAt: z.string().min(1).optional(),
  eatenBeforeStartKeys: z.array(z.string().min(1)).optional(),
  countedManualEntryIds: z.array(z.string().min(1)).optional(),
  droppedCoveredDates: z.array(DateKeySchema).optional(),
  acquiredByKey: z.record(z.string(), ShoppingAcquiredRecordSchema),
  dismissedByKey: z.record(z.string(), ShoppingDismissedRecordSchema).optional(),
  updatedAt: z.string().min(1),
});
export type ShoppingTripRecord = z.infer<typeof ShoppingTripRecordSchema>;

export const ShoppingListRecordSchema = z.object({
  weekKey: DateKeySchema,
  rangeStart: DateKeySchema.optional(),
  rangeEnd: DateKeySchema.optional(),
  listStartedAt: z.string().min(1).optional(),
  eatenBeforeStartKeys: z.array(z.string().min(1)).optional(),
  countedManualEntryIds: z.array(z.string().min(1)).optional(),
  acquiredByKey: z.record(z.string(), ShoppingAcquiredRecordSchema),
  dismissedByKey: z.record(z.string(), ShoppingDismissedRecordSchema).optional(),
  tripsByRange: z.record(z.string(), ShoppingTripRecordSchema).optional(),
  roundUpRecipeIds: z.array(z.string().min(1)),
  manualItems: z.array(ShoppingManualItemSchema),
  addedMeals: z.array(ShoppingAddedMealSchema).optional(),
  updatedAt: z.string().min(1),
});
export type ShoppingListRecord = z.infer<typeof ShoppingListRecordSchema>;

export const ShoppingListStateSchema = z.object({
  listsByWeek: z.record(DateKeySchema, ShoppingListRecordSchema),
  aisleOverrides: z.record(z.string(), ShoppingAisleSchema),
  viewMode: ShoppingListViewModeSchema.optional(),
});
export type ShoppingListState = z.infer<typeof ShoppingListStateSchema>;

// ---------------------------------------------------------------------------
// View Types
// ---------------------------------------------------------------------------

export type ShoppingMealGroupItem = {
  key: string;
  foodId?: string;
  name: string;
  aisle: ShoppingAisle;
  grams: number;
  requiredLabel: string;
  totalRequiredGrams: number;
  acquiredGrams: number;
  checked: boolean;
  partialAcquiredGrams?: number;
  status: ShoppingItemStatus;
  checkedByOwnerId?: string;
  checkedByName?: string;
  isCooked: boolean;
};

export type ShoppingMealGroup = {
  id: string;
  sourceKind: "week-plan" | "added-meal";
  sourceId: string;
  title: string;
  subtitle: string;
  multiplierLabel?: string;
  addedByName?: string;
  items: ShoppingMealGroupItem[];
  totalItems: number;
  boughtCount: number;
  toBuyCount: number;
};

export type ShoppingHiddenItem = {
  key: string;
  foodId?: string;
  name: string;
  aisle: ShoppingAisle;
  requiredGrams: number;
  requiredLabel: string;
  reason: "already-have" | "removed";
  plannedGrams?: number;
  addedMealGrams?: number;
  addedMealCount?: number;
  mealContributions?: ShoppingItemMealContribution[];
  dismissedByOwnerId?: string;
  dismissedByName?: string;
  dismissedAt: string;
};

export type ShoppingListViewItem = {
  key: string;
  foodId?: string;
  name: string;
  aisle: ShoppingAisle;
  requiredGrams: number;
  requiredLabel: string;
  countablePieces?: number;
  hasMixedUnknownUnits: boolean;
  isCooked: boolean;
  mealCount: number;
  plannedGrams: number;
  addedMealGrams: number;
  manualAddedGrams?: number;
  addedMealCount: number;
  mealContributions: ShoppingItemMealContribution[];
  acquiredGrams: number;
  acquiredCount?: number;
  droppedEatenGrams?: number;
  droppedEatenCount?: number;
  uncoveredEatenGrams?: number;
  uncoveredEatenCount?: number;
  status: ShoppingItemStatus;
  deltaGrams?: number;
  spareGrams?: number;
  statusNote?: string;
  checkedByOwnerId?: string;
  checkedByName?: string;
};

export type ShoppingAisleGroup = {
  aisle: ShoppingAisle;
  label: string;
  items: ShoppingListViewItem[];
  manualItems: ShoppingManualItem[];
  toBuyCount: number;
};

export type ShoppingRecipeBatchCandidate = {
  recipeKey: string;
  title: string;
  plannedServings: number;
  recipeServingsTotal: number;
  fullBatchesCount: number;
  fullBatchServings: number;
  isRoundedUp: boolean;
};

export type ShoppingListSummary = {
  totalItems: number;
  acquiredCount: number;
  needMoreCount: number;
  toBuyCount: number;
  noLongerNeededCount: number;
  progressPct: number;
};

export type ShoppingListView = {
  weekKey: DateKey;
  rangeStart: DateKey;
  rangeEnd: DateKey;
  isFutureWeek: boolean;
  aisleGroups: ShoppingAisleGroup[];
  mealGroups: ShoppingMealGroup[];
  addedMeals: ShoppingAddedMeal[];
  hiddenItems: ShoppingHiddenItem[];
  noLongerNeeded: ShoppingListViewItem[];
  recipeBatches: ShoppingRecipeBatchCandidate[];
  summary: ShoppingListSummary;
};

export type BuildWeeklyShoppingListInput = {
  plan: WeekPlan | null;
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
  record?: ShoppingListRecord | null;
  aisleOverrides?: Readonly<Record<string, ShoppingAisle>>;
  rangeStart?: DateKey;
  rangeEnd?: DateKey;
  weekKey?: DateKey;
  foodCategoriesById?: Readonly<Record<string, string>>;
};

// ---------------------------------------------------------------------------
// Date Range & Timestamp Helpers
// ---------------------------------------------------------------------------

const MAX_SHOPPING_RANGE_DAYS = 31;
const QUANTITY_DELTA_TOLERANCE_GRAMS = 1;
const QUANTITY_DELTA_TOLERANCE_PIECES = 0.05;
const RECIPE_BATCH_TOLERANCE = 0.05;

export function makeShoppingRangeKey(rangeStart: DateKey, rangeEnd: DateKey): string {
  return `${rangeStart}:${rangeEnd}`;
}

function clampDateKey(value: DateKey, min: DateKey, max: DateKey): DateKey {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Returns the smart default shopping date range for `weekKey`:
 * - Future week (`weekKey > currentWeekStart`): full week (`Mon..Sun`, `isFutureWeek: true`)
 * - Current week (`weekKey === currentWeekStart`): `Today..Sun` (`isFutureWeek: false`)
 * - Past week: full week (`Mon..Sun`, `isFutureWeek: false`)
 */
export function getDefaultShoppingRange(
  weekKey: DateKey,
  todayDateKey: DateKey,
): { start: DateKey; end: DateKey; isFutureWeek: boolean } {
  const weekDates = getWeekDateKeys(weekKey);
  const weekStart = weekDates[0];
  const weekEnd = weekDates[6];
  const todayWeekStart = getWeekStartDateKey(todayDateKey);

  if (weekStart > todayWeekStart) {
    return { start: weekStart, end: weekEnd, isFutureWeek: true };
  }
  if (weekStart === todayWeekStart) {
    return { start: clampDateKey(todayDateKey, weekStart, weekEnd), end: weekEnd, isFutureWeek: false };
  }
  return { start: weekStart, end: weekEnd, isFutureWeek: false };
}

export function enumerateShoppingDateRange(start: DateKey, end: DateKey): DateKey[] {
  if (start > end) return [start];
  const dates: DateKey[] = [];
  let current = start;
  for (let i = 0; i < MAX_SHOPPING_RANGE_DAYS; i++) {
    dates.push(current);
    if (current >= end) break;
    current = shiftDateKey(current, 1);
  }
  return dates;
}

export function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export function compareTimestamps(a: string, b: string): number {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
    if (aMs < bMs) return -1;
    if (aMs > bMs) return 1;
    return 0;
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function isTimestampBefore(candidateIso: string, referenceIso: string): boolean {
  return compareTimestamps(candidateIso, referenceIso) < 0;
}

export function clampTimestampToNow(ts: string, nowIso: string): string {
  const tsMs = Date.parse(ts);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(tsMs)) {
    return Number.isFinite(nowMs) ? nowIso : ts;
  }
  if (!Number.isFinite(nowMs)) {
    return ts;
  }
  return tsMs > nowMs ? nowIso : ts;
}

export function isFoldableManualItem(manual: ShoppingManualItem): boolean {
  return Boolean(manual.foodId && manual.foodId.trim().length > 0 && manual.grams !== undefined && manual.grams > 0);
}

// ---------------------------------------------------------------------------
// Cooked vs Raw Detection & Deduplication Keys
// ---------------------------------------------------------------------------

const COOKED_MARKER_PATTERN =
  /\b(gotowan[yae]|ugotowan[yae]|pieczon[yae]|upieczon[yae]|smazon[yae]|usmazon[yae]|duszon[yae]|uduszon[yae]|grillowan[yae]|na parze|cooked|boiled|roasted|baked|fried|grilled|steamed|poached|stewed|braised)\b/;

/**
 * Returns true when the food label explicitly denotes cooked/prepared weight
 * so cooked foods never silently merge with raw/dry counterparts.
 */
export function isCookedFoodLabel(name: string): boolean {
  const normalized = normalizePolish(name);
  if (!normalized) return false;
  return COOKED_MARKER_PATTERN.test(normalized);
}

/**
 * Builds a deterministic deduplication key for a grocery item.
 * Merges by `foodId` when present (or `name:${normalizePolish(name)}` fallback),
 * always separating `:cooked` from `:raw` so cooked and dry counterparts never merge.
 */
export function buildShoppingItemKey(item: { foodId?: string; name: string }): string {
  const stateSuffix = isCookedFoodLabel(item.name) ? ":cooked" : ":raw";
  const trimmedFoodId = item.foodId?.trim();
  if (trimmedFoodId && trimmedFoodId.length > 0) {
    return `${trimmedFoodId}${stateSuffix}`;
  }
  const normalizedName = normalizePolish(item.name) || "item";
  return `name:${normalizedName}${stateSuffix}`;
}

// ---------------------------------------------------------------------------
// Aisle Inference (Polish + English)
// ---------------------------------------------------------------------------

const AISLE_NAME_RULES: ReadonlyArray<{ aisle: ShoppingAisle; pattern: RegExp }> = [
  {
    aisle: "frozen",
    pattern: /\b(mrozon[a-z]*|lody|lodow|ice cream|frozen|sorbet)\b/,
  },
  {
    aisle: "drinks",
    pattern:
      /\b(woda|wod[ye]|sok|soki|kawa|kawy|herbata|herbaty|napoj[a-z]*|cola|piwo|wino|izotonik|energetyk|kompot|lemoniad[a-z]*|smoothie|kombucha|espresso|latte|matcha|mleko roslinn[a-z]*|mleko owsian[a-z]*|mleko migdalow[a-z]*|mleko sojow[a-z]*|water|juice|coffee|tea|soda|beer|wine|drink|beverage|oat milk|almond milk|soy milk)\b/,
  },
  {
    // Check nut butters, protein powders, ground spices, jarred/canned tomato & fruit pantry items,
    // and dry pantry staples that contain words like "maslo", "bialko", "mielony", "pomidor", or fruit names
    // before meat-fish, dairy-eggs, bakery, and produce.
    aisle: "pantry-dry",
    pattern:
      /^(pieprz[a-z]*|cynamon[a-z]*|kurkum[a-z]*|przypraw[a-z]*|dzem[a-z]*|konfitur[a-z]*|passat[a-z]*|sos[a-z]* pomidorow[a-z]*|koncentrat[a-z]*|jam|tomato sauce|passata)\b|\b(maslo orzechow[a-z]*|maslo migdalow[a-z]*|peanut butter|almond butter|odzywk[a-z]*|bialko serwatkow[a-z]*|whey|protein powder|baton[a-z]*|mleko kokosow[a-z]*|coconut milk|papryk[a-z]* mielon[a-z]*|pieprz[a-z]* mielon[a-z]*|cynamon[a-z]* mielon[a-z]*|imbir[a-z]* mielon[a-z]*|czosn[ek][a-z]* mielon[a-z]*|ground pepper|paprika powder|cinnamon powder)\b/,
  },
  {
    aisle: "meat-fish",
    pattern:
      /\b(kurczak[a-z]*|indyk[a-z]*|wolowin[a-z]*|wieprzowin[a-z]*|schab[a-z]*|poledwic[a-z]*|karkowk[a-z]*|mieso|mies[ao]|mielonk[a-z]*|mieso mielon[a-z]*|mielon[a-z]* (wolow[a-z]*|wieprz[a-z]*|indyk[a-z]*|kurczak[a-z]*|mieso)|wolowin[a-z]* mielon[a-z]*|wieprzowin[a-z]* mielon[a-z]*|indyk[a-z]* mielon[a-z]*|kurczak[a-z]* mielon[a-z]*|szynk[a-z]*|boczek|boczku|kielbas[a-z]*|parowk[a-z]*|kabanos[a-z]*|salami|kaczk[a-z]*|cielecin[a-z]*|jagniecin[a-z]*|losos[a-z]*|tunczyk[a-z]*|dorsz[a-z]*|makrel[a-z]*|sledz[a-z]*|pstrag[a-z]*|mintaj[a-z]*|halibut[a-z]*|ryb[a-z]*|krewetk[a-z]*|kalmar[a-z]*|owoce morza|tofu|tempeh|seitan|chicken|turkey|beef|pork|steak|sirloin|ham|bacon|sausage|meat|salmon|tuna|cod|mackerel|trout|shrimp|prawn|fish|seafood)\b/,
  },
  {
    aisle: "dairy-eggs",
    pattern:
      /\b(mleko|mleka|jogurt[a-z]*|skyr[a-z]*|kefir[a-z]*|maslank[a-z]*|smietan[a-z]*|twarog[a-z]*|serek|serki|ser|sera|serow|mozzarell[a-z]*|parmezan[a-z]*|cheddar|gouda|feta|ricotta|mascarpone|halloumi|brie|camembert|maslo|masla|jajk[a-z]*|jaja|jajo|bialko jaj[a-z]*|zoltko|milk|yogurt|yoghurt|cheese|butter|cream|egg|eggs)\b/,
  },
  {
    aisle: "bakery",
    pattern:
      /\b(chleb[a-z]*|bulk[a-z]*|bulek|bagietk[a-z]*|kajzerk[a-z]*|grahamk[a-z]*|rogal[a-z]*|croissant[a-z]*|tost[a-z]*|pieczyw[a-z]*|tortill[a-z]*|pita|bajg[a-z]*|bagel[a-z]*|chalk[a-z]*|ciabat[a-z]*|focacci[a-z]*|bread|bun|buns|roll|rolls|baguette|wrap|wraps|bakery|pastry|muffin[a-z]*)\b/,
  },
  {
    aisle: "produce",
    pattern:
      /\b(jablk[a-z]*|banan[a-z]*|pomarancz[a-z]*|mandarynk[a-z]*|pomelo|cytryn[a-z]*|limonk[a-z]*|grejpfrut[a-z]*|gruszk[a-z]*|sliwk[a-z]*|brzoskwini[a-z]*|nektarynk[a-z]*|morel[a-z]*|truskawk[a-z]*|malin[a-z]*|borowk[a-z]*|jagod[a-z]*|jezyn[a-z]*|porzeczk[a-z]*|agrest[a-z]*|winogron[a-z]*|arbuz[a-z]*|melon[a-z]*|kiwi|mango|ananas[a-z]*|awokado|granat[a-z]*|wisni[a-z]*|czeresni[a-z]*|pomidor[a-z]*|ogor[ek][a-z]*|papryk[a-z]*|cebul[a-z]*|czosn[ek][a-z]*|marchew[a-z]*|ziemniak[a-z]*|batat[a-z]*|brokul[a-z]*|kalafior[a-z]*|szpinak[a-z]*|salat[a-z]*|rukol[a-z]*|roszponk[a-z]*|jarmuz[a-z]*|kapust[a-z]*|cukini[a-z]*|baklazan[a-z]*|dyni[a-z]*|burak[a-z]*|seler[a-z]*|pietruszk[a-z]*|por|pora|rzodkiew[a-z]*|szparag[a-z]*|fasolk[a-z]*|groszek|groszku|kukurydz[a-z]*|pieczark[a-z]*|grzyb[a-z]*|imbir[a-z]*|bazyli[a-z]*|kolendr[a-z]*|koperek|koperku|mieta|szczypior[a-z]*|apple[a-z]*|banana[a-z]*|orange[a-z]*|lemon[a-z]*|lime[a-z]*|pear[a-z]*|peach[a-z]*|berr[a-z]*|strawberr[a-z]*|blueberr[a-z]*|raspberr[a-z]*|grape[a-z]*|watermelon|pineapple|avocado|tomato[a-z]*|cucumber[a-z]*|pepper[a-z]*|onion[a-z]*|garlic|carrot[a-z]*|potato[a-z]*|broccoli|cauliflower|spinach|lettuce|arugula|kale|cabbage|zucchini|eggplant|pumpkin|beet[a-z]*|celery|parsley|radish|asparagus|mushroom[a-z]*|ginger|basil|cilantro|dill|mint|chive[a-z]*|fruit[a-z]*|vegetable[a-z]*)\b/,
  },
  {
    aisle: "pantry-dry",
    pattern:
      /\b(ryz[a-z]*|makaron[a-z]*|kasz[a-z]*|platk[a-z]*|owsian[a-z]*|musli|granola|mak[ai]|maki|cukier|cukru|miod[a-z]*|syrop[a-z]*|dzem[a-z]*|konfitur[a-z]*|orzech[a-z]*|migdal[a-z]*|nerkowc[a-z]*|pestk[a-z]*|nasion[a-z]*|chia|siemie|sezam[a-z]*|oliw[a-z]*|olej[a-z]*|ocet|octu|sos[a-z]*|ketchup|musztard[a-z]*|majonez[a-z]*|passat[a-z]*|koncentrat[a-z]*|ciecierzyc[a-z]*|soczewic[a-z]*|fasol[a-z]*|cieciork[a-z]*|puszk[a-z]*|konserw[a-z]*|przypraw[a-z]*|sol|soli|pieprz[a-z]*|cynamon[a-z]*|kurkum[a-z]*|kakao|czekolad[a-z]*|kreatyn[a-z]*|wafl[a-z]*|krakers[a-z]*|suchar[a-z]*|rice|pasta|noodle[a-z]*|spaghetti|oats|oatmeal|cereal|flour|sugar|honey|syrup|jam|nut|nuts|almond[a-z]*|walnut[a-z]*|cashew[a-z]*|seed[a-z]*|olive oil|oil|vinegar|sauce|mustard|mayo|chickpea[a-z]*|lentil[a-z]*|bean[a-z]*|canned|spice[a-z]*|salt|cinnamon|turmeric|cocoa|chocolate)\b/,
  },
];

const AISLE_CATEGORY_RULES: ReadonlyArray<{ aisle: ShoppingAisle; pattern: RegExp }> = [
  { aisle: "frozen", pattern: /\b(mrozon[a-z]*|frozen)\b/ },
  { aisle: "meat-fish", pattern: /\b(mieso|ryb[a-z]*|meat|fish|poultry|seafood)\b/ },
  { aisle: "dairy-eggs", pattern: /\b(nabial[a-z]*|jaj[a-z]*|dairy|egg[a-z]*)\b/ },
  { aisle: "produce", pattern: /\b(owoc[a-z]*|warzyw[a-z]*|produce|fruit[a-z]*|veg[a-z]*)\b/ },
  { aisle: "bakery", pattern: /\b(pieczyw[a-z]*|bakery|bread)\b/ },
  { aisle: "drinks", pattern: /\b(napoj[a-z]*|drink[a-z]*|beverage[a-z]*)\b/ },
  {
    aisle: "pantry-dry",
    pattern:
      /\b(pieczeni[a-z]*|mak[ai]|zboz[a-z]*|tluszcz[a-z]*|orzech[a-z]*|pantry|dry|grain[a-z]*|przekask[a-z]*|snack[a-z]*)\b/,
  },
];

/**
 * Deterministically maps a food's name and optional category (Polish or English)
 * to one of the 8 supermarket aisles, falling back to `"other"`.
 */
export function inferShoppingAisle(name: string, category?: string): ShoppingAisle {
  const normalizedName = normalizePolish(name);
  if (normalizedName) {
    for (const rule of AISLE_NAME_RULES) {
      if (rule.pattern.test(normalizedName)) {
        return rule.aisle;
      }
    }
  }

  if (category) {
    const normalizedCategory = normalizePolish(category);
    if (normalizedCategory) {
      for (const rule of AISLE_CATEGORY_RULES) {
        if (rule.pattern.test(normalizedCategory)) {
          return rule.aisle;
        }
      }
    }
  }

  return "other";
}

// ---------------------------------------------------------------------------
// Formatting Helpers
// ---------------------------------------------------------------------------

export function formatGramsWithUnit(grams: number): string {
  const safe = Math.max(0, grams);
  if (safe > 0 && safe < 1) {
    const oneDecimal = Math.round(safe * 10) / 10;
    if (oneDecimal < 1) {
      return `${oneDecimal.toFixed(1)} g`;
    }
    return "1 g";
  }
  const rounded = Math.round(safe);
  const formatted = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${formatted} g`;
}

function formatPieceCount(count: number): string {
  const roundedInt = Math.round(count);
  if (Math.abs(count - roundedInt) <= 0.05) {
    return String(roundedInt);
  }
  return String(Math.round(count * 10) / 10);
}

// ---------------------------------------------------------------------------
// Weekly Shopping List Builder
// ---------------------------------------------------------------------------

type RawIngredientOccurrence = {
  foodId?: string;
  name: string;
  servingLabel: string;
  servingGrams: number;
  amount: number;
  totalGrams: number;
  countable?: boolean;
  mealOccurrenceId: string;
  mealGroupId: string;
  mealGroupSourceKind: "week-plan" | "added-meal" | "added-item";
  mealGroupSourceId: string;
  mealGroupTitle: string;
  date: DateKey;
  isEaten: boolean;
  recipeKey?: string;
  isAddedMeal?: boolean;
  addedMealId?: string;
  isAddedItem?: boolean;
  fallbackAisle?: ShoppingAisle;
  isCookedExplicit?: boolean;
};

type MealGroupMeta = {
  id: string;
  sourceKind: "week-plan" | "added-meal";
  sourceId: string;
  title: string;
  occurrenceIds: Set<string>;
  recipeKey?: string;
  multiplierLabel?: string;
  addedByName?: string;
  createdAt?: string;
};

type RecipeAccumulator = {
  recipeKey: string;
  title: string;
  recipeServingsTotal: number;
  plannedServings: number;
};

type BucketContributionAccumulator = {
  groupId: string;
  sourceKind: "week-plan" | "added-meal" | "added-item";
  sourceId: string;
  title: string;
  occurrenceIds: Set<string>;
  grams: number;
  count: number;
  hasCount: boolean;
};

type ItemBucket = {
  key: string;
  foodId?: string;
  name: string;
  isCooked: boolean;
  totalGrams: number;
  plannedGrams: number;
  addedMealGrams: number;
  manualAddedGrams: number;
  addedMealIds: Set<string>;
  gramOnlyGrams: number;
  countablePieces: number;
  countableKnownWeight: boolean;
  countableServingGramsRef?: number;
  countableUnitsConsistent: boolean;
  hasCountableEntries: boolean;
  hasGramEntries: boolean;
  mealOccurrenceIds: Set<string>;
  contributionsByGroupId: Map<string, BucketContributionAccumulator>;
  fallbackAisle?: ShoppingAisle;
};

const ITEM_STATUS_SORT_ORDER: Readonly<Record<ShoppingItemStatus, number>> = {
  "need-more": 0,
  "to-buy": 1,
  "acquired": 2,
  "no-longer-needed": 3,
};

function indexPlanEntriesByDateSlot(entries: readonly FoodEntry[], weekKey: DateKey): Map<string, FoodEntry[]> {
  const map = new Map<string, FoodEntry[]>();
  for (const entry of entries) {
    if (entry.planWeekKey !== weekKey || entry.planSlotId === undefined) continue;
    const key = `${entry.date}:${entry.planSlotId}`;
    const list = map.get(key);
    if (list) {
      list.push(entry);
    } else {
      map.set(key, [entry]);
    }
  }
  return map;
}

/**
 * Captures the snapshot of already-eaten planned slots and manually planned entries
 * at the moment a shopping trip starts for `[rangeStart, rangeEnd]`.
 */
export function captureShoppingStartSnapshot(input: {
  plan: WeekPlan | null;
  entries: readonly FoodEntry[];
  rangeStart: DateKey;
  rangeEnd: DateKey;
}): { eatenBeforeStartKeys: string[]; countedManualEntryIds: string[] } {
  const rangeStart = input.rangeStart <= input.rangeEnd ? input.rangeStart : input.rangeEnd;
  const rangeEnd = input.rangeStart <= input.rangeEnd ? input.rangeEnd : input.rangeStart;
  const datesInRange = enumerateShoppingDateRange(rangeStart, rangeEnd);
  const dateSet = new Set<DateKey>(datesInRange);

  const eatenBeforeStartKeys: string[] = [];
  const activeSlotIds = new Set<string>(input.plan?.slots.map((slot) => slot.id) ?? []);

  if (input.plan) {
    const planEntriesByDateSlot = indexPlanEntriesByDateSlot(input.entries, input.plan.weekKey);
    for (const date of datesInRange) {
      const resolvedSlots = resolveWeekDayMeals(input.plan, date);
      for (const resolved of resolvedSlots) {
        if (resolved.status !== "planned" || !resolved.meal || !resolved.items) continue;
        const dateSlotKey = `${date}:${resolved.slotId}`;
        const linked = planEntriesByDateSlot.get(dateSlotKey);
        if (linked && linked.length > 0 && linked.every((entry) => entry.status !== "planned")) {
          eatenBeforeStartKeys.push(dateSlotKey);
        }
      }
    }
  }

  const countedManualEntryIds: string[] = [];
  for (const entry of input.entries) {
    if (entry.status !== "planned") continue;
    if (entry.source === "quick-add") continue;
    if (!dateSet.has(entry.date)) continue;

    const ownedByPlan =
      input.plan !== null &&
      entry.planWeekKey === input.plan.weekKey &&
      entry.planSlotId !== undefined &&
      activeSlotIds.has(entry.planSlotId);
    if (ownedByPlan) continue;

    countedManualEntryIds.push(entry.id);
  }

  return { eatenBeforeStartKeys, countedManualEntryIds };
}

function isSlotExcludedAsEatenBeforeStart(
  linked: readonly FoodEntry[] | undefined,
  dateSlotKey: string,
  tripStartedAt: string | undefined,
  eatenBeforeStartSet: ReadonlySet<string> | undefined,
): boolean {
  if (!tripStartedAt) {
    if (!linked || linked.length === 0) return false;
    // Shopping hasn't started yet and the meal is already eaten -> exclude.
    return linked.every((entry) => entry.status !== "planned");
  }

  if (eatenBeforeStartSet !== undefined) {
    // Exclude only slots already eaten when the shopping trip snapshot was captured.
    // Meals eaten after shopping stay counted so eating a shopped meal creates 0 false spare.
    return eatenBeforeStartSet.has(dateSlotKey);
  }

  if (!linked || linked.length === 0) return false;
  const allEaten = linked.every((entry) => entry.status !== "planned");
  if (!allEaten) return false;

  // Fallback when `eatenBeforeStartKeys` is absent: exclude only if every eaten entry was logged before `tripStartedAt`.
  return linked.every((entry) => isTimestampBefore(entry.loggedAt, tripStartedAt));
}

function resolveItemAisle(
  key: string,
  foodId: string | undefined,
  name: string,
  aisleOverrides: Readonly<Record<string, ShoppingAisle>> | undefined,
  foodCategoriesById: Readonly<Record<string, string>> | undefined,
  fallbackAisle?: ShoppingAisle,
): ShoppingAisle {
  if (aisleOverrides) {
    if (Object.hasOwn(aisleOverrides, key)) {
      const byKey = aisleOverrides[key];
      if (byKey) return byKey;
    }
    if (foodId && Object.hasOwn(aisleOverrides, foodId)) {
      const byFoodId = aisleOverrides[foodId];
      if (byFoodId) return byFoodId;
    }
  }
  const category =
    foodId && foodCategoriesById && Object.hasOwn(foodCategoriesById, foodId) ? foodCategoriesById[foodId] : undefined;
  const inferred = inferShoppingAisle(name, category);
  if (inferred !== "other") return inferred;
  return fallbackAisle ?? "other";
}

function formatRequiredLabel(bucket: ItemBucket): {
  requiredLabel: string;
  countablePieces?: number;
  hasMixedUnknownUnits: boolean;
} {
  const cookedSuffix = bucket.isCooked ? " cooked" : "";

  if (bucket.hasCountableEntries && bucket.hasGramEntries && bucket.countableUnitsConsistent) {
    // Mixed countable pieces + gram-based entries: display "2 pcs + 100 g" without guessing.
    const pieces = Math.round(bucket.countablePieces * 10) / 10;
    return {
      requiredLabel: `${formatPieceCount(pieces)} pcs + ${formatGramsWithUnit(bucket.gramOnlyGrams)}${cookedSuffix}`,
      countablePieces: pieces,
      hasMixedUnknownUnits: !bucket.countableKnownWeight,
    };
  }

  if (bucket.hasCountableEntries && !bucket.hasGramEntries && bucket.countableUnitsConsistent) {
    const pieces = Math.round(bucket.countablePieces * 10) / 10;
    if (bucket.countableKnownWeight) {
      return {
        requiredLabel: `${formatPieceCount(pieces)} pcs (~${formatGramsWithUnit(bucket.totalGrams)})${cookedSuffix}`,
        countablePieces: pieces,
        hasMixedUnknownUnits: false,
      };
    }
    return {
      requiredLabel: `${formatPieceCount(pieces)} pcs${cookedSuffix}`,
      countablePieces: pieces,
      hasMixedUnknownUnits: false,
    };
  }

  return {
    requiredLabel: `${formatGramsWithUnit(bucket.totalGrams)}${cookedSuffix}`,
    hasMixedUnknownUnits: false,
  };
}

function buildItemFromSnapshot(
  item: WeekPlanMealItemSnapshot,
  mealOccurrenceId: string,
  mealGroup: { id: string; sourceKind: "week-plan" | "added-meal"; sourceId: string; title: string },
  date: DateKey,
  isEaten: boolean,
  recipeKey?: string,
): RawIngredientOccurrence {
  return {
    foodId: item.foodId,
    name: item.name,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
    totalGrams: item.totalGrams,
    countable: item.countable,
    mealOccurrenceId,
    mealGroupId: mealGroup.id,
    mealGroupSourceKind: mealGroup.sourceKind,
    mealGroupSourceId: mealGroup.sourceId,
    mealGroupTitle: mealGroup.title,
    date,
    isEaten,
    ...(recipeKey !== undefined ? { recipeKey } : {}),
  };
}

function formatMealGroupItemLabel(grams: number, count: number | undefined, isCooked: boolean): string {
  const cookedSuffix = isCooked ? " cooked" : "";
  if (count !== undefined && count > 0) {
    if (grams > count + QUANTITY_DELTA_TOLERANCE_GRAMS) {
      return `${formatPieceCount(count)} pcs (~${formatGramsWithUnit(grams)})${cookedSuffix}`;
    }
    return `${formatPieceCount(count)} pcs${cookedSuffix}`;
  }
  return `${formatGramsWithUnit(grams)}${cookedSuffix}`;
}

export type ShoppingMealGroupSourceItem = {
  key: string;
  foodId?: string;
  name: string;
  aisle: ShoppingAisle;
  requiredGrams: number;
  acquiredGrams: number;
  status: ShoppingItemStatus;
  isCooked: boolean;
  checkedByOwnerId?: string;
  checkedByName?: string;
  mealContributions: readonly ShoppingItemMealContribution[];
};

export type ShoppingMealGroupMetaInput = {
  id: string;
  sourceKind: "week-plan" | "added-meal";
  sourceId: string;
  title: string;
  subtitle: string;
  multiplierLabel?: string;
  addedByName?: string;
  createdAt?: string;
};

export type BuildShoppingMealGroupsInput = {
  items: readonly ShoppingMealGroupSourceItem[];
  acquiredByKey?: Readonly<Record<string, ShoppingAcquiredRecord>>;
  addedMeals?: readonly ShoppingAddedMeal[];
  groupMetadata?: ReadonlyMap<string, ShoppingMealGroupMetaInput>;
  existingMealGroups?: readonly ShoppingMealGroup[];
};

/**
 * Shared pure meal-group builder used by both `buildWeeklyShoppingList` and
 * `applySharedShoppingMutationToSnapshot`. Supports explicit per-meal attribution
 * via `ShoppingAcquiredRecord.acquiredByMealSource` so ticking a later meal in
 * `By meal` never erroneously checks an earlier meal in display order, and
 * preserves piece/count labels (`requiredLabel`) when contribution counts exist.
 */
export function buildShoppingMealGroups(input: BuildShoppingMealGroupsInput): ShoppingMealGroup[] {
  const existingMetaByKey = new Map<string, ShoppingMealGroup>();
  for (const group of input.existingMealGroups ?? []) {
    existingMetaByKey.set(`${group.sourceKind}:${group.sourceId}`, group);
  }

  const addedMealById = new Map<string, ShoppingAddedMeal>();
  for (const meal of input.addedMeals ?? []) {
    addedMealById.set(meal.id, meal);
  }

  const providedMetaByKey = new Map<string, ShoppingMealGroupMetaInput>();
  if (input.groupMetadata) {
    for (const meta of input.groupMetadata.values()) {
      providedMetaByKey.set(`${meta.sourceKind}:${meta.sourceId}`, meta);
    }
  }

  type GroupBucket = {
    id: string;
    compositeKey: string;
    sourceKind: "week-plan" | "added-meal";
    sourceId: string;
    title: string;
    subtitle: string;
    multiplierLabel?: string;
    addedByName?: string;
    createdAt?: string;
    items: ShoppingMealGroupItem[];
  };

  const groupsByCompositeKey = new Map<string, GroupBucket>();

  const ensureGroup = (contrib: ShoppingItemMealContribution): GroupBucket | null => {
    if (contrib.sourceKind === "added-item") return null;

    const compositeKey = `${contrib.sourceKind}:${contrib.sourceId}`;
    const existing = groupsByCompositeKey.get(compositeKey);
    if (existing) return existing;

    const provided = providedMetaByKey.get(compositeKey);
    const prior = existingMetaByKey.get(compositeKey);
    const addedMeal = contrib.sourceKind === "added-meal" ? addedMealById.get(contrib.sourceId) : undefined;

    const subtitle =
      provided?.subtitle ??
      prior?.subtitle ??
      (addedMeal
        ? addedMeal.addedByName
          ? `${addedMeal.multiplierLabel} · Added by ${addedMeal.addedByName}`
          : `${addedMeal.multiplierLabel} · Added`
        : `${contrib.mealCount} ${contrib.mealCount === 1 ? "meal" : "meals"}`);

    const multiplierLabel = provided?.multiplierLabel ?? addedMeal?.multiplierLabel ?? prior?.multiplierLabel;
    const addedByName = provided?.addedByName ?? addedMeal?.addedByName ?? prior?.addedByName;
    const createdAt = provided?.createdAt ?? addedMeal?.createdAt;

    const created: GroupBucket = {
      id: provided?.id ?? prior?.id ?? compositeKey,
      compositeKey,
      sourceKind: contrib.sourceKind,
      sourceId: contrib.sourceId,
      title: provided?.title ?? addedMeal?.title ?? prior?.title ?? contrib.title,
      subtitle,
      ...(multiplierLabel !== undefined ? { multiplierLabel } : {}),
      ...(addedByName !== undefined ? { addedByName } : {}),
      ...(createdAt !== undefined ? { createdAt } : {}),
      items: [],
    };
    groupsByCompositeKey.set(compositeKey, created);
    return created;
  };

  for (const item of input.items) {
    for (const contrib of item.mealContributions) {
      ensureGroup(contrib);
    }
  }

  const orderedGroups = Array.from(groupsByCompositeKey.values()).sort((a, b) => {
    if (a.sourceKind !== b.sourceKind) {
      return a.sourceKind === "week-plan" ? -1 : 1;
    }
    if (a.sourceKind === "added-meal" && a.createdAt !== undefined && b.createdAt !== undefined) {
      const cmp = a.createdAt.localeCompare(b.createdAt);
      if (cmp !== 0) return cmp;
    }
    return a.title.localeCompare(b.title, "pl");
  });

  const groupOrderIndex = new Map<string, number>();
  orderedGroups.forEach((group, idx) => {
    groupOrderIndex.set(group.compositeKey, idx);
  });

  for (const item of input.items) {
    const mealContribs = item.mealContributions.filter(
      (c): c is ShoppingItemMealContribution & { sourceKind: "week-plan" | "added-meal" } =>
        c.sourceKind === "week-plan" || c.sourceKind === "added-meal",
    );
    if (mealContribs.length === 0) continue;

    const orderedContribs = [...mealContribs].sort((a, b) => {
      const idxA = groupOrderIndex.get(`${a.sourceKind}:${a.sourceId}`) ?? Number.MAX_SAFE_INTEGER;
      const idxB = groupOrderIndex.get(`${b.sourceKind}:${b.sourceId}`) ?? Number.MAX_SAFE_INTEGER;
      return idxA - idxB;
    });

    const isFullyAcquired =
      item.status === "acquired" ||
      (item.requiredGrams > 0 && item.acquiredGrams + QUANTITY_DELTA_TOLERANCE_GRAMS >= item.requiredGrams);

    const acquiredRecord =
      input.acquiredByKey && Object.hasOwn(input.acquiredByKey, item.key) ? input.acquiredByKey[item.key] : undefined;
    const acquiredByMealSource = acquiredRecord?.acquiredByMealSource;

    // First pass: honor explicit per-meal attributions so ticking Meal B never allocates to Meal A.
    const allocatedByIdx = new Array<number>(orderedContribs.length).fill(0);
    let totalExplicitAllocated = 0;

    if (!isFullyAcquired && acquiredByMealSource) {
      orderedContribs.forEach((contrib, idx) => {
        const compositeKey = `${contrib.sourceKind}:${contrib.sourceId}`;
        const group = groupsByCompositeKey.get(compositeKey);
        if (!group) return;

        const rawAttr = Object.hasOwn(acquiredByMealSource, group.id)
          ? acquiredByMealSource[group.id]
          : Object.hasOwn(acquiredByMealSource, compositeKey)
            ? acquiredByMealSource[compositeKey]
            : undefined;
        if (rawAttr !== undefined && rawAttr > QUANTITY_DELTA_TOLERANCE_GRAMS) {
          const contribGrams = roundTwo(contrib.grams);
          const attributed = Math.min(roundTwo(rawAttr), contribGrams);
          allocatedByIdx[idx] = attributed;
          totalExplicitAllocated = roundTwo(totalExplicitAllocated + attributed);
        }
      });
    }

    // Second pass: distribute any remaining unattributed acquired grams in display order.
    let unattributedRemaining = isFullyAcquired
      ? 0
      : Math.max(0, roundTwo(item.acquiredGrams - totalExplicitAllocated));

    if (!isFullyAcquired && unattributedRemaining > QUANTITY_DELTA_TOLERANCE_GRAMS) {
      orderedContribs.forEach((contrib, idx) => {
        if (unattributedRemaining <= QUANTITY_DELTA_TOLERANCE_GRAMS) return;
        const contribGrams = roundTwo(contrib.grams);
        const already = allocatedByIdx[idx] ?? 0;
        const needed = Math.max(0, roundTwo(contribGrams - already));
        if (needed <= QUANTITY_DELTA_TOLERANCE_GRAMS) return;

        if (unattributedRemaining + QUANTITY_DELTA_TOLERANCE_GRAMS >= needed) {
          allocatedByIdx[idx] = contribGrams;
          unattributedRemaining = Math.max(0, roundTwo(unattributedRemaining - needed));
        } else {
          allocatedByIdx[idx] = roundTwo(already + unattributedRemaining);
          unattributedRemaining = 0;
        }
      });
    }

    orderedContribs.forEach((contrib, idx) => {
      const compositeKey = `${contrib.sourceKind}:${contrib.sourceId}`;
      const group = groupsByCompositeKey.get(compositeKey);
      if (!group) return;

      const contribGrams = roundTwo(contrib.grams);
      const contribCount = contrib.count !== undefined ? Math.round(contrib.count * 10) / 10 : undefined;

      let checked = false;
      let itemAcquiredGrams = 0;
      let partialAcquiredGrams: number | undefined;
      let itemStatus: ShoppingItemStatus = "to-buy";

      if (isFullyAcquired) {
        checked = true;
        itemAcquiredGrams = contribGrams;
        itemStatus = "acquired";
      } else {
        const allocated = allocatedByIdx[idx] ?? 0;
        if (allocated > QUANTITY_DELTA_TOLERANCE_GRAMS) {
          if (allocated + QUANTITY_DELTA_TOLERANCE_GRAMS >= contribGrams) {
            checked = true;
            itemAcquiredGrams = contribGrams;
            itemStatus = "acquired";
          } else {
            checked = false;
            itemAcquiredGrams = allocated;
            partialAcquiredGrams = allocated;
            itemStatus = "need-more";
          }
        }
      }

      group.items.push({
        key: item.key,
        ...(item.foodId !== undefined ? { foodId: item.foodId } : {}),
        name: item.name,
        aisle: item.aisle,
        grams: contribGrams,
        requiredLabel: formatMealGroupItemLabel(contribGrams, contribCount, item.isCooked),
        totalRequiredGrams: item.requiredGrams,
        acquiredGrams: itemAcquiredGrams,
        checked,
        ...(partialAcquiredGrams !== undefined ? { partialAcquiredGrams } : {}),
        status: itemStatus,
        ...(checked && item.checkedByOwnerId !== undefined ? { checkedByOwnerId: item.checkedByOwnerId } : {}),
        ...(checked && item.checkedByName !== undefined ? { checkedByName: item.checkedByName } : {}),
        isCooked: item.isCooked,
      });
    });
  }

  const result: ShoppingMealGroup[] = [];
  for (const group of orderedGroups) {
    if (group.items.length === 0) continue;
    group.items.sort((a, b) => Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name, "pl"));
    const boughtCount = group.items.filter((i) => i.checked).length;
    result.push({
      id: group.id,
      sourceKind: group.sourceKind,
      sourceId: group.sourceId,
      title: group.title,
      subtitle: group.subtitle,
      ...(group.multiplierLabel !== undefined ? { multiplierLabel: group.multiplierLabel } : {}),
      ...(group.addedByName !== undefined ? { addedByName: group.addedByName } : {}),
      items: group.items,
      totalItems: group.items.length,
      boughtCount,
      toBuyCount: group.items.length - boughtCount,
    });
  }

  return result;
}

/**
 * Builds the live, aisle-grouped and meal-grouped, deduplicated weekly shopping list view from
 * `WeekPlan`, manually planned `FoodEntry` items, added meals, and the persisted `ShoppingListRecord`.
 */
export function buildWeeklyShoppingList(input: BuildWeeklyShoppingListInput): ShoppingListView {
  const weekKey =
    input.weekKey ?? input.plan?.weekKey ?? input.record?.weekKey ?? getWeekStartDateKey(input.todayDateKey);
  const defaultRange = getDefaultShoppingRange(weekKey, input.todayDateKey);

  const rawStart = input.rangeStart ?? input.record?.rangeStart ?? defaultRange.start;
  const rawEnd = input.rangeEnd ?? input.record?.rangeEnd ?? defaultRange.end;
  const rangeStart = rawStart <= rawEnd ? rawStart : rawEnd;
  const rangeEnd = rawStart <= rawEnd ? rawEnd : rawStart;
  const rangeKey = makeShoppingRangeKey(rangeStart, rangeEnd);
  const datesInRange = enumerateShoppingDateRange(rangeStart, rangeEnd);

  const tripsByRange = input.record?.tripsByRange;
  const activeTrip =
    tripsByRange !== undefined && Object.hasOwn(tripsByRange, rangeKey) ? tripsByRange[rangeKey] : undefined;

  const tripStartedAt = tripsByRange !== undefined ? activeTrip?.listStartedAt : input.record?.listStartedAt;
  const eatenBeforeStartKeys =
    tripsByRange !== undefined ? activeTrip?.eatenBeforeStartKeys : input.record?.eatenBeforeStartKeys;
  const countedManualEntryIds =
    tripsByRange !== undefined ? activeTrip?.countedManualEntryIds : input.record?.countedManualEntryIds;
  const acquiredByKey: Readonly<Record<string, ShoppingAcquiredRecord>> =
    tripsByRange !== undefined ? (activeTrip?.acquiredByKey ?? {}) : (input.record?.acquiredByKey ?? {});
  const dismissedByKey: Readonly<Record<string, ShoppingDismissedRecord>> =
    tripsByRange !== undefined
      ? (activeTrip?.dismissedByKey ?? input.record?.dismissedByKey ?? {})
      : (input.record?.dismissedByKey ?? {});

  const eatenBeforeStartSet = eatenBeforeStartKeys !== undefined ? new Set<string>(eatenBeforeStartKeys) : undefined;
  const countedManualEntryIdSet = new Set<string>(countedManualEntryIds ?? []);
  const roundUpSet = new Set<string>(input.record?.roundUpRecipeIds ?? []);
  const manualItems = input.record?.manualItems ?? [];
  const addedMeals = input.record?.addedMeals ?? [];

  const occurrences: RawIngredientOccurrence[] = [];
  const recipeAccumulators = new Map<string, RecipeAccumulator>();
  const mealGroupMetas = new Map<string, MealGroupMeta>();

  const ensureMealGroupMeta = (meta: Omit<MealGroupMeta, "occurrenceIds">): MealGroupMeta => {
    const existing = mealGroupMetas.get(meta.id);
    if (existing) return existing;
    const created: MealGroupMeta = { ...meta, occurrenceIds: new Set<string>() };
    mealGroupMetas.set(meta.id, created);
    return created;
  };

  // 1. Collect ingredients from active WeekPlan slots in [rangeStart, rangeEnd].
  const activeSlotIds = new Set<string>(input.plan?.slots.map((slot) => slot.id) ?? []);
  const planEntriesByDateSlot = input.plan ? indexPlanEntriesByDateSlot(input.entries, input.plan.weekKey) : undefined;

  if (input.plan) {
    for (const date of datesInRange) {
      const resolvedSlots = resolveWeekDayMeals(input.plan, date);
      for (const resolved of resolvedSlots) {
        if (resolved.status !== "planned" || !resolved.meal || !resolved.items) continue;

        const dateSlotKey = `${date}:${resolved.slotId}`;
        const linked = planEntriesByDateSlot?.get(dateSlotKey);
        if (isSlotExcludedAsEatenBeforeStart(linked, dateSlotKey, tripStartedAt, eatenBeforeStartSet)) {
          continue;
        }
        const isEaten = Boolean(linked && linked.length > 0 && linked.every((entry) => entry.status !== "planned"));

        const mealOccurrenceId = `plan:${date}:${resolved.slotId}`;
        const isMultiServingRecipe =
          resolved.meal.sourceKind === "recipe" &&
          resolved.meal.recipeServingsTotal !== undefined &&
          resolved.meal.recipeServingsTotal > 1;

        let recipeKey: string | undefined;
        if (isMultiServingRecipe && resolved.meal.recipeServingsTotal !== undefined) {
          recipeKey = resolved.meal.sourceId ?? resolved.meal.id;
          const slotServings = (resolved.meal.recipePlannedServings ?? 1) * resolved.scaleFactor;
          const existing = recipeAccumulators.get(recipeKey);
          if (existing) {
            existing.plannedServings += slotServings;
          } else {
            recipeAccumulators.set(recipeKey, {
              recipeKey,
              title: resolved.meal.title,
              recipeServingsTotal: resolved.meal.recipeServingsTotal,
              plannedServings: slotServings,
            });
          }
        }

        const mealGroupSourceId = recipeKey ?? resolved.meal.sourceId ?? resolved.meal.id;
        const mealGroupId = recipeKey
          ? `week-plan:recipe:${recipeKey}`
          : resolved.meal.sourceId
            ? `week-plan:${resolved.meal.sourceKind}:${resolved.meal.sourceId}`
            : `week-plan:${resolved.meal.id}`;
        const groupMeta = ensureMealGroupMeta({
          id: mealGroupId,
          sourceKind: "week-plan",
          sourceId: mealGroupSourceId,
          title: resolved.meal.title,
          ...(recipeKey !== undefined ? { recipeKey } : {}),
        });
        groupMeta.occurrenceIds.add(mealOccurrenceId);

        const mealGroupRef = {
          id: mealGroupId,
          sourceKind: "week-plan" as const,
          sourceId: mealGroupSourceId,
          title: resolved.meal.title,
        };

        for (const item of resolved.items) {
          occurrences.push(buildItemFromSnapshot(item, mealOccurrenceId, mealGroupRef, date, isEaten, recipeKey));
        }
      }
    }
  }

  // 2. Collect manually planned FoodEntry items in [rangeStart, rangeEnd] not owned by active plan slots.
  const dateSet = new Set<DateKey>(datesInRange);
  for (const entry of input.entries) {
    if (entry.source === "quick-add") continue;
    if (!dateSet.has(entry.date)) continue;

    const ownedByPlan =
      input.plan !== null &&
      entry.planWeekKey === input.plan.weekKey &&
      entry.planSlotId !== undefined &&
      activeSlotIds.has(entry.planSlotId);
    if (ownedByPlan) continue;

    if (entry.status !== "planned" && !countedManualEntryIdSet.has(entry.id)) continue;

    const mealOccurrenceId = entry.mealId ? `manual:${entry.date}:${entry.mealId}` : `manual:${entry.id}`;
    const manualGroupId = "week-plan:manual-planned";
    const groupMeta = ensureMealGroupMeta({
      id: manualGroupId,
      sourceKind: "week-plan",
      sourceId: "manual-planned",
      title: "Planned entries",
    });
    groupMeta.occurrenceIds.add(mealOccurrenceId);

    occurrences.push({
      foodId: entry.foodId,
      name: entry.name,
      servingLabel: entry.servingLabel,
      servingGrams: entry.servingGrams,
      amount: entry.amount,
      totalGrams: entry.totalGrams,
      mealOccurrenceId,
      mealGroupId: manualGroupId,
      mealGroupSourceKind: "week-plan",
      mealGroupSourceId: "manual-planned",
      mealGroupTitle: "Planned entries",
      date: entry.date,
      isEaten: entry.status !== "planned",
    });
  }

  // 2b. Collect ingredients from record.addedMeals (without modifying WeekPlan).
  for (const addedMeal of addedMeals) {
    const addedGroupId = `added-meal:${addedMeal.id}`;
    const addedOccurrenceId = `added-meal:${addedMeal.id}`;
    const groupMeta = ensureMealGroupMeta({
      id: addedGroupId,
      sourceKind: "added-meal",
      sourceId: addedMeal.id,
      title: addedMeal.title,
      multiplierLabel: addedMeal.multiplierLabel,
      ...(addedMeal.addedByName !== undefined ? { addedByName: addedMeal.addedByName } : {}),
      createdAt: addedMeal.createdAt,
    });
    groupMeta.occurrenceIds.add(addedOccurrenceId);

    for (const ingredient of addedMeal.ingredients) {
      const unitLabel = ingredient.unitLabel ?? "g";
      const countable =
        ingredient.count !== undefined &&
        ingredient.unitLabel !== undefined &&
        isCountableMealItem({ servingLabel: ingredient.unitLabel });
      const amount = countable && ingredient.count !== undefined ? ingredient.count : ingredient.grams;
      const servingGrams =
        countable && ingredient.count !== undefined && ingredient.count > 0 ? ingredient.grams / ingredient.count : 1;

      occurrences.push({
        ...(ingredient.foodId !== undefined ? { foodId: ingredient.foodId } : {}),
        name: ingredient.name,
        servingLabel: unitLabel,
        servingGrams,
        amount,
        totalGrams: ingredient.grams,
        countable,
        mealOccurrenceId: addedOccurrenceId,
        mealGroupId: addedGroupId,
        mealGroupSourceKind: "added-meal",
        mealGroupSourceId: addedMeal.id,
        mealGroupTitle: addedMeal.title,
        date: rangeStart,
        isEaten: false,
        isAddedMeal: true,
        addedMealId: addedMeal.id,
        ...(ingredient.aisle !== undefined ? { fallbackAisle: ingredient.aisle } : {}),
        ...(ingredient.isCooked !== undefined ? { isCookedExplicit: ingredient.isCooked } : {}),
      });
    }
  }

  // 2c. Fold food-search manual items (foodId + grams > 0) into ingredient buckets;
  // free-text / non-numeric manual items remain standalone manual items.
  const standaloneManualItems: ShoppingManualItem[] = [];
  for (const manual of manualItems) {
    if (!isFoldableManualItem(manual)) {
      standaloneManualItems.push(manual);
      continue;
    }

    const grams = manual.grams ?? 0;
    const unitLabel = manual.unitLabel ?? "g";
    const countable =
      manual.count !== undefined &&
      manual.unitLabel !== undefined &&
      isCountableMealItem({ servingLabel: manual.unitLabel });
    const amount = countable && manual.count !== undefined ? manual.count : grams;
    const servingGrams = countable && manual.count !== undefined && manual.count > 0 ? grams / manual.count : 1;
    const addedItemGroupId = `added-item:${manual.id}`;
    const addedItemTitle = manual.addedByName ? `Added by ${manual.addedByName}` : "Added item";

    occurrences.push({
      ...(manual.foodId !== undefined ? { foodId: manual.foodId } : {}),
      name: manual.name,
      servingLabel: unitLabel,
      servingGrams,
      amount,
      totalGrams: grams,
      countable,
      mealOccurrenceId: addedItemGroupId,
      mealGroupId: addedItemGroupId,
      mealGroupSourceKind: "added-item",
      mealGroupSourceId: manual.id,
      mealGroupTitle: addedItemTitle,
      date: rangeStart,
      isEaten: false,
      isAddedItem: true,
      fallbackAisle: manual.aisle,
    });
  }

  // 3. Compute multi-serving recipe batch rounding candidates & scale factors.
  const recipeBatches: ShoppingRecipeBatchCandidate[] = [];
  const recipeScaleByKey = new Map<string, number>();

  for (const acc of recipeAccumulators.values()) {
    const plannedServings = Math.round(acc.plannedServings * 100) / 100;
    const total = acc.recipeServingsTotal;
    const nearestMultiple = Math.round(plannedServings / total);
    const isExactMultiple =
      nearestMultiple >= 1 && Math.abs(plannedServings - nearestMultiple * total) <= RECIPE_BATCH_TOLERANCE;

    if (!isExactMultiple && plannedServings > 0) {
      const fullBatchesCount = Math.max(1, Math.ceil((plannedServings - RECIPE_BATCH_TOLERANCE) / total));
      const fullBatchServings = Math.round(fullBatchesCount * total * 100) / 100;
      const isRoundedUp = roundUpSet.has(acc.recipeKey);

      recipeBatches.push({
        recipeKey: acc.recipeKey,
        title: acc.title,
        plannedServings,
        recipeServingsTotal: total,
        fullBatchesCount,
        fullBatchServings,
        isRoundedUp,
      });

      if (isRoundedUp) {
        recipeScaleByKey.set(acc.recipeKey, fullBatchServings / acc.plannedServings);
      }
    }
  }

  recipeBatches.sort((a, b) => a.title.localeCompare(b.title, "pl"));

  // 4. Aggregate occurrences into deduplicated buckets.
  const buckets = new Map<string, ItemBucket>();
  const uncoveredEatenGramsByKey = new Map<string, number>();
  const uncoveredEatenCountByKey = new Map<string, number>();

  for (const occ of occurrences) {
    const key = buildShoppingItemKey({ foodId: occ.foodId, name: occ.name });
    const scale = occ.recipeKey ? (recipeScaleByKey.get(occ.recipeKey) ?? 1) : 1;
    const scaledGrams = occ.totalGrams * scale;
    const scaledAmount = occ.amount * scale;
    const itemIsCountable = isCountableMealItem({ countable: occ.countable, servingLabel: occ.servingLabel });

    const acquired = Object.hasOwn(acquiredByKey, key) ? acquiredByKey[key] : undefined;
    if (occ.isEaten && acquired?.coveredDates !== undefined && !acquired.coveredDates.includes(occ.date)) {
      uncoveredEatenGramsByKey.set(key, (uncoveredEatenGramsByKey.get(key) ?? 0) + scaledGrams);
      if (itemIsCountable) {
        uncoveredEatenCountByKey.set(key, (uncoveredEatenCountByKey.get(key) ?? 0) + scaledAmount);
      }
      continue;
    }

    const itemIsCooked = occ.isCookedExplicit ?? isCookedFoodLabel(occ.name);
    const hasKnownPieceWeight = itemIsCountable && occ.servingGrams > 1;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        foodId: occ.foodId,
        name: occ.name,
        isCooked: itemIsCooked,
        totalGrams: 0,
        plannedGrams: 0,
        addedMealGrams: 0,
        manualAddedGrams: 0,
        addedMealIds: new Set<string>(),
        gramOnlyGrams: 0,
        countablePieces: 0,
        countableKnownWeight: true,
        countableServingGramsRef: hasKnownPieceWeight ? occ.servingGrams : undefined,
        countableUnitsConsistent: true,
        hasCountableEntries: false,
        hasGramEntries: false,
        mealOccurrenceIds: new Set<string>(),
        contributionsByGroupId: new Map<string, BucketContributionAccumulator>(),
        ...(occ.fallbackAisle !== undefined ? { fallbackAisle: occ.fallbackAisle } : {}),
      };
      buckets.set(key, bucket);
    } else if (bucket.fallbackAisle === undefined && occ.fallbackAisle !== undefined) {
      bucket.fallbackAisle = occ.fallbackAisle;
    }

    bucket.totalGrams += scaledGrams;
    if (occ.isAddedMeal) {
      bucket.addedMealGrams += scaledGrams;
      if (occ.addedMealId) {
        bucket.addedMealIds.add(occ.addedMealId);
      }
    } else if (occ.isAddedItem) {
      bucket.addedMealGrams += scaledGrams;
      bucket.manualAddedGrams += scaledGrams;
    } else {
      bucket.plannedGrams += scaledGrams;
    }
    bucket.mealOccurrenceIds.add(occ.mealOccurrenceId);

    let contribution = bucket.contributionsByGroupId.get(occ.mealGroupId);
    if (!contribution) {
      contribution = {
        groupId: occ.mealGroupId,
        sourceKind: occ.mealGroupSourceKind,
        sourceId: occ.mealGroupSourceId,
        title: occ.mealGroupTitle,
        occurrenceIds: new Set<string>(),
        grams: 0,
        count: 0,
        hasCount: false,
      };
      bucket.contributionsByGroupId.set(occ.mealGroupId, contribution);
    }
    contribution.occurrenceIds.add(occ.mealOccurrenceId);
    contribution.grams += scaledGrams;
    if (itemIsCountable) {
      contribution.count += scaledAmount;
      contribution.hasCount = true;
    }

    if (itemIsCountable) {
      bucket.hasCountableEntries = true;
      bucket.countablePieces += scaledAmount;
      if (!hasKnownPieceWeight) {
        bucket.countableKnownWeight = false;
      } else if (bucket.countableServingGramsRef === undefined) {
        bucket.countableServingGramsRef = occ.servingGrams;
      } else if (Math.abs(bucket.countableServingGramsRef - occ.servingGrams) > 2) {
        // Different countable units (e.g. slice vs pack) for the same food — fall back to grams.
        bucket.countableUnitsConsistent = false;
      }
    } else {
      bucket.hasGramEntries = true;
      bucket.gramOnlyGrams += scaledGrams;
    }
  }

  // 4b. Dynamically compute ingredients already eaten on dropped covered dates outside [rangeStart, rangeEnd],
  // scoped to each acquired item's own `coveredDates`.
  const tripFullCoveredDates = activeTrip
    ? getTripCoveredDates(activeTrip)
    : enumerateShoppingDateRange(rangeStart, rangeEnd);

  const itemDroppedDatesByKey = new Map<string, DateKey[]>();
  const allDroppedDatesSet = new Set<DateKey>();

  for (const [itemKey, acquired] of Object.entries(acquiredByKey)) {
    if (!Object.hasOwn(acquiredByKey, itemKey)) continue;
    const itemCoveredDates = acquired.coveredDates ?? tripFullCoveredDates;
    const itemDroppedDates = itemCoveredDates.filter((d) => !dateSet.has(d));
    if (itemDroppedDates.length > 0) {
      itemDroppedDatesByKey.set(itemKey, itemDroppedDates);
      for (const date of itemDroppedDates) {
        allDroppedDatesSet.add(date);
      }
    }
  }

  const droppedEatenGramsByKey = new Map<string, number>();
  const droppedEatenCountByKey = new Map<string, number>();

  if (allDroppedDatesSet.size > 0) {
    const droppedEatenByDateKey = new Map<DateKey, Map<string, { grams: number; count: number }>>();

    const addDroppedEaten = (date: DateKey, itemKey: string, grams: number, count: number) => {
      let byKey = droppedEatenByDateKey.get(date);
      if (!byKey) {
        byKey = new Map();
        droppedEatenByDateKey.set(date, byKey);
      }
      const existing = byKey.get(itemKey);
      if (existing) {
        existing.grams += grams;
        existing.count += count;
      } else {
        byKey.set(itemKey, { grams, count });
      }
    };

    if (input.plan) {
      for (const date of allDroppedDatesSet) {
        const resolvedSlots = resolveWeekDayMeals(input.plan, date);
        for (const resolved of resolvedSlots) {
          if (resolved.status !== "planned" || !resolved.meal || !resolved.items) continue;
          const dateSlotKey = `${date}:${resolved.slotId}`;
          if (eatenBeforeStartSet?.has(dateSlotKey)) continue;

          const linked = planEntriesByDateSlot?.get(dateSlotKey);
          if (!linked || linked.length === 0 || !linked.every((entry) => entry.status !== "planned")) continue;

          for (const item of resolved.items) {
            const itemKey = buildShoppingItemKey({ foodId: item.foodId, name: item.name });
            const count = isCountableMealItem({ countable: item.countable, servingLabel: item.servingLabel })
              ? item.amount
              : 0;
            addDroppedEaten(date, itemKey, item.totalGrams, count);
          }
        }
      }
    }

    for (const entry of input.entries) {
      if (entry.source === "quick-add") continue;
      if (!allDroppedDatesSet.has(entry.date)) continue;
      if (!countedManualEntryIdSet.has(entry.id)) continue;
      if (entry.status === "planned") continue;

      const itemKey = buildShoppingItemKey({ foodId: entry.foodId, name: entry.name });
      const count = isCountableMealItem({ servingLabel: entry.servingLabel }) ? entry.amount : 0;
      addDroppedEaten(entry.date, itemKey, entry.totalGrams, count);
    }

    for (const [itemKey, itemDroppedDates] of itemDroppedDatesByKey) {
      let totalGrams = 0;
      let totalCount = 0;
      for (const date of itemDroppedDates) {
        const stats = droppedEatenByDateKey.get(date)?.get(itemKey);
        if (stats) {
          totalGrams += stats.grams;
          totalCount += stats.count;
        }
      }
      if (totalGrams > 0) {
        droppedEatenGramsByKey.set(itemKey, totalGrams);
      }
      if (totalCount > 0) {
        droppedEatenCountByKey.set(itemKey, totalCount);
      }
    }
  }

  // 5. Evaluate delta state machine against `acquiredByKey` & `dismissedByKey` and assign aisles.
  const activeItemsByAisle = new Map<ShoppingAisle, ShoppingListViewItem[]>();
  const manualItemsByAisle = new Map<ShoppingAisle, ShoppingManualItem[]>();
  const activeItemsByKey = new Map<string, { viewItem: ShoppingListViewItem; bucket: ItemBucket }>();
  const hiddenItems: ShoppingHiddenItem[] = [];

  for (const aisle of SHOPPING_AISLE_ORDER) {
    activeItemsByAisle.set(aisle, []);
    manualItemsByAisle.set(aisle, []);
  }

  let acquiredCount = 0;
  let needMoreCount = 0;
  let toBuyCount = 0;
  let activeBucketCount = 0;

  for (const bucket of buckets.values()) {
    const requiredGrams = roundTwo(bucket.totalGrams);
    const plannedGrams = roundTwo(bucket.plannedGrams);
    const addedMealGrams = roundTwo(bucket.addedMealGrams);
    const manualAddedGrams = roundTwo(bucket.manualAddedGrams);
    const acquired = Object.hasOwn(acquiredByKey, bucket.key) ? acquiredByKey[bucket.key] : undefined;
    const dismissed = Object.hasOwn(dismissedByKey, bucket.key) ? dismissedByKey[bucket.key] : undefined;

    const { requiredLabel, countablePieces, hasMixedUnknownUnits } = formatRequiredLabel(bucket);
    const aisle = resolveItemAisle(
      bucket.key,
      bucket.foodId,
      bucket.name,
      input.aisleOverrides,
      input.foodCategoriesById,
      acquired?.aisle ?? bucket.fallbackAisle,
    );

    const contribOrder: Readonly<Record<ShoppingItemMealContribution["sourceKind"], number>> = {
      "week-plan": 0,
      "added-meal": 1,
      "added-item": 2,
    };
    const mealContributions: ShoppingItemMealContribution[] = Array.from(bucket.contributionsByGroupId.values())
      .map((c) => ({
        sourceKind: c.sourceKind,
        sourceId: c.sourceId,
        title: c.title,
        mealCount: c.occurrenceIds.size,
        grams: roundTwo(c.grams),
        ...(c.hasCount ? { count: Math.round(c.count * 10) / 10 } : {}),
      }))
      .sort((a, b) => {
        if (a.sourceKind !== b.sourceKind) {
          return contribOrder[a.sourceKind] - contribOrder[b.sourceKind];
        }
        return a.title.localeCompare(b.title, "pl");
      });

    if (dismissed !== undefined && requiredGrams <= dismissed.dismissedRequiredGrams + QUANTITY_DELTA_TOLERANCE_GRAMS) {
      hiddenItems.push({
        key: bucket.key,
        ...(bucket.foodId !== undefined ? { foodId: bucket.foodId } : {}),
        name: bucket.name,
        aisle,
        requiredGrams,
        requiredLabel,
        reason: dismissed.reason,
        plannedGrams,
        addedMealGrams,
        addedMealCount: bucket.addedMealIds.size,
        mealContributions,
        ...(dismissed.dismissedByOwnerId !== undefined ? { dismissedByOwnerId: dismissed.dismissedByOwnerId } : {}),
        ...(dismissed.dismissedByName !== undefined ? { dismissedByName: dismissed.dismissedByName } : {}),
        dismissedAt: dismissed.dismissedAt,
      });
      continue;
    }

    activeBucketCount += 1;

    const rawAcquiredGrams = acquired ? roundTwo(acquired.grams) : 0;
    const droppedEatenGrams = roundTwo(droppedEatenGramsByKey.get(bucket.key) ?? 0);
    const effectiveAcquiredGrams = acquired ? Math.max(0, roundTwo(rawAcquiredGrams - droppedEatenGrams)) : 0;
    const droppedEatenCount = roundTwo(droppedEatenCountByKey.get(bucket.key) ?? 0);
    const effectiveAcquiredCount =
      acquired?.count !== undefined ? Math.max(0, roundTwo(acquired.count - droppedEatenCount)) : undefined;
    const hasAcquired = acquired !== undefined && (effectiveAcquiredGrams > 0 || (effectiveAcquiredCount ?? 0) > 0);

    let status: ShoppingItemStatus;
    let deltaGrams: number | undefined;
    let spareGrams: number | undefined;
    let statusNote: string | undefined;

    const usePieceComparison =
      bucket.hasCountableEntries &&
      !bucket.countableKnownWeight &&
      !bucket.hasGramEntries &&
      effectiveAcquiredCount !== undefined;

    if (!hasAcquired) {
      status = "to-buy";
      toBuyCount += 1;
    } else if (usePieceComparison) {
      const acquiredPieces = effectiveAcquiredCount;
      if (bucket.countablePieces > acquiredPieces + QUANTITY_DELTA_TOLERANCE_PIECES) {
        status = "need-more";
        const deltaPieces = Math.round((bucket.countablePieces - acquiredPieces) * 10) / 10;
        statusNote = `Bought ${formatPieceCount(acquiredPieces)} pcs · Need +${formatPieceCount(deltaPieces)} pcs more`;
        needMoreCount += 1;
        toBuyCount += 1;
      } else {
        status = "acquired";
        acquiredCount += 1;
        if (acquiredPieces - bucket.countablePieces > QUANTITY_DELTA_TOLERANCE_PIECES) {
          const sparePieces = Math.round((acquiredPieces - bucket.countablePieces) * 10) / 10;
          statusNote = `${formatPieceCount(sparePieces)} pcs spare`;
        } else {
          statusNote = `${formatPieceCount(acquiredPieces)} pcs bought`;
        }
      }
    } else if (requiredGrams > effectiveAcquiredGrams + QUANTITY_DELTA_TOLERANCE_GRAMS) {
      status = "need-more";
      deltaGrams = roundTwo(requiredGrams - effectiveAcquiredGrams);
      statusNote = `Bought ${formatGramsWithUnit(effectiveAcquiredGrams)} · Need +${formatGramsWithUnit(deltaGrams)} more`;
      needMoreCount += 1;
      toBuyCount += 1;
    } else {
      status = "acquired";
      acquiredCount += 1;
      if (effectiveAcquiredGrams - requiredGrams > QUANTITY_DELTA_TOLERANCE_GRAMS) {
        spareGrams = roundTwo(effectiveAcquiredGrams - requiredGrams);
        statusNote = `${formatGramsWithUnit(spareGrams)} spare`;
      } else {
        statusNote = `${formatGramsWithUnit(effectiveAcquiredGrams)} bought`;
      }
    }

    const uncoveredEatenGrams = roundTwo(uncoveredEatenGramsByKey.get(bucket.key) ?? 0);
    const uncoveredEatenCount = roundTwo(uncoveredEatenCountByKey.get(bucket.key) ?? 0);

    const viewItem: ShoppingListViewItem = {
      key: bucket.key,
      ...(bucket.foodId !== undefined ? { foodId: bucket.foodId } : {}),
      name: bucket.name,
      aisle,
      requiredGrams,
      requiredLabel,
      ...(countablePieces !== undefined ? { countablePieces } : {}),
      hasMixedUnknownUnits,
      isCooked: bucket.isCooked,
      mealCount: bucket.mealOccurrenceIds.size,
      plannedGrams,
      addedMealGrams,
      ...(manualAddedGrams > 0 ? { manualAddedGrams } : {}),
      addedMealCount: bucket.addedMealIds.size,
      mealContributions,
      acquiredGrams: effectiveAcquiredGrams,
      ...(effectiveAcquiredCount !== undefined ? { acquiredCount: effectiveAcquiredCount } : {}),
      ...(droppedEatenGrams > 0 ? { droppedEatenGrams } : {}),
      ...(droppedEatenCount > 0 ? { droppedEatenCount } : {}),
      ...(uncoveredEatenGrams > 0 ? { uncoveredEatenGrams } : {}),
      ...(uncoveredEatenCount > 0 ? { uncoveredEatenCount } : {}),
      status,
      ...(deltaGrams !== undefined ? { deltaGrams } : {}),
      ...(spareGrams !== undefined ? { spareGrams } : {}),
      ...(statusNote !== undefined ? { statusNote } : {}),
      ...(hasAcquired && acquired.checkedByOwnerId !== undefined
        ? { checkedByOwnerId: acquired.checkedByOwnerId }
        : {}),
      ...(hasAcquired && acquired.checkedByName !== undefined ? { checkedByName: acquired.checkedByName } : {}),
    };

    activeItemsByAisle.get(aisle)!.push(viewItem);
    activeItemsByKey.set(bucket.key, { viewItem, bucket });
  }
  hiddenItems.sort((a, b) => a.name.localeCompare(b.name, "pl"));

  // 6. Surface acquired items whose required total dropped to 0 under `noLongerNeeded`.
  const noLongerNeeded: ShoppingListViewItem[] = [];
  for (const [key, acquired] of Object.entries(acquiredByKey)) {
    if (buckets.has(key)) continue;

    const droppedEatenGrams = Math.round((droppedEatenGramsByKey.get(key) ?? 0) * 100) / 100;
    const effectiveAcquiredGrams = Math.max(0, Math.round((acquired.grams - droppedEatenGrams) * 100) / 100);
    const droppedEatenCount = Math.round((droppedEatenCountByKey.get(key) ?? 0) * 100) / 100;
    const effectiveAcquiredCount =
      acquired.count !== undefined
        ? Math.max(0, Math.round((acquired.count - droppedEatenCount) * 100) / 100)
        : undefined;
    if (effectiveAcquiredGrams <= 0 && (effectiveAcquiredCount === undefined || effectiveAcquiredCount <= 0)) continue;

    const aisle = resolveItemAisle(
      key,
      undefined,
      acquired.name,
      input.aisleOverrides,
      input.foodCategoriesById,
      acquired.aisle,
    );

    const boughtLabel =
      effectiveAcquiredGrams > 0
        ? formatGramsWithUnit(effectiveAcquiredGrams)
        : `${formatPieceCount(effectiveAcquiredCount ?? 0)} pcs`;

    noLongerNeeded.push({
      key,
      name: acquired.name,
      aisle,
      requiredGrams: 0,
      requiredLabel: "0 g",
      hasMixedUnknownUnits: false,
      isCooked: isCookedFoodLabel(acquired.name),
      mealCount: 0,
      plannedGrams: 0,
      addedMealGrams: 0,
      addedMealCount: 0,
      mealContributions: [],
      acquiredGrams: effectiveAcquiredGrams,
      ...(effectiveAcquiredCount !== undefined ? { acquiredCount: effectiveAcquiredCount } : {}),
      ...(droppedEatenGrams > 0 ? { droppedEatenGrams } : {}),
      ...(droppedEatenCount > 0 ? { droppedEatenCount } : {}),
      status: "no-longer-needed",
      statusNote: `No longer needed (${boughtLabel} bought)`,
      ...(acquired.checkedByOwnerId !== undefined ? { checkedByOwnerId: acquired.checkedByOwnerId } : {}),
      ...(acquired.checkedByName !== undefined ? { checkedByName: acquired.checkedByName } : {}),
    });
  }
  noLongerNeeded.sort((a, b) => a.name.localeCompare(b.name, "pl"));

  // 7. Place standalone manual items into their aisles (untouched by plan edits).
  for (const manual of standaloneManualItems) {
    manualItemsByAisle.get(manual.aisle)!.push(manual);
    if (manual.checked) {
      acquiredCount += 1;
    } else {
      toBuyCount += 1;
    }
  }

  // 8. Build ordered aisle groups.
  const aisleGroups: ShoppingAisleGroup[] = [];
  for (const aisle of SHOPPING_AISLE_ORDER) {
    const items = activeItemsByAisle.get(aisle)!;
    const manuals = manualItemsByAisle.get(aisle)!;
    if (items.length === 0 && manuals.length === 0) continue;

    items.sort(
      (a, b) =>
        ITEM_STATUS_SORT_ORDER[a.status] - ITEM_STATUS_SORT_ORDER[b.status] || a.name.localeCompare(b.name, "pl"),
    );
    manuals.sort((a, b) => Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name, "pl"));

    const groupToBuyCount =
      items.filter((item) => item.status === "to-buy" || item.status === "need-more").length +
      manuals.filter((item) => !item.checked).length;

    aisleGroups.push({
      aisle,
      label: SHOPPING_AISLE_LABELS[aisle],
      items,
      manualItems: manuals,
      toBuyCount: groupToBuyCount,
    });
  }

  // 8b. Build meal groups (`By meal` view) via the shared pure builder.
  const recipeBatchByKey = new Map<string, ShoppingRecipeBatchCandidate>();
  for (const batch of recipeBatches) {
    recipeBatchByKey.set(batch.recipeKey, batch);
  }

  const mealGroupMetaMap = new Map<string, ShoppingMealGroupMetaInput>();
  for (const meta of mealGroupMetas.values()) {
    let subtitle: string;
    if (meta.sourceKind === "added-meal") {
      const label = meta.multiplierLabel ?? "Added";
      subtitle = meta.addedByName ? `${label} · Added by ${meta.addedByName}` : `${label} · Added`;
    } else if (meta.recipeKey !== undefined) {
      const batch = recipeBatchByKey.get(meta.recipeKey);
      const acc = recipeAccumulators.get(meta.recipeKey);
      if (batch?.isRoundedUp) {
        subtitle = `${batch.fullBatchesCount} ${batch.fullBatchesCount === 1 ? "batch" : "batches"} (${batch.fullBatchServings} servings)`;
      } else if (acc) {
        const servings = roundTwo(acc.plannedServings);
        subtitle = `${servings} ${servings === 1 ? "serving" : "servings"}`;
      } else {
        const count = meta.occurrenceIds.size;
        subtitle = `${count} ${count === 1 ? "meal" : "meals"}`;
      }
    } else {
      const count = meta.occurrenceIds.size;
      subtitle = `${count} ${count === 1 ? "meal" : "meals"}`;
    }

    mealGroupMetaMap.set(meta.id, {
      id: meta.id,
      sourceKind: meta.sourceKind,
      sourceId: meta.sourceId,
      title: meta.title,
      subtitle,
      ...(meta.multiplierLabel !== undefined ? { multiplierLabel: meta.multiplierLabel } : {}),
      ...(meta.addedByName !== undefined ? { addedByName: meta.addedByName } : {}),
      ...(meta.createdAt !== undefined ? { createdAt: meta.createdAt } : {}),
    });
  }

  const mealGroups = buildShoppingMealGroups({
    items: Array.from(activeItemsByKey.values(), ({ viewItem }) => viewItem),
    acquiredByKey,
    addedMeals,
    groupMetadata: mealGroupMetaMap,
  });

  const totalItems = activeBucketCount + standaloneManualItems.length;
  const progressPct = totalItems === 0 ? 0 : Math.round((acquiredCount / totalItems) * 100);

  return {
    weekKey,
    rangeStart,
    rangeEnd,
    isFutureWeek: defaultRange.isFutureWeek,
    aisleGroups,
    mealGroups,
    addedMeals: [...addedMeals],
    hiddenItems,
    noLongerNeeded,
    recipeBatches,
    summary: {
      totalItems,
      acquiredCount,
      needMoreCount,
      toBuyCount,
      noLongerNeededCount: noLongerNeeded.length,
      progressPct,
    },
  };
}

export type ComputeRangeCarryOverInput = {
  plan: WeekPlan | null;
  entries: readonly FoodEntry[];
  tripsByRange: Readonly<Record<string, ShoppingTripRecord>>;
  targetRangeStart: DateKey;
  targetRangeEnd: DateKey;
  nowIso: string;
};

export type ComputeRangeCarryOverResult = {
  overlappingTripKeys: string[];
  carriedTrip: ShoppingTripRecord | null;
};

function getTripCoveredDates(trip: ShoppingTripRecord): DateKey[] {
  const dateSet = new Set<DateKey>(enumerateShoppingDateRange(trip.rangeStart, trip.rangeEnd));
  if (trip.droppedCoveredDates) {
    for (const date of trip.droppedCoveredDates) {
      dateSet.add(date);
    }
  }
  return Array.from(dateSet).sort();
}

/**
 * Non-destructively merges all started shopping trips whose covered dates overlap
 * `[targetRangeStart, targetRangeEnd]` into one carried trip for the target range,
 * preserving dropped covered dates so `buildWeeklyShoppingList` can dynamically deduct
 * meals eaten on those days regardless of whether eating happens before or after switching.
 */
export function computeRangeCarryOver(input: ComputeRangeCarryOverInput): ComputeRangeCarryOverResult {
  const targetStart = input.targetRangeStart <= input.targetRangeEnd ? input.targetRangeStart : input.targetRangeEnd;
  const targetEnd = input.targetRangeStart <= input.targetRangeEnd ? input.targetRangeEnd : input.targetRangeStart;
  const targetRangeKey = makeShoppingRangeKey(targetStart, targetEnd);
  const targetDates = enumerateShoppingDateRange(targetStart, targetEnd);

  const overlapping: Array<[string, ShoppingTripRecord, DateKey[]]> = [];
  for (const [key, trip] of Object.entries(input.tripsByRange)) {
    if (!Object.hasOwn(input.tripsByRange, key)) continue;
    if (!trip.listStartedAt) continue;
    const coveredDates = getTripCoveredDates(trip);
    if (coveredDates.some((d) => targetStart <= d && d <= targetEnd)) {
      overlapping.push([key, trip, coveredDates]);
    }
  }

  if (overlapping.length === 0) {
    return { overlappingTripKeys: [], carriedTrip: null };
  }
  if (overlapping.length === 1 && overlapping[0]?.[0] === targetRangeKey) {
    return { overlappingTripKeys: [], carriedTrip: null };
  }

  const overlappingTripKeys = overlapping.map(([key]) => key);
  let earliestStartedAt = overlapping[0]![1].listStartedAt!;
  for (let i = 1; i < overlapping.length; i++) {
    const candidate = overlapping[i]![1].listStartedAt!;
    if (isTimestampBefore(candidate, earliestStartedAt)) {
      earliestStartedAt = candidate;
    }
  }

  const mergedAcquiredByKey: Record<string, ShoppingAcquiredRecord> = {};
  const mergedDismissedByKey: Record<string, ShoppingDismissedRecord> = {};
  const mergedEatenBeforeStartKeys = new Set<string>();
  const mergedCountedManualEntryIds = new Set<string>();
  const allCoveredDates = new Set<DateKey>();

  for (const [, trip, coveredDates] of overlapping) {
    for (const date of coveredDates) {
      allCoveredDates.add(date);
    }

    for (const key of trip.eatenBeforeStartKeys ?? []) {
      mergedEatenBeforeStartKeys.add(key);
    }

    for (const id of trip.countedManualEntryIds ?? []) {
      mergedCountedManualEntryIds.add(id);
    }

    if (trip.dismissedByKey) {
      for (const [itemKey, dismissed] of Object.entries(trip.dismissedByKey)) {
        if (!Object.hasOwn(trip.dismissedByKey, itemKey)) continue;
        const existing = Object.hasOwn(mergedDismissedByKey, itemKey) ? mergedDismissedByKey[itemKey] : undefined;
        if (!existing || isTimestampBefore(existing.dismissedAt, dismissed.dismissedAt)) {
          mergedDismissedByKey[itemKey] = {
            ...dismissed,
            dismissedRequiredGrams: Math.max(existing?.dismissedRequiredGrams ?? 0, dismissed.dismissedRequiredGrams),
          };
        }
      }
    }

    for (const [itemKey, acq] of Object.entries(trip.acquiredByKey)) {
      if (!Object.hasOwn(trip.acquiredByKey, itemKey)) continue;
      if (acq.grams <= 0 && (acq.count === undefined || acq.count <= 0)) continue;

      const acqCovered = acq.coveredDates ?? coveredDates;

      if (Object.hasOwn(mergedAcquiredByKey, itemKey)) {
        const existing = mergedAcquiredByKey[itemKey]!;
        const nextGrams = roundTwo(existing.grams + acq.grams);
        const nextCount =
          existing.count !== undefined || acq.count !== undefined
            ? roundTwo((existing.count ?? 0) + (acq.count ?? 0))
            : undefined;
        const resolvedAisle = existing.aisle ?? acq.aisle;
        const mergedCoveredDates = Array.from(
          new Set<DateKey>([...(existing.coveredDates ?? []), ...acqCovered]),
        ).sort();
        const mergedByMealSource: Record<string, number> = { ...(existing.acquiredByMealSource ?? {}) };
        if (acq.acquiredByMealSource) {
          for (const [sourceKey, grams] of Object.entries(acq.acquiredByMealSource)) {
            if (!Object.hasOwn(acq.acquiredByMealSource, sourceKey)) continue;
            mergedByMealSource[sourceKey] = roundTwo((mergedByMealSource[sourceKey] ?? 0) + grams);
          }
        }
        mergedAcquiredByKey[itemKey] = {
          grams: nextGrams,
          ...(nextCount !== undefined ? { count: nextCount } : {}),
          name: existing.name,
          ...(resolvedAisle !== undefined ? { aisle: resolvedAisle } : {}),
          coveredDates: mergedCoveredDates,
          ...(Object.keys(mergedByMealSource).length > 0 ? { acquiredByMealSource: mergedByMealSource } : {}),
          updatedAt: input.nowIso,
        };
      } else {
        mergedAcquiredByKey[itemKey] = {
          grams: roundTwo(acq.grams),
          ...(acq.count !== undefined ? { count: roundTwo(acq.count) } : {}),
          name: acq.name,
          ...(acq.aisle !== undefined ? { aisle: acq.aisle } : {}),
          coveredDates: Array.from(new Set<DateKey>(acqCovered)).sort(),
          ...(acq.acquiredByMealSource && Object.keys(acq.acquiredByMealSource).length > 0
            ? { acquiredByMealSource: { ...acq.acquiredByMealSource } }
            : {}),
          updatedAt: input.nowIso,
        };
      }
    }
  }

  const droppedCoveredDates = Array.from(allCoveredDates)
    .filter((d) => d < targetStart || d > targetEnd)
    .sort();

  const newlyCoveredDateSet = new Set<DateKey>(targetDates.filter((d) => !allCoveredDates.has(d)));
  const targetSnapshot = captureShoppingStartSnapshot({
    plan: input.plan,
    entries: input.entries,
    rangeStart: targetStart,
    rangeEnd: targetEnd,
  });

  if (newlyCoveredDateSet.size > 0) {
    for (const dateSlotKey of targetSnapshot.eatenBeforeStartKeys) {
      const datePart = dateSlotKey.slice(0, 10) as DateKey;
      if (newlyCoveredDateSet.has(datePart)) {
        mergedEatenBeforeStartKeys.add(dateSlotKey);
      }
    }
  }

  for (const entryId of targetSnapshot.countedManualEntryIds) {
    mergedCountedManualEntryIds.add(entryId);
  }

  return {
    overlappingTripKeys,
    carriedTrip: {
      rangeStart: targetStart,
      rangeEnd: targetEnd,
      listStartedAt: earliestStartedAt,
      eatenBeforeStartKeys: Array.from(mergedEatenBeforeStartKeys),
      countedManualEntryIds: Array.from(mergedCountedManualEntryIds),
      ...(droppedCoveredDates.length > 0 ? { droppedCoveredDates } : {}),
      acquiredByKey: mergedAcquiredByKey,
      ...(Object.keys(mergedDismissedByKey).length > 0 ? { dismissedByKey: mergedDismissedByKey } : {}),
      updatedAt: input.nowIso,
    },
  };
}

// ---------------------------------------------------------------------------
// Plain-Text Share Formatter
// ---------------------------------------------------------------------------

export function formatShoppingListShareText(
  view: ShoppingListView,
  options?: { includeChecked?: boolean; title?: string },
): string {
  const includeChecked = options?.includeChecked ?? false;
  const header = options?.title ?? `Shopping List (${view.rangeStart} – ${view.rangeEnd})`;
  const sections: string[] = [header];
  let itemLines = 0;

  for (const group of view.aisleGroups) {
    const plannedLines: string[] = [];
    for (const item of group.items) {
      const isChecked = item.status === "acquired";
      if (!includeChecked && isChecked) continue;

      const box = isChecked ? "[x]" : "[ ]";
      const quantityText =
        item.status === "need-more" && item.deltaGrams !== undefined
          ? `+${formatGramsWithUnit(item.deltaGrams)} more (${item.requiredLabel} total)`
          : item.requiredLabel;
      plannedLines.push(`- ${box} ${item.name} — ${quantityText}`);
    }

    const manualLines: string[] = [];
    for (const manual of group.manualItems) {
      if (!includeChecked && manual.checked) continue;
      const box = manual.checked ? "[x]" : "[ ]";
      manualLines.push(
        manual.quantityLabel ? `- ${box} ${manual.name} — ${manual.quantityLabel}` : `- ${box} ${manual.name}`,
      );
    }

    if (plannedLines.length === 0 && manualLines.length === 0) continue;

    sections.push("");
    sections.push(group.label);
    sections.push(...plannedLines, ...manualLines);
    itemLines += plannedLines.length + manualLines.length;
  }

  if (itemLines === 0) {
    sections.push("");
    sections.push("All items acquired.");
  }

  return sections.join("\n");
}
