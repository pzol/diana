import { weekdayIndexFromDateKey } from "./dayBudgets";
import { roundKcal, roundMacro, scaleExtendedNutrients, sumMacros } from "./nutrition";
import type { DailyTargets, DateKey, FoodEntry } from "./schemas";
import { getWeekDateKeys, isEntryOwnedByPlanSlot, isSlotFulfilledByEatenEntry } from "./weekPlan";
import type {
  WeekPlan,
  WeekPlanDayOverride,
  WeekPlanMealItemSnapshot,
  WeekPlanMealSnapshot,
  WeekPlanSlot,
} from "./weekPlan";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const FIT_TO_GOAL_MIN_SCALE = 0.8;
export const FIT_TO_GOAL_MAX_SCALE = 1.25;
export const FIT_TO_GOAL_TOLERANCE_PCT = 0.05;

/**
 * Per-item safety bounds when concentrating a meal's calorie adjustment onto
 * carb/fat-dominant weighable items (the meal's overall effective scale is still
 * strictly bounded to [FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE]).
 */
const CARB_FAT_ITEM_MIN_SCALE = 0.5;
const CARB_FAT_ITEM_MAX_SCALE = 1.6;

/** Matches countable serving labels in English and Polish (eggs, scoops, slices, packs, etc.). */
const COUNTABLE_SERVING_PATTERN =
  /(^|[^a-ząćęłńóśźż0-9])(egg|eggs|scoop|scoops|slice|slices|pack|packs|piece|pieces|unit|units|szt|sztuk[ai]?|miark[aię]|kromk[aię]|jajk[oa]|jajek|opak|opakowani[ae])($|[^a-ząćęłńóśźż0-9])/i;

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type FitToGoalScope = { kind: "day"; dateKey: DateKey } | { kind: "remaining-week"; fromDateKey: DateKey };

export type FitToGoalInput = {
  plan: WeekPlan;
  scope: FitToGoalScope;
  getTargetForDate: (dateKey: DateKey) => DailyTargets;
  lockedSlotIds?: ReadonlySet<string>;
  lockedSlotsByDate?: Readonly<Record<DateKey, ReadonlySet<string>>>;
  eatenKcalByDate?: Readonly<Record<DateKey, number>>;
  manualPlannedKcalByDate?: Readonly<Record<DateKey, number>>;
  fulfilledSlotIdsByDate?: Readonly<Record<DateKey, ReadonlySet<string>>>;
  existingEntries?: readonly FoodEntry[];
};

export type FitToGoalDayStatus = "fitted" | "already-on-target" | "capped" | "incomplete";

export type FitToGoalGapAction = "add-snack" | "swap-dinner";

export type FitToGoalItemDelta = {
  foodId: string;
  name: string;
  servingLabel: string;
  baseGrams: number;
  fittedGrams: number;
  deltaGrams: number;
  baseAmount: number;
  fittedAmount: number;
  baseKcal: number;
  fittedKcal: number;
  countable: boolean;
};

export type FitToGoalMealPreview = {
  slotId: string;
  title: string;
  baseKcal: number;
  fittedKcal: number;
  scaleFactor: number;
  locked: boolean;
  fulfilled?: boolean;
  isRecipe: boolean;
  sharedAcrossDays: boolean;
  fittedRecipeServings?: number;
  itemDeltas: FitToGoalItemDelta[];
};

export type FitToGoalDayPreview = {
  dateKey: DateKey;
  targetKcal: number;
  baseKcal: number;
  fittedKcal: number;
  status: FitToGoalDayStatus;
  /** Positive when under target (`targetKcal - fittedKcal`), negative when over target. */
  gapKcal: number;
  gapAction?: FitToGoalGapAction;
  meals: FitToGoalMealPreview[];
};

export type FitToGoalResult = {
  updatedPlan: WeekPlan;
  days: FitToGoalDayPreview[];
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundScaleFactor(value: number): number {
  return Math.round(value * 100) / 100;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 1;
  }
  const left = sorted[mid - 1] ?? 1;
  const right = sorted[mid] ?? 1;
  return (left + right) / 2;
}

function isLunchSlot(slot: WeekPlanSlot): boolean {
  return slot.id === "lunch" || (slot.hour >= 11 && slot.hour <= 14);
}

export function isCountableMealItem(item: Pick<WeekPlanMealItemSnapshot, "countable" | "servingLabel">): boolean {
  if (item.countable === true) return true;
  if (item.countable === false) return false;
  return COUNTABLE_SERVING_PATTERN.test(item.servingLabel);
}

function isCarbFatDominant(item: Pick<WeekPlanMealItemSnapshot, "protein" | "fat" | "carbs">): boolean {
  return item.carbs * 4 + item.fat * 9 > item.protein * 4;
}

function gramRoundingStep(grams: number): number {
  return grams >= 100 ? 10 : 5;
}

function cloneItem(item: WeekPlanMealItemSnapshot): WeekPlanMealItemSnapshot {
  return {
    ...item,
    ...(item.allergens !== undefined ? { allergens: [...item.allergens] } : {}),
    ...(item.traces !== undefined ? { traces: [...item.traces] } : {}),
    ...(item.dietaryTags !== undefined ? { dietaryTags: [...item.dietaryTags] } : {}),
  };
}

function clonePlan(plan: WeekPlan): WeekPlan {
  return {
    ...plan,
    slots: plan.slots.map((slot) => ({
      ...slot,
      rules: slot.rules.map((rule) => ({
        ...rule,
        days: [...rule.days],
        meal: {
          ...rule.meal,
          items: rule.meal.items.map(cloneItem),
        },
      })),
      overrides: Object.fromEntries(
        Object.entries(slot.overrides).map(([dateKey, override]) => {
          switch (override.kind) {
            case "skip":
              return [dateKey, { kind: "skip" as const }];
            case "replace":
              return [
                dateKey,
                {
                  ...override,
                  meal: {
                    ...override.meal,
                    items: override.meal.items.map(cloneItem),
                  },
                  ...(override.scaledItems !== undefined ? { scaledItems: override.scaledItems.map(cloneItem) } : {}),
                },
              ];
            case "scale":
              return [
                dateKey,
                {
                  ...override,
                  scaledItems: override.scaledItems.map(cloneItem),
                },
              ];
          }
        }),
      ),
    })),
  };
}

function scaleItemUniformly(item: WeekPlanMealItemSnapshot, factor: number): WeekPlanMealItemSnapshot {
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  if (Math.abs(safeFactor - 1) < 1e-6) return cloneItem(item);

  const scaledExtended = scaleExtendedNutrients(item, safeFactor);
  return {
    ...cloneItem(item),
    amount: Math.max(0.01, roundMacro(item.amount * safeFactor)),
    totalGrams: Math.max(0.1, roundMacro(item.totalGrams * safeFactor)),
    kcal: roundKcal(item.kcal * safeFactor),
    protein: roundMacro(item.protein * safeFactor),
    fat: roundMacro(item.fat * safeFactor),
    carbs: roundMacro(item.carbs * safeFactor),
    ...(scaledExtended.fiber !== undefined ? { fiber: scaledExtended.fiber } : {}),
    ...(scaledExtended.sugars !== undefined ? { sugars: scaledExtended.sugars } : {}),
    ...(scaledExtended.saturatedFat !== undefined ? { saturatedFat: scaledExtended.saturatedFat } : {}),
    ...(scaledExtended.salt !== undefined ? { salt: scaledExtended.salt } : {}),
    ...(scaledExtended.alcohol !== undefined ? { alcohol: scaledExtended.alcohol } : {}),
  };
}

function scaleItemToGrams(item: WeekPlanMealItemSnapshot, targetGrams: number): WeekPlanMealItemSnapshot {
  const safeGrams = Math.max(0.1, roundMacro(targetGrams));
  if (Math.abs(safeGrams - item.totalGrams) < 0.05) return cloneItem(item);

  const ratio = item.totalGrams > 0 ? safeGrams / item.totalGrams : 1;
  const scaledExtended = scaleExtendedNutrients(item, ratio);
  const nextAmount =
    item.servingGrams > 0
      ? Math.max(0.01, roundMacro(safeGrams / item.servingGrams))
      : Math.max(0.01, roundMacro(item.amount * ratio));

  return {
    ...cloneItem(item),
    amount: nextAmount,
    totalGrams: safeGrams,
    kcal: roundKcal(item.kcal * ratio),
    protein: roundMacro(item.protein * ratio),
    fat: roundMacro(item.fat * ratio),
    carbs: roundMacro(item.carbs * ratio),
    ...(scaledExtended.fiber !== undefined ? { fiber: scaledExtended.fiber } : {}),
    ...(scaledExtended.sugars !== undefined ? { sugars: scaledExtended.sugars } : {}),
    ...(scaledExtended.saturatedFat !== undefined ? { saturatedFat: scaledExtended.saturatedFat } : {}),
    ...(scaledExtended.salt !== undefined ? { salt: scaledExtended.salt } : {}),
    ...(scaledExtended.alcohol !== undefined ? { alcohol: scaledExtended.alcohol } : {}),
  };
}

function buildItemDeltas(
  baseItems: readonly WeekPlanMealItemSnapshot[],
  fittedItems: readonly WeekPlanMealItemSnapshot[],
): FitToGoalItemDelta[] {
  const deltas: FitToGoalItemDelta[] = [];
  for (let i = 0; i < baseItems.length; i += 1) {
    const base = baseItems[i];
    const fitted = fittedItems[i] ?? base;
    if (!base || !fitted) continue;
    const deltaGrams = roundMacro(fitted.totalGrams - base.totalGrams);
    if (Math.abs(deltaGrams) < 0.05 && Math.abs(fitted.kcal - base.kcal) < 0.5) {
      continue;
    }
    deltas.push({
      foodId: base.foodId,
      name: base.name,
      servingLabel: base.servingLabel,
      baseGrams: base.totalGrams,
      fittedGrams: fitted.totalGrams,
      deltaGrams: fitted.totalGrams >= base.totalGrams ? deltaGrams : -roundMacro(base.totalGrams - fitted.totalGrams),
      baseAmount: base.amount,
      fittedAmount: fitted.amount,
      baseKcal: base.kcal,
      fittedKcal: fitted.kcal,
      countable: isCountableMealItem(base),
    });
  }
  return deltas;
}

// ---------------------------------------------------------------------------
// Single-Meal Scaling
// ---------------------------------------------------------------------------

type ScaledMealOutcome = {
  scaledItems: WeekPlanMealItemSnapshot[];
  fittedKcal: number;
  scaleFactor: number;
  fittedRecipeServings?: number;
  changed: boolean;
};

/**
 * Scales a whole recipe uniformly by portion multiplier, clamped to [0.8, 1.25]
 * and biased at or just below `targetMealKcal`.
 */
function scaleRecipeMeal(meal: WeekPlanMealSnapshot, baseKcal: number, targetMealKcal: number): ScaledMealOutcome {
  if (baseKcal <= 0) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: 0,
      scaleFactor: 1,
      ...(meal.recipePlannedServings !== undefined ? { fittedRecipeServings: meal.recipePlannedServings } : {}),
      changed: false,
    };
  }

  const rawRatio = clamp(targetMealKcal / baseKcal, FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE);
  let factor = clamp(roundScaleFactor(rawRatio), FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE);
  let scaledItems = meal.items.map((item) => scaleItemUniformly(item, factor));
  let fittedKcal = sumMacros(scaledItems).kcal;

  // Ceiling bias: if rounding pushed kcal above targetMealKcal, step down by 0.01 until <= target (within min scale).
  while (fittedKcal > targetMealKcal && factor > FIT_TO_GOAL_MIN_SCALE) {
    const nextFactor = Math.max(FIT_TO_GOAL_MIN_SCALE, roundScaleFactor(factor - 0.01));
    if (nextFactor === factor) break;
    const candidateItems = meal.items.map((item) => scaleItemUniformly(item, nextFactor));
    const candidateKcal = sumMacros(candidateItems).kcal;
    factor = nextFactor;
    scaledItems = candidateItems;
    fittedKcal = candidateKcal;
  }

  const changed = Math.abs(factor - 1) >= 0.005;
  if (!changed) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: baseKcal,
      scaleFactor: 1,
      ...(meal.recipePlannedServings !== undefined ? { fittedRecipeServings: meal.recipePlannedServings } : {}),
      changed: false,
    };
  }

  const fittedRecipeServings =
    meal.recipePlannedServings !== undefined
      ? Math.max(0.1, roundScaleFactor(meal.recipePlannedServings * factor))
      : undefined;

  return {
    scaledItems,
    fittedKcal,
    scaleFactor: factor,
    ...(fittedRecipeServings !== undefined ? { fittedRecipeServings } : {}),
    changed: true,
  };
}

/**
 * Scales a multi-item meal:
 * - Countable items stay fixed at their base amount.
 * - Weighable carb/fat-dominant items absorb the calorie delta first (protecting protein).
 * - Falls back to all weighable items if carb/fat items alone cannot absorb the delta.
 * - Rounds weighable grams to nearest 5 g (or 10 g when >= 100 g), biasing at or just below `targetMealKcal`.
 * - Enforces meal-level effective scale strictly within [0.8, 1.25].
 */
function scaleMultiItemMeal(meal: WeekPlanMealSnapshot, baseKcal: number, targetMealKcal: number): ScaledMealOutcome {
  if (baseKcal <= 0) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: 0,
      scaleFactor: 1,
      changed: false,
    };
  }

  const minMealKcal = Math.round(baseKcal * FIT_TO_GOAL_MIN_SCALE);
  const maxMealKcal = Math.round(baseKcal * FIT_TO_GOAL_MAX_SCALE);
  const clampedTargetKcal = clamp(targetMealKcal, minMealKcal, maxMealKcal);
  const deltaKcal = clampedTargetKcal - baseKcal;

  if (Math.abs(deltaKcal) < 1) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: baseKcal,
      scaleFactor: 1,
      changed: false,
    };
  }

  const weighableIndices: number[] = [];
  const carbFatIndices: number[] = [];

  for (let i = 0; i < meal.items.length; i += 1) {
    const item = meal.items[i];
    if (!item) continue;
    if (isCountableMealItem(item) || item.totalGrams <= 0 || item.kcal <= 0) continue;
    weighableIndices.push(i);
    if (isCarbFatDominant(item)) {
      carbFatIndices.push(i);
    }
  }

  if (weighableIndices.length === 0) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: baseKcal,
      scaleFactor: 1,
      changed: false,
    };
  }

  // Compute raw target grams for each item.
  const rawGramsByIndex = meal.items.map((item) => item.totalGrams);
  const activeScaledIndices = new Set<number>();

  let remainingDelta = deltaKcal;

  // Pass 1: Carb/fat-dominant weighable items.
  if (carbFatIndices.length > 0) {
    const carbFatKcal = carbFatIndices.reduce((sum, idx) => sum + (meal.items[idx]?.kcal ?? 0), 0);
    if (carbFatKcal > 0) {
      const desiredRatio = (carbFatKcal + remainingDelta) / carbFatKcal;
      const appliedRatio = clamp(desiredRatio, CARB_FAT_ITEM_MIN_SCALE, CARB_FAT_ITEM_MAX_SCALE);
      let absorbed = 0;
      for (const idx of carbFatIndices) {
        const item = meal.items[idx];
        if (!item) continue;
        rawGramsByIndex[idx] = item.totalGrams * appliedRatio;
        activeScaledIndices.add(idx);
        absorbed += item.kcal * (appliedRatio - 1);
      }
      remainingDelta -= absorbed;
    }
  }

  // Pass 2: Fall back to remaining weighable (protein-dominant) items if significant delta remains.
  if (Math.abs(remainingDelta) > 5) {
    const proteinWeighableIndices = weighableIndices.filter((idx) => !carbFatIndices.includes(idx));
    const fallbackIndices = proteinWeighableIndices.length > 0 ? proteinWeighableIndices : weighableIndices;
    const fallbackKcal = fallbackIndices.reduce((sum, idx) => {
      const item = meal.items[idx];
      if (!item || item.totalGrams <= 0) return sum;
      const currentGrams = rawGramsByIndex[idx] ?? item.totalGrams;
      return sum + item.kcal * (currentGrams / item.totalGrams);
    }, 0);

    if (fallbackKcal > 0) {
      const desiredRatio = (fallbackKcal + remainingDelta) / fallbackKcal;
      const appliedRatio = clamp(desiredRatio, FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE);
      for (const idx of fallbackIndices) {
        const item = meal.items[idx];
        if (!item) continue;
        const currentGrams = rawGramsByIndex[idx] ?? item.totalGrams;
        rawGramsByIndex[idx] = currentGrams * appliedRatio;
        activeScaledIndices.add(idx);
      }
    }
  }

  // Round each scaled weighable item to nearest 5 g (or 10 g when >= 100 g).
  const roundedGramsByIndex = meal.items.map((item, idx) => {
    if (!activeScaledIndices.has(idx)) return item.totalGrams;
    const raw = rawGramsByIndex[idx] ?? item.totalGrams;
    const step = gramRoundingStep(raw);
    const minGrams = item.totalGrams >= 5 ? 5 : item.totalGrams;
    return Math.max(minGrams, Math.round(raw / step) * step);
  });

  const materialize = (): WeekPlanMealItemSnapshot[] =>
    meal.items.map((item, idx) => {
      if (!activeScaledIndices.has(idx)) return cloneItem(item);
      return scaleItemToGrams(item, roundedGramsByIndex[idx] ?? item.totalGrams);
    });

  let scaledItems = materialize();
  let fittedKcal = sumMacros(scaledItems).kcal;

  // Helper to nudge a single scaled item by +/- 1 rounding step.
  const nudgeItem = (direction: -1 | 1): boolean => {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (const idx of activeScaledIndices) {
      const item = meal.items[idx];
      if (!item) continue;
      const current = roundedGramsByIndex[idx] ?? item.totalGrams;
      const raw = rawGramsByIndex[idx] ?? item.totalGrams;
      const step = gramRoundingStep(direction < 0 ? Math.max(0, current - 1) : current);
      const minGrams = item.totalGrams >= 5 ? 5 : item.totalGrams;
      const candidate = current + direction * step;
      if (candidate < minGrams) continue;

      // Prefer nudging carb/fat items over protein items, and items furthest from raw in the opposite direction.
      const carbFatBonus = isCarbFatDominant(item) ? 1000 : 0;
      const overshoot = direction < 0 ? current - raw : raw - current;
      const score = carbFatBonus + overshoot;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }

    if (bestIdx < 0) return false;
    const current = roundedGramsByIndex[bestIdx] ?? 0;
    const step = gramRoundingStep(direction < 0 ? Math.max(0, current - 1) : current);
    roundedGramsByIndex[bestIdx] = Math.max(5, current + direction * step);
    scaledItems = materialize();
    fittedKcal = sumMacros(scaledItems).kcal;
    return true;
  };

  // Ceiling bias & max-cap guard: step down if we overshot clampedTargetKcal or maxMealKcal.
  const ceiling = Math.min(clampedTargetKcal, maxMealKcal);
  let guard = 0;
  while (fittedKcal > ceiling && guard < 12) {
    guard += 1;
    const prevGrams = [...roundedGramsByIndex];
    const prevKcal = fittedKcal;
    if (!nudgeItem(-1)) break;
    // Don't drop below minMealKcal unless we were above maxMealKcal.
    if (fittedKcal < minMealKcal && prevKcal <= maxMealKcal) {
      for (let i = 0; i < prevGrams.length; i += 1) {
        roundedGramsByIndex[i] = prevGrams[i] ?? 0;
      }
      scaledItems = materialize();
      fittedKcal = prevKcal;
      break;
    }
  }

  // Min-cap guard: ensure rounding didn't drop below FIT_TO_GOAL_MIN_SCALE.
  guard = 0;
  while (fittedKcal < minMealKcal && guard < 12) {
    guard += 1;
    const prevGrams = [...roundedGramsByIndex];
    const prevKcal = fittedKcal;
    if (!nudgeItem(1)) break;
    if (fittedKcal > maxMealKcal) {
      for (let i = 0; i < prevGrams.length; i += 1) {
        roundedGramsByIndex[i] = prevGrams[i] ?? 0;
      }
      scaledItems = materialize();
      fittedKcal = prevKcal;
      break;
    }
  }

  const changed = scaledItems.some((item, idx) => {
    const base = meal.items[idx];
    return base !== undefined && Math.abs(item.totalGrams - base.totalGrams) >= 0.05;
  });

  if (!changed) {
    return {
      scaledItems: meal.items.map(cloneItem),
      fittedKcal: baseKcal,
      scaleFactor: 1,
      changed: false,
    };
  }

  const effectiveScale = clamp(roundScaleFactor(fittedKcal / baseKcal), FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE);
  return {
    scaledItems,
    fittedKcal,
    scaleFactor: effectiveScale,
    changed: true,
  };
}

function scaleMeal(meal: WeekPlanMealSnapshot, baseKcal: number, targetMealKcal: number): ScaledMealOutcome {
  if (meal.sourceKind === "recipe") {
    return scaleRecipeMeal(meal, baseKcal, targetMealKcal);
  }
  return scaleMultiItemMeal(meal, baseKcal, targetMealKcal);
}

// ---------------------------------------------------------------------------
// Day Context Extraction & Default Lock Helpers
// ---------------------------------------------------------------------------

/**
 * Returns the default set of locked slot IDs for `plan` over `dateKeys`:
 * includes slots with `lockedByDefault === true` and any slot that has a
 * `handEdited: true` or `locked: true` override on those dates.
 */
export function getDefaultLockedSlotIds(plan: WeekPlan, dateKeys: readonly DateKey[]): Set<string> {
  const locked = new Set<string>();
  for (const slot of plan.slots) {
    if (slot.lockedByDefault === true) {
      locked.add(slot.id);
      continue;
    }
    for (const dateKey of dateKeys) {
      const override = slot.overrides[dateKey];
      if (!override || override.kind === "skip") continue;
      if (override.kind === "scale" && override.sourceMealId !== undefined) {
        const weekday = weekdayIndexFromDateKey(dateKey);
        const matchedRule = slot.rules.find((rule) => rule.days.includes(weekday));
        if (!matchedRule || matchedRule.meal.id !== override.sourceMealId) continue;
      }
      if (override.locked === true || override.handEdited === true) {
        locked.add(slot.id);
        break;
      }
    }
  }
  return locked;
}

/**
 * Returns the default locked slot IDs per dateKey:
 * locks a slot on `dateKey` ONLY if `slot.lockedByDefault === true` OR
 * `slot.overrides[dateKey]` has `handEdited: true` or `locked: true` on that specific date.
 */
export function getDefaultLockedSlotsByDate(
  plan: WeekPlan,
  dateKeys: readonly DateKey[],
): Record<DateKey, Set<string>> {
  const byDate: Record<DateKey, Set<string>> = {};
  for (const dateKey of dateKeys) {
    const locked = new Set<string>();
    const weekday = weekdayIndexFromDateKey(dateKey);
    for (const slot of plan.slots) {
      if (slot.lockedByDefault === true) {
        locked.add(slot.id);
        continue;
      }
      const override = slot.overrides[dateKey];
      if (!override || override.kind === "skip") continue;
      if (override.kind === "scale" && override.sourceMealId !== undefined) {
        const matchedRule = slot.rules.find((rule) => rule.days.includes(weekday));
        if (!matchedRule || matchedRule.meal.id !== override.sourceMealId) continue;
      }
      if (override.locked === true || override.handEdited === true) {
        locked.add(slot.id);
      }
    }
    byDate[dateKey] = locked;
  }
  return byDate;
}

type PlannedSlotContext = {
  slot: WeekPlanSlot;
  dateKey: DateKey;
  meal: WeekPlanMealSnapshot;
  baseKcal: number;
  currentKcal: number;
  currentScaleFactor: number;
  remainingPlannedKcal: number;
  locked: boolean;
  fulfilled: boolean;
  isRecipe: boolean;
  isLunch: boolean;
  fromReplaceOverride: boolean;
  existingOverride?: WeekPlanDayOverride;
};

type DayContext = {
  dateKey: DateKey;
  targetKcal: number;
  eatenKcal: number;
  manualPlannedKcal: number;
  incomplete: boolean;
  meals: PlannedSlotContext[];
};

function isSlotLockedOnDay(
  slot: WeekPlanSlot,
  dateKey: DateKey,
  override: WeekPlanDayOverride | undefined,
  lockedSlotsByDate?: Readonly<Record<DateKey, ReadonlySet<string>>>,
  lockedSlotIds?: ReadonlySet<string>,
): boolean {
  // When explicitly provided for this date, `lockedSlotsByDate[dateKey]` is authoritative.
  const lockedForDate = lockedSlotsByDate?.[dateKey];
  if (lockedForDate !== undefined) {
    return lockedForDate.has(slot.id);
  }

  // Otherwise, when explicitly provided, `lockedSlotIds` is authoritative so callers can unlock
  // `handEdited` or `locked` slots.
  if (lockedSlotIds !== undefined) {
    return lockedSlotIds.has(slot.id);
  }

  if (override && override.kind !== "skip" && override.locked !== undefined) {
    return override.locked;
  }

  const overrideHandEdited = override && override.kind !== "skip" ? Boolean(override.handEdited) : false;
  return Boolean(slot.lockedByDefault) || overrideHandEdited;
}

function getRemainingPlannedKcalForFulfilledSlot(
  plan: WeekPlan,
  slotId: string,
  dateKey: DateKey,
  input: FitToGoalInput,
): number {
  if (!input.existingEntries) return 0;
  const kcal = input.existingEntries
    .filter(
      (entry) =>
        entry.date === dateKey && entry.status === "planned" && isEntryOwnedByPlanSlot(entry, plan.weekKey, slotId),
    )
    .reduce((sum, entry) => sum + entry.kcal, 0);
  return Math.max(0, roundKcal(kcal));
}

function isSlotFulfilledOnDate(plan: WeekPlan, slotId: string, dateKey: DateKey, input: FitToGoalInput): boolean {
  if (input.fulfilledSlotIdsByDate?.[dateKey]?.has(slotId)) {
    return true;
  }
  if (input.existingEntries) {
    return isSlotFulfilledByEatenEntry(input.existingEntries, plan.weekKey, slotId, dateKey);
  }
  return false;
}

function buildDayContext(plan: WeekPlan, dateKey: DateKey, input: FitToGoalInput): DayContext {
  const weekday = weekdayIndexFromDateKey(dateKey);
  const targetKcal = Math.max(0, roundKcal(input.getTargetForDate(dateKey).kcal));
  const computedEatenKcal =
    input.eatenKcalByDate !== undefined
      ? (input.eatenKcalByDate[dateKey] ?? 0)
      : input.existingEntries !== undefined
        ? input.existingEntries
            .filter((entry) => entry.date === dateKey && entry.status !== "planned")
            .reduce((sum, entry) => sum + entry.kcal, 0)
        : 0;
  const eatenKcal = Math.max(0, roundKcal(computedEatenKcal));
  const manualPlannedKcal = Math.max(0, roundKcal(input.manualPlannedKcalByDate?.[dateKey] ?? 0));

  let incomplete = false;
  const meals: PlannedSlotContext[] = [];

  for (const slot of plan.slots) {
    const matchedRule = slot.rules.find((rule) => rule.days.includes(weekday));
    const override = slot.overrides[dateKey];
    const fulfilled = isSlotFulfilledOnDate(plan, slot.id, dateKey, input);

    if (override?.kind === "skip") {
      continue;
    }

    if (override?.kind === "replace") {
      const baseKcal = sumMacros(override.meal.items).kcal;
      const existingScale = override.scaleFactor ?? 1;
      const currentItems =
        override.scaledItems !== undefined
          ? override.scaledItems
          : existingScale === 1
            ? override.meal.items
            : override.meal.items.map((item) => scaleItemUniformly(item, existingScale));
      const currentKcal = sumMacros(currentItems).kcal;
      const locked =
        fulfilled || isSlotLockedOnDay(slot, dateKey, override, input.lockedSlotsByDate, input.lockedSlotIds);
      const remainingPlannedKcal = fulfilled
        ? getRemainingPlannedKcalForFulfilledSlot(plan, slot.id, dateKey, input)
        : 0;

      meals.push({
        slot,
        dateKey,
        meal: override.meal,
        baseKcal,
        currentKcal,
        currentScaleFactor: existingScale,
        remainingPlannedKcal,
        locked,
        fulfilled,
        isRecipe: override.meal.sourceKind === "recipe",
        isLunch: isLunchSlot(slot),
        fromReplaceOverride: true,
        existingOverride: override,
      });
      continue;
    }

    if (!matchedRule) {
      if (!fulfilled && slot.optionalDays !== true) {
        incomplete = true;
      }
      continue;
    }

    const effectiveOverride =
      override?.kind === "scale" && override.sourceMealId !== undefined && override.sourceMealId !== matchedRule.meal.id
        ? undefined
        : override;

    const baseKcal = sumMacros(matchedRule.meal.items).kcal;
    const locked =
      fulfilled || isSlotLockedOnDay(slot, dateKey, effectiveOverride, input.lockedSlotsByDate, input.lockedSlotIds);
    const currentKcal = effectiveOverride?.kind === "scale" ? sumMacros(effectiveOverride.scaledItems).kcal : baseKcal;
    const currentScaleFactor = effectiveOverride?.kind === "scale" ? effectiveOverride.scaleFactor : 1;
    const remainingPlannedKcal = fulfilled ? getRemainingPlannedKcalForFulfilledSlot(plan, slot.id, dateKey, input) : 0;

    meals.push({
      slot,
      dateKey,
      meal: matchedRule.meal,
      baseKcal,
      currentKcal,
      currentScaleFactor,
      remainingPlannedKcal,
      locked,
      fulfilled,
      isRecipe: matchedRule.meal.sourceKind === "recipe",
      isLunch: isLunchSlot(slot),
      fromReplaceOverride: false,
      existingOverride: effectiveOverride,
    });
  }

  return {
    dateKey,
    targetKcal,
    eatenKcal,
    manualPlannedKcal,
    incomplete,
    meals,
  };
}

// ---------------------------------------------------------------------------
// Main Solver
// ---------------------------------------------------------------------------

/**
 * Computes an explicit, ceiling-biased `Fit to goal` scaling plan for a single day
 * or the remaining days of a week.
 *
 * - Always scales from base portions (never compounds prior scale factors).
 * - Leaves incomplete days (any empty non-skipped slot) untouched with `status: "incomplete"`.
 * - Solves repeated unlocked Lunch once across its repeated days in `remaining-week` mode
 *   for meal-prep consistency, letting Dinner/other unlocked slots absorb daily deltas.
 * - Writes `fromFitToGoal: true` overrides so Fit-to-Goal scaling never triggers exception badges.
 */
export function computeFitToGoalPlan(input: FitToGoalInput): FitToGoalResult {
  const updatedPlan = clonePlan(input.plan);
  const slotById = new Map<string, WeekPlanSlot>(updatedPlan.slots.map((slot) => [slot.id, slot]));

  let scopeDateKeys: DateKey[];
  if (input.scope.kind === "day") {
    scopeDateKeys = [input.scope.dateKey];
  } else {
    const { fromDateKey } = input.scope;
    scopeDateKeys = getWeekDateKeys(input.plan.weekKey).filter((dateKey) => dateKey >= fromDateKey);
  }

  const dayContexts = scopeDateKeys.map((dateKey) => buildDayContext(input.plan, dateKey, input));

  // Step 1: For `remaining-week`, find repeated unlocked Lunch groups (>= 2 complete days)
  // and solve one shared scale outcome per group.
  const sharedLunchOutcomes = new Map<string, ScaledMealOutcome>();

  if (input.scope.kind === "remaining-week") {
    type LunchGroupEntry = {
      day: DayContext;
      mealCtx: PlannedSlotContext;
    };
    const lunchGroups = new Map<string, LunchGroupEntry[]>();

    for (const day of dayContexts) {
      if (day.incomplete) continue;
      for (const mealCtx of day.meals) {
        if (!mealCtx.isLunch || mealCtx.locked || mealCtx.baseKcal <= 0) continue;
        const groupKey = `${mealCtx.slot.id}::${mealCtx.meal.id}`;
        const existing = lunchGroups.get(groupKey);
        if (existing) {
          existing.push({ day, mealCtx });
        } else {
          lunchGroups.set(groupKey, [{ day, mealCtx }]);
        }
      }
    }

    for (const [groupKey, group] of lunchGroups.entries()) {
      if (group.length < 2) continue;

      const dayRatios: number[] = [];
      for (const { day } of group) {
        const fixedKcal =
          day.eatenKcal +
          day.manualPlannedKcal +
          day.meals.reduce((sum, m) => sum + (m.fulfilled ? m.remainingPlannedKcal : m.locked ? m.currentKcal : 0), 0);
        const flexBaseKcal = day.meals.filter((m) => !m.locked).reduce((sum, m) => sum + m.baseKcal, 0);
        if (flexBaseKcal <= 0) continue;
        const rawRatio = (day.targetKcal - fixedKcal) / flexBaseKcal;
        dayRatios.push(clamp(rawRatio, FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE));
      }

      if (dayRatios.length === 0) continue;
      const representative = group[0];
      if (!representative) continue;

      const targetRatio = clamp(median(dayRatios), FIT_TO_GOAL_MIN_SCALE, FIT_TO_GOAL_MAX_SCALE);
      const targetLunchKcal = representative.mealCtx.baseKcal * targetRatio;

      const outcome = scaleMeal(representative.mealCtx.meal, representative.mealCtx.baseKcal, targetLunchKcal);
      sharedLunchOutcomes.set(groupKey, outcome);
    }
  }

  // Step 2: Solve each day in scope and apply `fromFitToGoal: true` overrides onto `updatedPlan`.
  const dayPreviews: FitToGoalDayPreview[] = [];

  for (const day of dayContexts) {
    const baseKcal =
      day.eatenKcal +
      day.manualPlannedKcal +
      day.meals.reduce(
        (sum, m) => sum + (m.fulfilled ? m.remainingPlannedKcal : m.locked ? m.currentKcal : m.baseKcal),
        0,
      );

    // Rule 1: Incomplete days are never scaled.
    if (day.incomplete) {
      dayPreviews.push({
        dateKey: day.dateKey,
        targetKcal: day.targetKcal,
        baseKcal,
        fittedKcal: baseKcal,
        status: "incomplete",
        gapKcal: Math.round(day.targetKcal - baseKcal),
        meals: day.meals.map((m) => ({
          slotId: m.slot.id,
          title: m.meal.title,
          baseKcal: m.baseKcal,
          fittedKcal: m.locked ? m.currentKcal : m.baseKcal,
          scaleFactor: m.locked ? m.currentScaleFactor : 1,
          locked: m.locked,
          ...(m.fulfilled ? { fulfilled: true } : {}),
          isRecipe: m.isRecipe,
          sharedAcrossDays: false,
          itemDeltas: [],
        })),
      });
      continue;
    }

    const toleranceKcal = day.targetKcal * FIT_TO_GOAL_TOLERANCE_PCT;
    const hasSharedLunch = day.meals.some(
      (m) => m.isLunch && !m.locked && sharedLunchOutcomes.has(`${m.slot.id}::${m.meal.id}`),
    );

    // Short-circuit if the day is already at or just below target within tolerance and has no shared lunch changes.
    const alreadyOnTargetAtBase =
      !hasSharedLunch && baseKcal <= day.targetKcal && day.targetKcal - baseKcal <= toleranceKcal;

    const outcomesBySlotId = new Map<string, { outcome: ScaledMealOutcome; sharedAcrossDays: boolean }>();

    if (!alreadyOnTargetAtBase) {
      // First apply any pre-solved shared Lunch outcomes for this day.
      let committedKcal =
        day.eatenKcal +
        day.manualPlannedKcal +
        day.meals.reduce((sum, m) => sum + (m.fulfilled ? m.remainingPlannedKcal : m.locked ? m.currentKcal : 0), 0);

      const remainingFlexMeals: PlannedSlotContext[] = [];

      for (const m of day.meals) {
        if (m.locked) continue;
        const groupKey = `${m.slot.id}::${m.meal.id}`;
        const sharedOutcome = m.isLunch ? sharedLunchOutcomes.get(groupKey) : undefined;
        if (sharedOutcome) {
          outcomesBySlotId.set(m.slot.id, { outcome: sharedOutcome, sharedAcrossDays: true });
          committedKcal += sharedOutcome.fittedKcal;
        } else {
          remainingFlexMeals.push(m);
        }
      }

      // Solve remaining unlocked flex meals sequentially so the final flex meal (e.g. Dinner)
      // absorbs rounding residuals cleanly without pushing over the daily ceiling.
      let remainingBaseKcal = remainingFlexMeals.reduce((sum, m) => sum + m.baseKcal, 0);
      for (const m of remainingFlexMeals) {
        if (m.baseKcal <= 0 || remainingBaseKcal <= 0) {
          outcomesBySlotId.set(m.slot.id, {
            outcome: {
              scaledItems: m.meal.items.map(cloneItem),
              fittedKcal: m.baseKcal,
              scaleFactor: 1,
              changed: false,
            },
            sharedAcrossDays: false,
          });
          continue;
        }

        const remainingBudget = day.targetKcal - committedKcal;
        const share = m.baseKcal / remainingBaseKcal;
        const targetMealKcal = remainingBudget * share;

        const outcome = scaleMeal(m.meal, m.baseKcal, targetMealKcal);
        outcomesBySlotId.set(m.slot.id, { outcome, sharedAcrossDays: false });
        committedKcal += outcome.fittedKcal;
        remainingBaseKcal -= m.baseKcal;
      }
    }

    // Assemble meal previews and write overrides onto `updatedPlan`.
    let fittedKcal = day.eatenKcal + day.manualPlannedKcal;
    let anyMealChanged = false;
    const mealPreviews: FitToGoalMealPreview[] = [];

    for (const m of day.meals) {
      const targetSlot = slotById.get(m.slot.id);

      if (m.locked) {
        fittedKcal += m.fulfilled ? m.remainingPlannedKcal : m.currentKcal;
        mealPreviews.push({
          slotId: m.slot.id,
          title: m.meal.title,
          baseKcal: m.baseKcal,
          fittedKcal: m.currentKcal,
          scaleFactor: m.currentScaleFactor,
          locked: true,
          ...(m.fulfilled ? { fulfilled: true } : {}),
          isRecipe: m.isRecipe,
          sharedAcrossDays: false,
          ...(m.meal.recipePlannedServings !== undefined
            ? { fittedRecipeServings: roundScaleFactor(m.meal.recipePlannedServings * m.currentScaleFactor) }
            : {}),
          itemDeltas: [],
        });
        continue;
      }

      const solved = outcomesBySlotId.get(m.slot.id);
      if (!solved || !solved.outcome.changed) {
        fittedKcal += m.baseKcal;
        // Clear any stale `fromFitToGoal` scale override if we returned to base 1.0x.
        if (targetSlot) {
          const existing = targetSlot.overrides[day.dateKey];
          if (existing?.kind === "scale" && existing.fromFitToGoal === true) {
            delete targetSlot.overrides[day.dateKey];
          } else if (existing?.kind === "replace" && existing.fromFitToGoal === true) {
            const { scaleFactor: _removedFactor, scaledItems: _removedItems, ...rest } = existing;
            targetSlot.overrides[day.dateKey] = rest;
          }
        }
        mealPreviews.push({
          slotId: m.slot.id,
          title: m.meal.title,
          baseKcal: m.baseKcal,
          fittedKcal: m.baseKcal,
          scaleFactor: 1,
          locked: false,
          isRecipe: m.isRecipe,
          sharedAcrossDays: solved?.sharedAcrossDays ?? false,
          ...(m.meal.recipePlannedServings !== undefined ? { fittedRecipeServings: m.meal.recipePlannedServings } : {}),
          itemDeltas: [],
        });
        continue;
      }

      anyMealChanged = true;
      fittedKcal += solved.outcome.fittedKcal;

      if (targetSlot) {
        if (m.fromReplaceOverride && m.existingOverride?.kind === "replace") {
          const { locked: _existingLock, ...restReplace } = m.existingOverride;
          targetSlot.overrides[day.dateKey] = {
            ...restReplace,
            scaleFactor: solved.outcome.scaleFactor,
            scaledItems: solved.outcome.scaledItems.map(cloneItem),
            fromFitToGoal: true,
          };
        } else {
          targetSlot.overrides[day.dateKey] = {
            kind: "scale",
            sourceMealId: m.meal.id,
            scaleFactor: solved.outcome.scaleFactor,
            scaledItems: solved.outcome.scaledItems.map(cloneItem),
            fromFitToGoal: true,
          };
        }
      }

      mealPreviews.push({
        slotId: m.slot.id,
        title: m.meal.title,
        baseKcal: m.baseKcal,
        fittedKcal: solved.outcome.fittedKcal,
        scaleFactor: solved.outcome.scaleFactor,
        locked: false,
        isRecipe: m.isRecipe,
        sharedAcrossDays: solved.sharedAcrossDays,
        ...(solved.outcome.fittedRecipeServings !== undefined
          ? { fittedRecipeServings: solved.outcome.fittedRecipeServings }
          : {}),
        itemDeltas: buildItemDeltas(m.meal.items, solved.outcome.scaledItems),
      });
    }

    const gapKcal = Math.round(day.targetKcal - fittedKcal);
    const outsideTolerance = Math.abs(gapKcal) > toleranceKcal;

    let status: FitToGoalDayStatus;
    let gapAction: FitToGoalGapAction | undefined;

    if (outsideTolerance) {
      status = "capped";
      gapAction = gapKcal > 0 ? "add-snack" : "swap-dinner";
    } else if (anyMealChanged) {
      status = "fitted";
    } else {
      status = "already-on-target";
    }

    dayPreviews.push({
      dateKey: day.dateKey,
      targetKcal: day.targetKcal,
      baseKcal,
      fittedKcal,
      status,
      gapKcal,
      ...(gapAction !== undefined ? { gapAction } : {}),
      meals: mealPreviews,
    });
  }

  const evaluatedDays = dayPreviews.filter((d) => d.status !== "incomplete");
  if (evaluatedDays.length > 0) {
    const fullWeekDateKeys = getWeekDateKeys(input.plan.weekKey);
    const fullWeekTargetSum = fullWeekDateKeys.reduce(
      (sum, dateKey) => sum + Math.max(0, roundKcal(input.getTargetForDate(dateKey).kcal)),
      0,
    );
    updatedPlan.fittedTargetKcal = Math.round(fullWeekTargetSum / fullWeekDateKeys.length);
  }

  return {
    updatedPlan,
    days: dayPreviews,
  };
}
