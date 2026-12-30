import {
  buildShoppingItemKey,
  computeBakersDough,
  formatGramsWithUnit,
  getWeekStartDateKey,
  inferShoppingAisle,
  isCookedFoodLabel,
  isFoldableManualItem,
  makeShoppingRangeKey,
  normalizePolish,
  SHOPPING_AISLE_LABELS,
  SHOPPING_AISLE_ORDER,
  type DateKey,
  type FoodItem,
  type Recipe,
  type SavedMeal,
  type ServingOption,
  type SharedShoppingSnapshotItem,
  type SharedShoppingSnapshotPayload,
  type ShoppingAisle,
  type ShoppingAisleGroup,
  type ShoppingListRecord,
  type ShoppingListView as ShoppingListViewData,
  type ShoppingListViewItem,
  type ShoppingManualItem,
} from "@diana/contracts";
import type { FrequentMealBundle } from "../../store/foodLogEngine";

// ---------------------------------------------------------------------------
// Internal Formatting & Math Helpers
// ---------------------------------------------------------------------------

const GRAM_ONLY_SERVING_PATTERN = /^(100\s*)?(g|gr|gram|grams|gramy|ml)$/i;
const QUANTITY_TOLERANCE_GRAMS = 1;

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatCleanNumber(value: number): string {
  const rounded = roundTwo(value);
  if (Math.abs(rounded - Math.round(rounded)) < 0.005) {
    return String(Math.round(rounded));
  }
  return String(Number(rounded.toFixed(2)));
}

function isGramOnlyServing(serving: ServingOption): boolean {
  if (serving.grams <= 1) return true;
  return GRAM_ONLY_SERVING_PATTERN.test(serving.label.trim());
}

function cleanServingUnitLabel(rawLabel: string): string {
  let cleaned = rawLabel.trim();
  // Strip trailing parenthetical weight hints like "can (400 g)" or "kubek (150g)"
  cleaned = cleaned.replace(/\s*\([^)]*\b(?:g|ml|kg)\b[^)]*\)\s*$/i, "").trim();
  // Strip leading "1 " prefix like "1 can" or "1 szt."
  cleaned = cleaned.replace(/^1\s+/i, "").trim();
  return cleaned || rawLabel.trim();
}

function pluralizeUnitLabel(unitLabel: string, count: number): string {
  const trimmed = unitLabel.trim();
  if (!trimmed || Math.abs(count - 1) < 0.005) return trimmed;
  // Simple English pluralization for common pack words; leave Polish abbreviations/words untouched.
  const lower = trimmed.toLowerCase();
  if (
    lower === "can" ||
    lower === "tub" ||
    lower === "pack" ||
    lower === "bottle" ||
    lower === "jar" ||
    lower === "bag" ||
    lower === "bar" ||
    lower === "cup" ||
    lower === "slice" ||
    lower === "piece" ||
    lower === "egg" ||
    lower === "scoop" ||
    lower === "serving" ||
    lower === "portion"
  ) {
    return `${trimmed}s`;
  }
  if (lower === "box" || lower === "pouch" || lower === "bunch") {
    return `${trimmed}es`;
  }
  return trimmed;
}

export function formatPackQuantityLabel(params: { grams: number; count?: number; unitLabel?: string }): string {
  const safeGrams = Math.max(0, roundTwo(params.grams));
  const gramsStr = formatGramsWithUnit(safeGrams);
  if (params.count !== undefined && params.count > 0 && params.unitLabel?.trim()) {
    const unit = pluralizeUnitLabel(params.unitLabel, params.count);
    return `${formatCleanNumber(params.count)} ${unit} · ${gramsStr}`;
  }
  return gramsStr;
}

// ---------------------------------------------------------------------------
// 1. Default Pack / Serving Resolution
// ---------------------------------------------------------------------------

export type ResolvedFoodPack = {
  defaultGrams: number;
  stepGrams: number;
  defaultCount?: number;
  unitLabel?: string;
  isPackBased: boolean;
  displayLabel: string;
};

/**
 * Derives the default shopping pack/serving size in grams and unit label for a food item,
 * stepping by pack size when a non-gram serving option exists.
 */
export function resolveFoodDefaultPack(food: FoodItem): ResolvedFoodPack {
  const defaultServing = food.servings.find((s) => s.id === food.defaultServingId) ??
    food.servings[0] ?? { id: "g", label: "g", grams: 1 };

  const packServing = !isGramOnlyServing(defaultServing)
    ? defaultServing
    : food.servings.find((s) => !isGramOnlyServing(s));

  if (packServing) {
    const unitLabel = cleanServingUnitLabel(packServing.label);
    const stepGrams = roundTwo(packServing.grams);
    const usesDefaultServing = packServing.id === defaultServing.id;
    const rawCount =
      usesDefaultServing && Number.isFinite(food.defaultAmount) && food.defaultAmount > 0 ? food.defaultAmount : 1;
    const defaultCount = Math.max(1, Math.round(rawCount));
    const defaultGrams = roundTwo(stepGrams * defaultCount);
    return {
      defaultGrams,
      stepGrams,
      defaultCount,
      unitLabel,
      isPackBased: true,
      displayLabel: formatPackQuantityLabel({ grams: defaultGrams, count: defaultCount, unitLabel }),
    };
  }

  const rawGrams =
    Number.isFinite(food.defaultAmount) && food.defaultAmount > 0
      ? roundTwo(defaultServing.grams * food.defaultAmount)
      : 100;
  const defaultGrams = rawGrams >= 1 ? rawGrams : 100;
  const stepGrams = defaultGrams >= 100 ? 100 : 50;

  return {
    defaultGrams,
    stepGrams,
    isPackBased: false,
    displayLabel: formatGramsWithUnit(defaultGrams),
  };
}

// ---------------------------------------------------------------------------
// 2. Duplicate / Already-Bought Reopen Warning
// ---------------------------------------------------------------------------

export type DuplicateOrReopenWarning = {
  kind: "already-on-list" | "reopens-bought";
  message: string;
  existingGrams: number;
  reopenDeltaGrams?: number;
};

function findMatchingShoppingItem(
  params: { foodId?: string; name: string },
  existingItems: readonly ShoppingListViewItem[],
): ShoppingListViewItem | undefined {
  const targetKey = buildShoppingItemKey(params);
  const byKey = existingItems.find((item) => item.key === targetKey);
  if (byKey) return byKey;

  const cooked = isCookedFoodLabel(params.name);
  if (params.foodId) {
    const byFoodId = existingItems.find((item) => item.foodId === params.foodId && item.isCooked === cooked);
    if (byFoodId) return byFoodId;
  }

  const normalizedName = normalizePolish(params.name);
  if (!normalizedName) return undefined;
  return existingItems.find((item) => normalizePolish(item.name) === normalizedName && item.isCooked === cooked);
}

/**
 * Checks whether adding `addedGrams` of a food duplicates an existing shopping list item
 * or reopens an already-bought item, returning a user-facing warning when applicable.
 */
export function buildDuplicateOrReopenWarning(params: {
  foodId?: string;
  name: string;
  addedGrams: number;
  existingItems: readonly ShoppingListViewItem[];
}): DuplicateOrReopenWarning | null {
  const match = findMatchingShoppingItem(params, params.existingItems);
  if (!match) return null;

  const safeAdded = Math.max(0, roundTwo(params.addedGrams));

  if (match.acquiredGrams > QUANTITY_TOLERANCE_GRAMS) {
    const newTotal = roundTwo(match.requiredGrams + safeAdded);
    const reopenDelta = roundTwo(newTotal - match.acquiredGrams);
    const actorPrefix = match.checkedByName?.trim() ? `${match.checkedByName.trim()} already bought` : "Already bought";

    if (reopenDelta > QUANTITY_TOLERANCE_GRAMS) {
      return {
        kind: "reopens-bought",
        message: `${actorPrefix} ${formatGramsWithUnit(match.acquiredGrams)} — adding ${formatGramsWithUnit(safeAdded)} reopens it for +${formatGramsWithUnit(reopenDelta)}`,
        existingGrams: match.acquiredGrams,
        reopenDeltaGrams: reopenDelta,
      };
    }

    return {
      kind: "already-on-list",
      message: `${actorPrefix} ${formatGramsWithUnit(match.acquiredGrams)} (already covers +${formatGramsWithUnit(safeAdded)})`,
      existingGrams: match.acquiredGrams,
    };
  }

  const mealSuffix = match.mealCount > 0 ? ` for ${match.mealCount} ${match.mealCount === 1 ? "meal" : "meals"}` : "";

  return {
    kind: "already-on-list",
    message: `Already on list · ${formatGramsWithUnit(match.requiredGrams)}${mealSuffix}`,
    existingGrams: match.requiredGrams,
  };
}

// ---------------------------------------------------------------------------
// 3. Scale Recipe / Saved Meal / Frequent Meal Ingredients
// ---------------------------------------------------------------------------

export type ScaledShoppingIngredient = {
  key: string;
  foodId?: string;
  name: string;
  grams: number;
  count?: number;
  unitLabel?: string;
  aisle: ShoppingAisle;
  isCooked?: boolean;
  existingWarning: string | null;
};

export type ScaledMealIngredientsResult = {
  multiplierLabel: string;
  servings?: number;
  batches?: number;
  ingredients: ScaledShoppingIngredient[];
};

type RawScaledEntry = {
  foodId?: string;
  name: string;
  grams: number;
  count?: number;
  unitLabel?: string;
};

function resolveIngredientAisle(
  key: string,
  foodId: string | undefined,
  name: string,
  foodCategoriesById?: Readonly<Record<string, string>>,
  aisleOverridesByKey?: Readonly<Record<string, ShoppingAisle>>,
): ShoppingAisle {
  if (aisleOverridesByKey) {
    if (Object.hasOwn(aisleOverridesByKey, key)) {
      const byKey = aisleOverridesByKey[key];
      if (byKey) return byKey;
    }
    if (foodId && Object.hasOwn(aisleOverridesByKey, foodId)) {
      const byFood = aisleOverridesByKey[foodId];
      if (byFood) return byFood;
    }
  }
  const category = foodId && foodCategoriesById ? foodCategoriesById[foodId] : undefined;
  return inferShoppingAisle(name, category);
}

/**
 * Scales a recipe (standard or baker's), saved meal, or frequent meal into raw shopping
 * ingredients with unambiguous multiplier labels and merge/reopen badges.
 */
export function scaleRecipeOrMealIngredients(params: {
  sourceKind: "recipe" | "saved-meal" | "frequent-meal";
  recipe?: Recipe;
  savedMeal?: SavedMeal;
  frequentMeal?: FrequentMealBundle;
  mode: "batches" | "servings";
  amount: number;
  existingItems?: readonly ShoppingListViewItem[];
  foodCategoriesById?: Readonly<Record<string, string>>;
  aisleOverridesByKey?: Readonly<Record<string, ShoppingAisle>>;
}): ScaledMealIngredientsResult {
  const safeAmount = Number.isFinite(params.amount) && params.amount > 0 ? roundTwo(params.amount) : 1;
  const rawEntries: RawScaledEntry[] = [];
  let multiplierLabel = "";
  let servings: number | undefined;
  let batches: number | undefined;

  if (params.sourceKind === "recipe" && params.recipe) {
    const recipe = params.recipe;
    const baseServings =
      recipe.kind === "standard"
        ? recipe.servingsCount > 0
          ? recipe.servingsCount
          : 1
        : recipe.bakers.unitCount > 0
          ? recipe.bakers.unitCount
          : 1;

    let ratio: number;
    if (params.mode === "batches") {
      batches = safeAmount;
      servings = roundTwo(batches * baseServings);
      ratio = batches;
      const batchWord = Math.abs(batches - 1) < 0.005 ? "batch" : "batches";
      const servingWord = Math.abs(servings - 1) < 0.005 ? "serving" : "servings";
      multiplierLabel = `${formatCleanNumber(batches)} ${batchWord} = ${formatCleanNumber(servings)} ${servingWord}`;
    } else {
      servings = safeAmount;
      ratio = servings / baseServings;
      const servingWord = Math.abs(servings - 1) < 0.005 ? "serving" : "servings";
      multiplierLabel = `${formatCleanNumber(servings)} ${servingWord}`;
    }

    if (recipe.kind === "standard") {
      for (const ing of recipe.ingredients) {
        const scaledGrams = roundTwo(ing.grams * ratio);
        if (scaledGrams <= 0) continue;
        const hasUnit = ing.servingGrams !== undefined && ing.servingGrams > 1 && Boolean(ing.servingLabel);
        rawEntries.push({
          foodId: ing.foodId,
          name: ing.name,
          grams: scaledGrams,
          ...(hasUnit && ing.amount !== undefined ? { count: roundTwo(ing.amount * ratio) } : {}),
          ...(hasUnit && ing.servingLabel ? { unitLabel: cleanServingUnitLabel(ing.servingLabel) } : {}),
        });
      }
    } else {
      const computed = computeBakersDough(recipe.bakers);
      const flourPctSum = recipe.bakers.flours.reduce((sum, f) => sum + f.pct, 0);
      const safeFlourPctSum = flourPctSum > 0 ? flourPctSum : 100;

      for (const flour of recipe.bakers.flours) {
        const grams = roundTwo(computed.totalFlourGrams * (flour.pct / safeFlourPctSum) * ratio);
        if (grams > 0) {
          rawEntries.push({ foodId: flour.foodId, name: flour.name, grams });
        }
      }
      if (computed.saltGrams > 0) {
        rawEntries.push({ name: "Salt", grams: roundTwo(computed.saltGrams * ratio) });
      }
      if (computed.yeastGrams > 0) {
        rawEntries.push({ name: "Yeast", grams: roundTwo(computed.yeastGrams * ratio) });
      }
      if (computed.oilGrams > 0) {
        rawEntries.push({ name: "Oil", grams: roundTwo(computed.oilGrams * ratio) });
      }
      if (computed.sugarGrams > 0) {
        rawEntries.push({ name: "Sugar", grams: roundTwo(computed.sugarGrams * ratio) });
      }
      for (const addIn of recipe.bakers.otherDoughIngredients ?? []) {
        const grams = roundTwo(computed.totalFlourGrams * (addIn.pct / 100) * ratio);
        if (grams > 0) {
          rawEntries.push({ foodId: addIn.foodId, name: addIn.name, grams });
        }
      }
      for (const topping of computed.toppingsBatch) {
        const grams = roundTwo(topping.batchGrams * ratio);
        if (grams > 0) {
          rawEntries.push({ foodId: topping.foodId, name: topping.name, grams });
        }
      }
    }
  } else if (params.sourceKind === "saved-meal" && params.savedMeal) {
    servings = safeAmount;
    multiplierLabel = `${formatCleanNumber(safeAmount)} ${Math.abs(safeAmount - 1) < 0.005 ? "meal" : "meals"}`;
    for (const item of params.savedMeal.items) {
      const scaledGrams = roundTwo(item.totalGrams * safeAmount);
      if (scaledGrams <= 0) continue;
      const hasUnit = item.servingGrams > 1 && !GRAM_ONLY_SERVING_PATTERN.test(item.servingLabel.trim());
      rawEntries.push({
        foodId: item.foodId,
        name: item.name,
        grams: scaledGrams,
        ...(hasUnit
          ? { count: roundTwo(item.amount * safeAmount), unitLabel: cleanServingUnitLabel(item.servingLabel) }
          : {}),
      });
    }
  } else if (params.sourceKind === "frequent-meal" && params.frequentMeal) {
    servings = safeAmount;
    multiplierLabel = `${formatCleanNumber(safeAmount)} ${Math.abs(safeAmount - 1) < 0.005 ? "meal" : "meals"}`;
    for (const item of params.frequentMeal.items) {
      const scaledGrams = roundTwo(item.totalGrams * safeAmount);
      if (scaledGrams <= 0) continue;
      const hasUnit = item.servingGrams > 1 && !GRAM_ONLY_SERVING_PATTERN.test(item.servingLabel.trim());
      rawEntries.push({
        foodId: item.foodId,
        name: item.name,
        grams: scaledGrams,
        ...(hasUnit
          ? { count: roundTwo(item.amount * safeAmount), unitLabel: cleanServingUnitLabel(item.servingLabel) }
          : {}),
      });
    }
  } else {
    multiplierLabel = `${formatCleanNumber(safeAmount)} ${Math.abs(safeAmount - 1) < 0.005 ? "meal" : "meals"}`;
  }

  // Deduplicate identical ingredients within the same meal/recipe
  const mergedByKey = new Map<string, RawScaledEntry>();
  for (const entry of rawEntries) {
    const key = buildShoppingItemKey({
      ...(entry.foodId ? { foodId: entry.foodId } : {}),
      name: entry.name,
    });
    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, { ...entry });
    } else {
      existing.grams = roundTwo(existing.grams + entry.grams);
      if (existing.count !== undefined && entry.count !== undefined && existing.unitLabel === entry.unitLabel) {
        existing.count = roundTwo(existing.count + entry.count);
      } else {
        delete existing.count;
        delete existing.unitLabel;
      }
    }
  }

  const ingredients: ScaledShoppingIngredient[] = [];
  for (const [key, entry] of mergedByKey) {
    const cooked = isCookedFoodLabel(entry.name);
    const aisle = resolveIngredientAisle(
      key,
      entry.foodId,
      entry.name,
      params.foodCategoriesById,
      params.aisleOverridesByKey,
    );

    let existingWarning: string | null = null;
    if (params.existingItems && params.existingItems.length > 0) {
      const warning = buildDuplicateOrReopenWarning({
        ...(entry.foodId ? { foodId: entry.foodId } : {}),
        name: entry.name,
        addedGrams: entry.grams,
        existingItems: params.existingItems,
      });
      if (warning) {
        if (warning.kind === "reopens-bought" && warning.reopenDeltaGrams !== undefined) {
          existingWarning = `Reopens +${formatGramsWithUnit(warning.reopenDeltaGrams)}`;
        } else {
          existingWarning = `Merges with ${formatGramsWithUnit(warning.existingGrams)}`;
        }
      }
    }

    ingredients.push({
      key,
      ...(entry.foodId ? { foodId: entry.foodId } : {}),
      name: entry.name,
      grams: entry.grams,
      ...(entry.count !== undefined ? { count: entry.count } : {}),
      ...(entry.unitLabel !== undefined ? { unitLabel: entry.unitLabel } : {}),
      aisle,
      ...(cooked ? { isCooked: true } : {}),
      existingWarning,
    });
  }

  return {
    multiplierLabel,
    ...(servings !== undefined ? { servings } : {}),
    ...(batches !== undefined ? { batches } : {}),
    ingredients,
  };
}

// ---------------------------------------------------------------------------
// 4. Meal-Aware Removal Breakdown
// ---------------------------------------------------------------------------

export type RemovalBreakdown = {
  title: string;
  lines: string[];
  canRemoveOnlyAdded: boolean;
  addedGrams: number;
  totalGrams: number;
  isMealLinked: boolean;
};

/**
 * Builds the owner-aware removal confirmation breakdown for a shopping list item,
 * distinguishing planned Week plan quantities from added meal quantities.
 */
export function buildRemovalBreakdown(params: {
  item: ShoppingListViewItem;
  ownerDisplayName?: string;
  rangeLabel: string;
}): RemovalBreakdown {
  const { item, rangeLabel } = params;
  const ownerName = params.ownerDisplayName?.trim();
  const planOwnerLabel = ownerName ? `${ownerName}'s Week plan` : "your Week plan";

  const totalGrams = roundTwo(item.requiredGrams);
  const plannedGrams = roundTwo(item.plannedGrams);
  const addedGrams = roundTwo(item.addedMealGrams);
  const isMealLinked = item.mealContributions.length > 0 || plannedGrams > 0 || addedGrams > 0;
  const canRemoveOnlyAdded = plannedGrams > 0 && addedGrams > 0;

  const lines: string[] = [];

  const plannedContribs = item.mealContributions.filter((c) => c.sourceKind === "week-plan");
  const addedContribs = item.mealContributions.filter((c) => c.sourceKind === "added-meal");

  if (plannedContribs.length > 0) {
    const plannedMealCount = plannedContribs.reduce((sum, c) => sum + c.mealCount, 0);
    const plannedSum = roundTwo(plannedContribs.reduce((sum, c) => sum + c.grams, 0));
    lines.push(
      `${formatGramsWithUnit(plannedSum)} for ${plannedMealCount} planned ${plannedMealCount === 1 ? "meal" : "meals"} in ${planOwnerLabel} (${rangeLabel})`,
    );
  } else if (plannedGrams > 0) {
    lines.push(`${formatGramsWithUnit(plannedGrams)} for ${planOwnerLabel} (${rangeLabel})`);
  }

  if (addedContribs.length > 0) {
    for (const contrib of addedContribs) {
      lines.push(`${formatGramsWithUnit(contrib.grams)} for ${contrib.title} (added meal)`);
    }
  } else if (addedGrams > 0) {
    lines.push(`${formatGramsWithUnit(addedGrams)} from added meals`);
  }

  if (plannedGrams > 0) {
    lines.push(
      `Removing hides it from this shopping list without changing ${planOwnerLabel}. You can restore it anytime.`,
    );
  }

  return {
    title: `Remove ${item.name} (${formatGramsWithUnit(totalGrams)})?`,
    lines,
    canRemoveOnlyAdded,
    addedGrams,
    totalGrams,
    isMealLinked,
  };
}

// ---------------------------------------------------------------------------
// 5. Shared Shopping Snapshot <-> View Conversions
// ---------------------------------------------------------------------------

function toSnapshotItem(item: ShoppingListViewItem): SharedShoppingSnapshotItem {
  return {
    key: item.key,
    ...(item.foodId !== undefined ? { foodId: item.foodId } : {}),
    name: item.name,
    aisle: item.aisle,
    requiredGrams: item.requiredGrams,
    requiredLabel: item.requiredLabel,
    ...(item.countablePieces !== undefined ? { countablePieces: item.countablePieces } : {}),
    hasMixedUnknownUnits: item.hasMixedUnknownUnits,
    isCooked: item.isCooked,
    mealCount: item.mealCount,
    plannedGrams: item.plannedGrams,
    addedMealGrams: item.addedMealGrams,
    addedMealCount: item.addedMealCount,
    mealContributions: item.mealContributions,
    acquiredGrams: item.acquiredGrams,
    ...(item.acquiredCount !== undefined ? { acquiredCount: item.acquiredCount } : {}),
    status: item.status,
    ...(item.deltaGrams !== undefined ? { deltaGrams: item.deltaGrams } : {}),
    ...(item.spareGrams !== undefined ? { spareGrams: item.spareGrams } : {}),
    ...(item.statusNote !== undefined ? { statusNote: item.statusNote } : {}),
    ...(item.checkedByOwnerId !== undefined ? { checkedByOwnerId: item.checkedByOwnerId } : {}),
    ...(item.checkedByName !== undefined ? { checkedByName: item.checkedByName } : {}),
  };
}

export function buildSnapshotFromShoppingListView(params: {
  view: ShoppingListViewData;
  record: ShoppingListRecord | null;
  aisleOverrides: Readonly<Record<string, ShoppingAisle>>;
  ownerName?: string;
}): SharedShoppingSnapshotPayload {
  const { view, record, aisleOverrides, ownerName } = params;
  const activeRangeKey = makeShoppingRangeKey(view.rangeStart, view.rangeEnd);
  const activeTrip =
    record?.tripsByRange && Object.hasOwn(record.tripsByRange, activeRangeKey)
      ? record.tripsByRange[activeRangeKey]
      : undefined;

  const acquiredByKey = activeTrip?.acquiredByKey ?? record?.acquiredByKey ?? {};
  const dismissedByKey = activeTrip?.dismissedByKey ?? record?.dismissedByKey ?? {};
  const manualItems = record?.manualItems ?? view.aisleGroups.flatMap((g) => g.manualItems);

  return {
    weekKey: view.weekKey,
    rangeStart: view.rangeStart,
    rangeEnd: view.rangeEnd,
    ...(ownerName ? { ownerName } : {}),
    items: view.aisleGroups.flatMap((g) => g.items.map(toSnapshotItem)),
    noLongerNeeded: view.noLongerNeeded.map(toSnapshotItem),
    mealGroups: view.mealGroups,
    hiddenItems: view.hiddenItems,
    recipeBatches: view.recipeBatches,
    addedMeals: view.addedMeals,
    manualItems,
    acquiredByKey,
    dismissedByKey,
    aisleOverrides: { ...aisleOverrides },
  };
}

function canonicalizeForPublishDiff(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForPublishDiff);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeForPublishDiff(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic, tombstone-invariant serialization for comparing an outgoing owner
 * snapshot against a reconciled server snapshot without looping on server-only metadata.
 */
export function serializeSnapshotForPublishDiff(snapshot: SharedShoppingSnapshotPayload): string {
  const { tombstones: _tombstones, ...withoutTombstones } = snapshot;
  return JSON.stringify(canonicalizeForPublishDiff(withoutTombstones));
}

export function computeSnapshotToBuyCount(snapshot: SharedShoppingSnapshotPayload): number {
  const itemsToBuy = snapshot.items.filter((i) => i.status !== "acquired").length;
  const manualToBuy = snapshot.manualItems.filter((m) => !isFoldableManualItem(m) && !m.checked).length;
  return itemsToBuy + manualToBuy;
}

function antiJumpSortRank(item: ShoppingListViewItem, remotelyCheckedSet: ReadonlySet<string>): number {
  if (item.status === "need-more") return 0;
  if (item.status === "to-buy") return 1;
  if (item.status === "acquired") return remotelyCheckedSet.has(item.key) ? 1 : 2;
  return 3;
}

export function sortAisleItemsWithAntiJump(
  items: readonly ShoppingListViewItem[],
  remotelyCheckedSet: ReadonlySet<string>,
): ShoppingListViewItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = antiJumpSortRank(a, remotelyCheckedSet) - antiJumpSortRank(b, remotelyCheckedSet);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name, "pl");
  });
}

export function sortManualItemsWithAntiJump(
  manualItems: readonly ShoppingManualItem[],
  remotelyCheckedSet: ReadonlySet<string>,
): ShoppingManualItem[] {
  return [...manualItems].sort((a, b) => {
    const aSunk = a.checked && !remotelyCheckedSet.has(`manual:${a.id}`);
    const bSunk = b.checked && !remotelyCheckedSet.has(`manual:${b.id}`);
    if (aSunk !== bSunk) return Number(aSunk) - Number(bSunk);
    return a.name.localeCompare(b.name, "pl");
  });
}

export function buildShoppingListViewFromSnapshot(params: {
  snapshot: SharedShoppingSnapshotPayload;
  todayDateKey: DateKey;
  remotelyCheckedKeysInPlace?: readonly string[];
}): ShoppingListViewData {
  const { snapshot, todayDateKey, remotelyCheckedKeysInPlace = [] } = params;
  const remotelyCheckedSet = new Set(remotelyCheckedKeysInPlace);

  const itemsByAisle = new Map<ShoppingAisle, ShoppingListViewItem[]>();
  const manualByAisle = new Map<ShoppingAisle, ShoppingManualItem[]>();

  for (const item of snapshot.items) {
    const list = itemsByAisle.get(item.aisle) ?? [];
    list.push(item);
    itemsByAisle.set(item.aisle, list);
  }

  const visibleManualItems = snapshot.manualItems.filter((manual) => !isFoldableManualItem(manual));
  for (const manual of visibleManualItems) {
    const list = manualByAisle.get(manual.aisle) ?? [];
    list.push(manual);
    manualByAisle.set(manual.aisle, list);
  }

  const aisleGroups: ShoppingAisleGroup[] = [];
  for (const aisle of SHOPPING_AISLE_ORDER) {
    const rawItems = itemsByAisle.get(aisle) ?? [];
    const rawManual = manualByAisle.get(aisle) ?? [];
    if (rawItems.length === 0 && rawManual.length === 0) continue;

    const sortedItems = sortAisleItemsWithAntiJump(rawItems, remotelyCheckedSet);
    const sortedManual = sortManualItemsWithAntiJump(rawManual, remotelyCheckedSet);
    const toBuyCount =
      sortedItems.filter((i) => i.status !== "acquired").length + sortedManual.filter((m) => !m.checked).length;

    aisleGroups.push({
      aisle,
      label: SHOPPING_AISLE_LABELS[aisle],
      items: sortedItems,
      manualItems: sortedManual,
      toBuyCount,
    });
  }

  const totalItems = snapshot.items.length + visibleManualItems.length;
  const acquiredCount =
    snapshot.items.filter((i) => i.status === "acquired").length + visibleManualItems.filter((m) => m.checked).length;
  const needMoreCount = snapshot.items.filter((i) => i.status === "need-more").length;
  const toBuyCount = totalItems - acquiredCount;
  const noLongerNeededCount = snapshot.noLongerNeeded.length;
  const progressPct = totalItems > 0 ? Math.round((acquiredCount / totalItems) * 100) : 0;

  return {
    weekKey: snapshot.weekKey,
    rangeStart: snapshot.rangeStart,
    rangeEnd: snapshot.rangeEnd,
    isFutureWeek: snapshot.weekKey > getWeekStartDateKey(todayDateKey),
    aisleGroups,
    mealGroups: snapshot.mealGroups,
    addedMeals: snapshot.addedMeals,
    hiddenItems: snapshot.hiddenItems ?? [],
    noLongerNeeded: snapshot.noLongerNeeded,
    recipeBatches: snapshot.recipeBatches,
    summary: {
      totalItems,
      acquiredCount,
      needMoreCount,
      toBuyCount,
      noLongerNeededCount,
      progressPct,
    },
  };
}
