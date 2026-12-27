import {
  ceilMacro,
  computeEntryNutrition,
  computeTotalGrams,
  getTargetsForDate,
  POLISH_FOOD_STAPLES,
  resolveFiberTarget,
  resolveServing,
  roundKcal,
  type DateKey,
  type FoodItem,
  type Macros,
  type ServingOption,
} from "@diana/contracts";
import {
  dayMacros,
  dayPlannedMacros,
  extractFrequentMeals,
  type FoodLogState,
  type FrequentMealBundle,
} from "./foodLogEngine";

export type MacroGapFilter = "all" | "high-protein" | "fiber" | "meals" | "foods";

export type MacroGapRemaining = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
};

export type MacroGapSuggestion =
  | {
      id: string;
      kind: "meal";
      title: string;
      subtitle: string;
      sourceLabel: "Saved Meal" | "Frequent Meal";
      bundle: FrequentMealBundle;
      macros: Macros;
      score: number;
      reason: string;
      proteinGapPct: number;
    }
  | {
      id: string;
      kind: "food";
      title: string;
      subtitle: string;
      sourceLabel: "Recent" | "Custom" | "PL Staple";
      food: FoodItem;
      serving: ServingOption;
      amount: number;
      totalGrams: number;
      macros: Macros;
      score: number;
      reason: string;
      proteinGapPct: number;
    };

export type MacroGapResult = {
  date: DateKey;
  remaining: MacroGapRemaining;
  overKcal: boolean;
  suggestions: MacroGapSuggestion[];
};

const GRAM_SERVING_ID = "g";
const OVER_KCAL_THRESHOLD = 30;

function roundStep(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function chooseFoodPortion(
  food: FoodItem,
  preferredServingId: string,
  preferredAmount: number,
  remaining: MacroGapRemaining,
  fiberMode = false,
): { serving: ServingOption; amount: number; totalGrams: number; macros: Macros } | null {
  if (food.per100g.kcal <= 0) return null;

  const preferredServing = resolveServing(food, preferredServingId);
  const baseGrams = computeTotalGrams(preferredServing.grams, Math.max(0.5, preferredAmount));
  const overKcal = remaining.kcal <= OVER_KCAL_THRESHOLD;
  const maxKcalBudget = overKcal ? 220 : remaining.kcal * 1.05;

  // Target grams to fit within remaining kcal, aiming to close the fiber or protein gap when needed.
  const kcalLimitGrams = (maxKcalBudget / food.per100g.kcal) * 100;
  let desiredGrams = baseGrams;
  const fiberPer100g = food.per100g.fiber ?? 0;

  if (fiberMode && remaining.fiber >= 4 && fiberPer100g >= 3) {
    const fiberTargetGrams = (remaining.fiber / fiberPer100g) * 100;
    desiredGrams = Math.min(fiberTargetGrams, Math.max(baseGrams * 2, 200), 300);
  } else if (remaining.protein >= 12 && food.per100g.protein >= 8) {
    const proteinTargetGrams = (remaining.protein / food.per100g.protein) * 100;
    // Cap at 2x the user's usual portion (minimum 250g) and at 350g so portions stay realistic.
    desiredGrams = Math.min(proteinTargetGrams, Math.max(baseGrams * 2, 250), 350);
  } else if (baseGrams > kcalLimitGrams) {
    desiredGrams = kcalLimitGrams;
  }

  desiredGrams = Math.min(desiredGrams, kcalLimitGrams, 400);
  if (desiredGrams < 20) return null;

  // Use the preferred serving if it scales cleanly in 0.5 steps; otherwise fall back to grams.
  const isGramServing = preferredServing.grams <= 1.01;
  let serving: ServingOption;
  let amount: number;
  let totalGrams: number;

  if (isGramServing) {
    serving = preferredServing;
    totalGrams = Math.max(20, Math.min(Math.floor(kcalLimitGrams / 10) * 10 || 20, roundStep(desiredGrams, 10)));
    amount = totalGrams;
  } else {
    const rawServings = desiredGrams / preferredServing.grams;
    const snappedServings = Math.max(0.5, roundStep(rawServings, 0.5));
    const snappedGrams = computeTotalGrams(preferredServing.grams, snappedServings);
    const snappedKcal = computeEntryNutrition(food.per100g, snappedGrams).kcal;
    if (snappedKcal <= maxKcalBudget && snappedServings <= 4) {
      serving = preferredServing;
      amount = snappedServings;
      totalGrams = snappedGrams;
    } else {
      const gramServing = food.servings.find((s) => s.id === GRAM_SERVING_ID || s.grams === 1) ?? {
        id: GRAM_SERVING_ID,
        label: "g",
        grams: 1,
      };
      serving = gramServing;
      totalGrams = Math.max(20, Math.min(Math.floor(kcalLimitGrams / 10) * 10 || 20, roundStep(desiredGrams, 10)));
      amount = totalGrams;
    }
  }

  const macros = computeEntryNutrition(food.per100g, totalGrams);
  if (macros.kcal <= 0) return null;
  return { serving, amount, totalGrams, macros };
}

function scoreCandidate(
  macros: Macros,
  remaining: MacroGapRemaining,
  familiarityBonus: number,
  highProteinMode: boolean,
  fiberMode: boolean,
): { score: number; reason: string; proteinGapPct: number } {
  const safeKcalRem = Math.max(1, remaining.kcal);
  const proteinGapPct =
    remaining.protein > 0 ? Math.min(100, Math.round((macros.protein / remaining.protein) * 100)) : 0;
  const fiberGrams = macros.fiber ?? 0;

  const pClose = remaining.protein > 0 ? clamp(macros.protein / remaining.protein, 0, 1) : 0;
  const cClose = remaining.carbs > 0 ? clamp(macros.carbs / remaining.carbs, 0, 1) : 0;
  const fClose = remaining.fat > 0 ? clamp(macros.fat / remaining.fat, 0, 1) : 0;
  const fiClose = remaining.fiber > 0 ? clamp(fiberGrams / remaining.fiber, 0, 1) : 0;

  // Penalize overflowing fat, carbs, or kcal beyond remaining budget.
  const kcalOver = remaining.kcal > 0 ? Math.max(0, (macros.kcal - remaining.kcal) / safeKcalRem) : 0.4;
  const fatOver = remaining.fat > 0 ? Math.max(0, (macros.fat - remaining.fat * 1.1) / Math.max(10, remaining.fat)) : 0;
  const carbOver =
    remaining.carbs > 0 ? Math.max(0, (macros.carbs - remaining.carbs * 1.15) / Math.max(20, remaining.carbs)) : 0;

  // Protein density (grams per 100 kcal) rewards lean options when protein gap is tight.
  const proteinDensity = macros.kcal > 0 ? (macros.protein * 100) / macros.kcal : 0;
  const fiberDensity = macros.kcal > 0 ? (fiberGrams * 100) / macros.kcal : 0;
  const densityBonus = fiberMode
    ? Math.min(0.8, fiberDensity / 8) + Math.min(0.6, fiberGrams / 15)
    : highProteinMode ||
        (remaining.protein >= 15 && remaining.kcal > 0 && remaining.protein * 4 >= remaining.kcal * 0.28)
      ? Math.min(0.45, proteinDensity / 35)
      : Math.min(0.15, proteinDensity / 60);

  const fiberBoost = fiberMode ? fiClose * 2.5 : 0;

  const pWeight = fiberMode ? 0.6 : highProteinMode ? 2.4 : 1.7;
  const cWeight = fiberMode ? 0.4 : highProteinMode ? 0.5 : 0.9;
  const fWeight = fiberMode ? 0.3 : highProteinMode ? 0.4 : 0.8;

  const score =
    pClose * pWeight +
    cClose * cWeight +
    fClose * fWeight +
    fiberBoost +
    densityBonus +
    familiarityBonus -
    kcalOver * 2.2 -
    fatOver * 1.1 -
    carbOver * 0.7;

  let reason: string;
  if (fiberMode) {
    const roundedFiber = Math.round(fiberGrams);
    if (remaining.kcal <= OVER_KCAL_THRESHOLD) {
      reason = `+${roundedFiber}g fiber · over daily kcal`;
    } else if (remaining.kcal > 0 && macros.kcal <= remaining.kcal) {
      reason = `+${roundedFiber}g fiber · fits remaining kcal`;
    } else {
      reason = `+${roundedFiber}g fiber · high fiber`;
    }
  } else if (remaining.kcal <= OVER_KCAL_THRESHOLD) {
    reason =
      proteinDensity >= 10
        ? `Over daily kcal · lean protein (${Math.round(proteinDensity)}g/100 kcal)`
        : "Over daily kcal · light top-up";
  } else if (remaining.protein >= 10 && proteinGapPct >= 50) {
    reason = `Closes ${proteinGapPct}% of protein gap`;
  } else if (remaining.kcal > 0 && macros.kcal <= remaining.kcal) {
    const leftAfter = Math.max(0, roundKcal(remaining.kcal - macros.kcal));
    reason = leftAfter <= 60 ? "Exact calorie fit" : `Fits budget · ${leftAfter} kcal left`;
  } else if (proteinDensity >= 10) {
    reason = `Lean protein · ${Math.round(proteinDensity)}g / 100 kcal`;
  } else {
    reason = "Balanced macro fit";
  }

  return { score, reason, proteinGapPct };
}

/**
 * Recommends saved/frequent meals, recent/custom foods, and fallback Polish staples
 * that best close the user's remaining calorie & macro gaps for `date`.
 */
export function findMacroGapSuggestions(input: {
  state: FoodLogState;
  date: DateKey;
  filter?: MacroGapFilter;
  limit?: number;
}): MacroGapResult {
  const { state, date, filter = "all", limit = 10 } = input;
  const eaten = dayMacros(state, date);
  const planned = dayPlannedMacros(state, date);

  const usedKcal = eaten.kcal + planned.kcal;
  const usedProtein = eaten.protein + planned.protein;
  const usedFat = eaten.fat + planned.fat;
  const usedCarbs = eaten.carbs + planned.carbs;
  const usedFiber = (eaten.fiber ?? 0) + (planned.fiber ?? 0);

  const dayTargets = getTargetsForDate(date, state.targets);
  const fiberTarget = resolveFiberTarget(dayTargets);
  const rawRemainingKcal = roundKcal(dayTargets.kcal - usedKcal);
  const remaining: MacroGapRemaining = {
    kcal: Math.max(0, rawRemainingKcal),
    protein: Math.max(0, ceilMacro(dayTargets.protein - usedProtein)),
    fat: Math.max(0, ceilMacro(dayTargets.fat - usedFat)),
    carbs: Math.max(0, ceilMacro(dayTargets.carbs - usedCarbs)),
    fiber: Math.max(0, ceilMacro(fiberTarget - usedFiber)),
  };

  const overKcal = rawRemainingKcal <= OVER_KCAL_THRESHOLD;
  const highProteinMode = filter === "high-protein";
  const fiberMode = filter === "fiber";
  const maxMealKcal = overKcal ? 220 : remaining.kcal * 1.1;

  const suggestions: MacroGapSuggestion[] = [];

  // 1. Saved & frequent meals
  if (filter !== "foods") {
    const bundles = extractFrequentMeals(state, 16);
    for (const bundle of bundles) {
      if (bundle.totals.kcal <= 0 || bundle.totals.kcal > maxMealKcal) continue;
      if (highProteinMode && bundle.totals.protein < 18) continue;
      if (fiberMode && (bundle.totals.fiber ?? 0) < 4) continue;
      const scored = scoreCandidate(bundle.totals, remaining, bundle.saved ? 0.25 : 0.18, highProteinMode, fiberMode);
      const ingredients = bundle.items.map((item) => item.name).join(" · ");
      suggestions.push({
        id: `meal-${bundle.id}`,
        kind: "meal",
        title: bundle.title,
        subtitle: ingredients,
        sourceLabel: bundle.saved ? "Saved Meal" : "Frequent Meal",
        bundle,
        macros: bundle.totals,
        score: scored.score,
        reason: scored.reason,
        proteinGapPct: scored.proteinGapPct,
      });
    }
  }

  // 2. Recent & custom foods (plus curated Polish staples as fallback when history is small)
  if (filter !== "meals") {
    const seenFoodIds = new Set<string>();
    const foodCandidates: {
      food: FoodItem;
      servingId: string;
      amount: number;
      sourceLabel: "Recent" | "Custom" | "PL Staple";
      bonus: number;
    }[] = [];

    for (const recent of state.recents) {
      if (seenFoodIds.has(recent.food.id)) continue;
      seenFoodIds.add(recent.food.id);
      foodCandidates.push({
        food: recent.food,
        servingId: recent.lastServingId,
        amount: recent.lastAmount,
        sourceLabel: "Recent",
        bonus: 0.22 + Math.min(0.08, recent.useCount * 0.01),
      });
    }

    for (const custom of state.customFoods) {
      if (seenFoodIds.has(custom.id)) continue;
      seenFoodIds.add(custom.id);
      foodCandidates.push({
        food: custom,
        servingId: custom.defaultServingId,
        amount: custom.defaultAmount,
        sourceLabel: "Custom",
        bonus: 0.18,
      });
    }

    // Add curated Polish staples so new users or lean-protein gaps always get great ideas.
    for (const staple of POLISH_FOOD_STAPLES) {
      if (seenFoodIds.has(staple.id)) continue;
      seenFoodIds.add(staple.id);
      foodCandidates.push({
        food: staple,
        servingId: staple.defaultServingId,
        amount: staple.defaultAmount,
        sourceLabel: "PL Staple",
        bonus: 0,
      });
    }

    for (const candidate of foodCandidates) {
      const portion = chooseFoodPortion(candidate.food, candidate.servingId, candidate.amount, remaining, fiberMode);
      if (!portion) continue;
      if (highProteinMode && portion.macros.protein < 15) continue;
      if (fiberMode && (portion.macros.fiber ?? 0) < 3) continue;
      const scored = scoreCandidate(portion.macros, remaining, candidate.bonus, highProteinMode, fiberMode);
      const portionText =
        portion.serving.grams <= 1.01
          ? `${Math.round(portion.totalGrams)} g`
          : `${portion.amount} × ${portion.serving.label} (${Math.round(portion.totalGrams)} g)`;
      suggestions.push({
        id: `food-${candidate.food.id}`,
        kind: "food",
        title: candidate.food.name,
        subtitle: candidate.food.brand ? `${candidate.food.brand} · ${portionText}` : portionText,
        sourceLabel: candidate.sourceLabel,
        food: candidate.food,
        serving: portion.serving,
        amount: portion.amount,
        totalGrams: portion.totalGrams,
        macros: portion.macros,
        score: scored.score,
        reason: scored.reason,
        proteinGapPct: scored.proteinGapPct,
      });
    }
  }

  suggestions.sort(
    (a, b) =>
      b.score - a.score ||
      (fiberMode ? (b.macros.fiber ?? 0) - (a.macros.fiber ?? 0) : b.macros.protein - a.macros.protein) ||
      a.title.localeCompare(b.title),
  );

  return {
    date,
    remaining,
    overKcal,
    suggestions: suggestions.slice(0, Math.max(1, limit)),
  };
}
