import {
  aggregateMealNutriScoreInput,
  computeEntryNutrition,
  computeFitToGoalPlan,
  computeMealNutriScore,
  computeRecipeNutrition,
  computeTotalGrams,
  computeWeekPlanAverageKcal,
  FIT_TO_GOAL_TOLERANCE_PCT,
  formatWeekPlanDisplayTitle,
  getDefaultStarterWeekKey,
  getTargetsForDate,
  getWeekDateKeys,
  getWeekStartDateKey,
  isEntryOwnedByPlanSlot,
  isSlotFulfilledByEatenEntry,
  normalizePolish,
  parseDateKey,
  pickExtendedNutrients,
  pickFoodHealthMetadata,
  pruneStaleScaleOverrides,
  resolveServing,
  resolveWeekDayMeals,
  roundKcal,
  roundMacro,
  setSlotMealDays,
  shiftDateKey,
  sumMacros,
  weekdayIndexFromDateKey,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type FoodItem,
  type FrequentMealSeedBundle,
  type GoalPlan,
  type Hour,
  type MealNutriScoreResult,
  type NutriScoreSystem,
  type Recipe,
  type WeekdayIndex,
  type WeekPlan,
  type WeekPlanDayOverride,
  type WeekPlanManualReplacement,
  type WeekPlanMealItemSnapshot,
  type WeekPlanMealSnapshot,
  type WeekPlanSlot,
} from "@diana/contracts";
import type { FrequentMealBundle, FrequentMealItemSnapshot } from "@/store/foodLogEngine";

/** Formats a compact dot-separated preview of a meal's contained ingredients. */
export function formatMealItemsPreview(items: readonly { name: string }[]): string {
  return items
    .map((item) => item.name.trim())
    .filter((name) => name.length > 0)
    .join(" · ");
}

/** Computes the meal Nutri-Score for a list of WeekPlan meal item snapshots. */
export function computeMealSnapshotNutriScore(
  items: readonly WeekPlanMealItemSnapshot[],
  nutriScoreSystem: NutriScoreSystem,
): MealNutriScoreResult | null {
  if (nutriScoreSystem === "off" || items.length === 0) return null;
  return computeMealNutriScore(aggregateMealNutriScoreInput(items), nutriScoreSystem);
}

/**
 * Sorts frequent/saved meal bundles for a slot picker so meals whose typical hour is within ±2h
 * of `targetHour` appear first (most frequently logged first, then closest hour), followed by
 * other meals sorted by closeness to `targetHour` and frequency.
 */
export function sortMealPickerBundlesByHour(
  bundles: readonly FrequentMealBundle[],
  targetHour?: Hour,
): FrequentMealBundle[] {
  if (targetHour === undefined) return [...bundles];
  return [...bundles].sort((a, b) => {
    const distA = Math.abs(a.typicalHour - targetHour);
    const distB = Math.abs(b.typicalHour - targetHour);
    const inWindowA = distA <= 2 ? 0 : 1;
    const inWindowB = distB <= 2 ? 0 : 1;
    if (inWindowA !== inWindowB) return inWindowA - inWindowB;
    if (inWindowA === 0) {
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
      if (distA !== distB) return distA - distB;
    } else {
      if (distA !== distB) return distA - distB;
      if (b.timesLogged !== a.timesLogged) return b.timesLogged - a.timesLogged;
    }
    return a.title.localeCompare(b.title);
  });
}

/** Converts a single FoodItem (e.g. from recents, custom foods, or local catalog) into a 1-item WeekPlanMealSnapshot. */
export function foodItemToWeekPlanMealSnapshot(
  food: FoodItem,
  servingId?: string,
  amount?: number,
): WeekPlanMealSnapshot {
  const serving = resolveServing(food, servingId ?? food.defaultServingId);
  const resolvedAmount = amount && Number.isFinite(amount) && amount > 0 ? amount : food.defaultAmount;
  const totalGrams = computeTotalGrams(serving.grams, resolvedAmount);
  const macros = computeEntryNutrition(food.per100g, totalGrams);
  const item: WeekPlanMealItemSnapshot = {
    foodId: food.id,
    name: food.name,
    ...(food.brand !== undefined ? { brand: food.brand } : {}),
    source: food.source,
    ...(food.aiRecognized ? { aiRecognized: true } : {}),
    servingId: serving.id,
    servingLabel: serving.label,
    servingGrams: serving.grams,
    amount: resolvedAmount,
    totalGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
    ...pickExtendedNutrients(macros),
    ...pickFoodHealthMetadata(food),
  };

  return {
    id: `food:${food.id}`,
    title: food.name,
    sourceKind: "logged-meal",
    sourceId: food.id,
    items: [item],
    baseKcal: macros.kcal,
    baseProtein: macros.protein,
    baseFat: macros.fat,
    baseCarbs: macros.carbs,
  };
}

// ---------------------------------------------------------------------------
// Mapping Helpers (FrequentMealBundle & Recipe -> WeekPlanMealSnapshot)
// ---------------------------------------------------------------------------

function mapFrequentItemToSnapshot(item: FrequentMealItemSnapshot): WeekPlanMealItemSnapshot {
  return {
    foodId: item.foodId,
    name: item.name,
    ...(item.brand !== undefined ? { brand: item.brand } : {}),
    source: item.source,
    servingId: item.servingId,
    servingLabel: item.servingLabel,
    servingGrams: item.servingGrams,
    amount: item.amount,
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
    ...(item.novaGroup !== undefined ? { novaGroup: item.novaGroup } : {}),
    ...(item.allergens !== undefined ? { allergens: [...item.allergens] } : {}),
    ...(item.traces !== undefined ? { traces: [...item.traces] } : {}),
    ...(item.dietaryTags !== undefined ? { dietaryTags: [...item.dietaryTags] } : {}),
    ...(item.ingredientMetadataSource !== undefined ? { ingredientMetadataSource: item.ingredientMetadataSource } : {}),
    ...(item.aiRecognized !== undefined ? { aiRecognized: item.aiRecognized } : {}),
  };
}

export function bundleToWeekPlanMealSnapshot(bundle: FrequentMealBundle): WeekPlanMealSnapshot {
  const items = bundle.items.map(mapFrequentItemToSnapshot);
  const totals = items.length > 0 ? sumMacros(items) : bundle.totals;
  return {
    id: bundle.id,
    title: bundle.title,
    sourceKind: bundle.saved ? "saved-meal" : "frequent-meal",
    sourceId: bundle.savedMealId ?? bundle.id,
    items,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };
}

export function bundleToFrequentMealSeedBundle(bundle: FrequentMealBundle): FrequentMealSeedBundle {
  return {
    id: bundle.id,
    title: bundle.title,
    typicalHour: bundle.typicalHour,
    timesLogged: bundle.timesLogged,
    ...(bundle.savedMealId !== undefined ? { savedMealId: bundle.savedMealId } : {}),
    items: bundle.items.map(mapFrequentItemToSnapshot),
  };
}

export function recipeToWeekPlanMealSnapshot(recipe: Recipe, plannedServings = 1): WeekPlanMealSnapshot {
  const nutrition = computeRecipeNutrition(recipe);
  const safeServings = Number.isFinite(plannedServings) && plannedServings > 0 ? plannedServings : 1;
  const totalServings = nutrition.servingsCount > 0 ? nutrition.servingsCount : 1;

  let items: WeekPlanMealItemSnapshot[];

  if (recipe.kind === "standard") {
    const ratio = safeServings / totalServings;
    items = recipe.ingredients.map((ing): WeekPlanMealItemSnapshot => {
      const totalGrams = Math.max(0.1, roundMacro(ing.grams * ratio));
      const macros = computeEntryNutrition(ing.per100g, totalGrams);
      const hasServing = ing.servingGrams !== undefined && ing.servingGrams > 0 && Boolean(ing.servingLabel);
      const servingGrams = hasServing ? ing.servingGrams! : 1;
      const servingLabel = hasServing ? ing.servingLabel! : "g";
      const servingId = hasServing ? `recipe-ing:${ing.id}` : "g";
      const amount = hasServing ? Math.max(0.01, roundMacro(totalGrams / servingGrams)) : totalGrams;

      return {
        foodId: ing.foodId,
        name: ing.name,
        ...(ing.brand !== undefined ? { brand: ing.brand } : {}),
        source: ing.source,
        servingId,
        servingLabel,
        servingGrams,
        amount,
        totalGrams,
        kcal: macros.kcal,
        protein: macros.protein,
        fat: macros.fat,
        carbs: macros.carbs,
        ...(macros.fiber !== undefined ? { fiber: macros.fiber } : {}),
        ...(macros.sugars !== undefined ? { sugars: macros.sugars } : {}),
        ...(macros.saturatedFat !== undefined ? { saturatedFat: macros.saturatedFat } : {}),
        ...(macros.salt !== undefined ? { salt: macros.salt } : {}),
        ...(macros.alcohol !== undefined ? { alcohol: macros.alcohol } : {}),
        ...(ing.glycemicIndex !== undefined ? { glycemicIndex: ing.glycemicIndex } : {}),
      };
    });
  } else {
    const gramsPerServing = Math.max(1, roundMacro(nutrition.gramsPerServing));
    const totalGrams = Math.max(1, roundMacro(gramsPerServing * safeServings));
    items = [
      {
        foodId: `recipe:${recipe.id}`,
        name: recipe.name,
        source: "custom",
        servingId: `recipe-serving:${recipe.id}`,
        servingLabel: nutrition.servingLabel,
        servingGrams: gramsPerServing,
        amount: roundMacro(safeServings),
        totalGrams,
        kcal: roundKcal(nutrition.perServingMacros.kcal * safeServings),
        protein: roundMacro(nutrition.perServingMacros.protein * safeServings),
        fat: roundMacro(nutrition.perServingMacros.fat * safeServings),
        carbs: roundMacro(nutrition.perServingMacros.carbs * safeServings),
        ...(nutrition.perServingMacros.fiber !== undefined
          ? { fiber: roundMacro(nutrition.perServingMacros.fiber * safeServings) }
          : {}),
        ...(nutrition.perServingMacros.sugars !== undefined
          ? { sugars: roundMacro(nutrition.perServingMacros.sugars * safeServings) }
          : {}),
        ...(nutrition.perServingMacros.saturatedFat !== undefined
          ? { saturatedFat: roundMacro(nutrition.perServingMacros.saturatedFat * safeServings) }
          : {}),
        ...(nutrition.perServingMacros.salt !== undefined
          ? { salt: roundMacro(nutrition.perServingMacros.salt * safeServings) }
          : {}),
      },
    ];
  }

  const totals = sumMacros(items);

  return {
    id: `recipe:${recipe.id}`,
    title: recipe.name,
    sourceKind: "recipe",
    sourceId: recipe.id,
    recipeServingsTotal: totalServings,
    recipePlannedServings: safeServings,
    items,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };
}

// ---------------------------------------------------------------------------
// Starter Breakfast Meals (New users with no history)
// ---------------------------------------------------------------------------

function buildStarterMeal(id: string, title: string, items: readonly WeekPlanMealItemSnapshot[]): WeekPlanMealSnapshot {
  const cloned = items.map((item) => ({ ...item }));
  const totals = sumMacros(cloned);
  return {
    id,
    title,
    sourceKind: "starter",
    sourceId: id,
    items: cloned,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };
}

export const STARTER_BREAKFAST_MEALS: readonly WeekPlanMealSnapshot[] = [
  buildStarterMeal("starter-skyr-oats", "Skyr & Oats with Berries", [
    {
      foodId: "starter-skyr-natural",
      name: "Skyr naturalny",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 200,
      totalGrams: 200,
      kcal: 130,
      protein: 24,
      fat: 0.4,
      carbs: 8,
    },
    {
      foodId: "starter-oats",
      name: "Płatki owsiane",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 60,
      totalGrams: 60,
      kcal: 227,
      protein: 7.8,
      fat: 4.2,
      carbs: 37.2,
      fiber: 6,
    },
    {
      foodId: "starter-blueberries",
      name: "Borówki amerykańskie",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 80,
      totalGrams: 80,
      kcal: 46,
      protein: 0.6,
      fat: 0.3,
      carbs: 11.6,
      fiber: 1.9,
    },
  ]),
  buildStarterMeal("starter-eggs-sourdough", "Eggs & Sourdough Toast", [
    {
      foodId: "starter-eggs",
      name: "Jajko kurze (L)",
      source: "polish-staples",
      servingId: "egg",
      servingLabel: "egg",
      servingGrams: 60,
      amount: 3,
      totalGrams: 180,
      kcal: 257,
      protein: 22.5,
      fat: 17.5,
      carbs: 1.1,
      countable: true,
    },
    {
      foodId: "starter-sourdough",
      name: "Chleb żytni na zakwasie",
      source: "polish-staples",
      servingId: "slice",
      servingLabel: "slice",
      servingGrams: 40,
      amount: 2,
      totalGrams: 80,
      kcal: 184,
      protein: 5.2,
      fat: 1.1,
      carbs: 38.4,
      fiber: 4.8,
      countable: true,
    },
    {
      foodId: "starter-butter",
      name: "Masło ekstra 82%",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 10,
      totalGrams: 10,
      kcal: 74,
      protein: 0.1,
      fat: 8.2,
      carbs: 0.1,
    },
  ]),
  buildStarterMeal("starter-cottage-banana", "Cottage Cheese & Banana Bowl", [
    {
      foodId: "starter-cottage-cheese",
      name: "Serek wiejski",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 200,
      totalGrams: 200,
      kcal: 194,
      protein: 22,
      fat: 10,
      carbs: 4,
    },
    {
      foodId: "starter-banana",
      name: "Banan",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 120,
      totalGrams: 120,
      kcal: 107,
      protein: 1.3,
      fat: 0.4,
      carbs: 27.4,
      fiber: 3.1,
    },
    {
      foodId: "starter-walnuts",
      name: "Orzechy włoskie",
      source: "polish-staples",
      servingId: "g",
      servingLabel: "g",
      servingGrams: 1,
      amount: 20,
      totalGrams: 20,
      kcal: 131,
      protein: 3,
      fat: 13,
      carbs: 2.7,
      fiber: 1.3,
    },
  ]),
];

// ---------------------------------------------------------------------------
// Formatting & UI Helpers
// ---------------------------------------------------------------------------

function isExceptionOverride(override: WeekPlanDayOverride): boolean {
  switch (override.kind) {
    case "skip":
      return true;
    case "replace":
      return override.fromFitToGoal !== true && override.handEdited !== false;
    case "scale":
      return override.fromFitToGoal !== true && override.handEdited === true;
  }
}

/** Pluralizes a meal slot label cleanly (e.g. "Lunch" -> "lunches", "Dinner" -> "dinners"). */
export function pluralizeSlotLabel(label: string): string {
  const normalized = label.trim().toLowerCase();
  if (!normalized) return "";
  if (/(?:ch|sh|x|s|z)$/.test(normalized)) {
    return `${normalized}es`;
  }
  return `${normalized}s`;
}

const PREFERRED_SNACK_HOURS: readonly Hour[] = [16, 10, 15, 11, 20, 17, 14, 9, 19, 21, 12, 7, 22, 6];

export function findNextFreeSnackHour(slots: readonly WeekPlanSlot[]): Hour | null {
  const used = new Set<number>(slots.map((s) => s.hour));
  for (const h of PREFERRED_SNACK_HOURS) {
    if (!used.has(h)) return h;
  }
  for (let h = 0; h <= 23; h += 1) {
    if (!used.has(h)) return h as Hour;
  }
  return null;
}

export function matchesMealPickerQuery(meal: Pick<WeekPlanMealSnapshot, "title" | "items">, query: string): boolean {
  const needle = normalizePolish(query.trim());
  if (!needle) return true;
  if (normalizePolish(meal.title).includes(needle)) return true;
  return meal.items.some((item) => normalizePolish(item.name).includes(needle));
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** Formats a concise week range like `4–10 Jan` or `28 Dec–3 Jan`. */
export function formatConciseWeekRange(weekKey: DateKey): string {
  const days = getWeekDateKeys(weekKey);
  const startDate = parseDateKey(days[0]);
  const endDate = parseDateKey(days[6]);
  const startDay = startDate.getDate();
  const endDay = endDate.getDate();
  const startMonth = SHORT_MONTHS[startDate.getMonth()] ?? "";
  const endMonth = SHORT_MONTHS[endDate.getMonth()] ?? "";
  if (startDate.getMonth() === endDate.getMonth()) {
    return `${startDay}–${endDay} ${endMonth}`;
  }
  return `${startDay} ${startMonth}–${endDay} ${endMonth}`;
}

/** Formats kcal with non-breaking space thousands separators (e.g. `2\u00A0140`). */
export function formatKcalNbsp(kcal: number): string {
  return Math.round(Math.max(0, kcal))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0");
}

// ---------------------------------------------------------------------------
// My Plans List, Next Free Week, and Fit-to-Goal Eligibility (Spec 0145)
// ---------------------------------------------------------------------------

export type MyPlansListItem = {
  weekKey: DateKey;
  plan: WeekPlan;
  isLive: boolean;
  isDraft: boolean;
  title: string;
  dateRangeLabel: string;
  avgKcal: number;
  section: "this-week" | "upcoming" | "recently-used";
};

export function groupPlansForMyPlansList(params: {
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  currentWeekKey: DateKey;
}): {
  thisWeek: MyPlansListItem[];
  upcoming: MyPlansListItem[];
  recentlyUsed: MyPlansListItem[];
} {
  const currentMonday = getWeekStartDateKey(params.currentWeekKey);
  const allKeys = new Set<DateKey>([...Object.keys(params.plans), ...Object.keys(params.drafts)]);

  const thisWeek: MyPlansListItem[] = [];
  const upcoming: MyPlansListItem[] = [];
  const recentlyUsed: MyPlansListItem[] = [];

  for (const weekKey of allKeys) {
    const draft = params.drafts[weekKey];
    const live = params.plans[weekKey];
    const plan = draft ?? live;
    if (!plan) continue;

    const normalizedKey = getWeekStartDateKey(weekKey);
    const section: MyPlansListItem["section"] =
      normalizedKey === currentMonday ? "this-week" : normalizedKey > currentMonday ? "upcoming" : "recently-used";

    const item: MyPlansListItem = {
      weekKey: normalizedKey,
      plan,
      isLive: Boolean(live),
      isDraft: Boolean(draft),
      title: formatWeekPlanDisplayTitle(plan),
      dateRangeLabel: formatConciseWeekRange(normalizedKey),
      avgKcal: computeWeekPlanAverageKcal(plan),
      section,
    };

    if (section === "this-week") {
      thisWeek.push(item);
    } else if (section === "upcoming") {
      upcoming.push(item);
    } else {
      recentlyUsed.push(item);
    }
  }

  thisWeek.sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  upcoming.sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  recentlyUsed.sort((a, b) => {
    const updatedCmp = b.plan.updatedAt.localeCompare(a.plan.updatedAt);
    if (updatedCmp !== 0) return updatedCmp;
    return b.weekKey.localeCompare(a.weekKey);
  });

  return { thisWeek, upcoming, recentlyUsed };
}

export function getNextFreeWeekKey(params: {
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  todayDateKey: DateKey;
  startWeekKey?: DateKey;
}): DateKey {
  const minWeekKey = getWeekStartDateKey(params.todayDateKey);
  let candidate =
    params.startWeekKey && getWeekStartDateKey(params.startWeekKey) >= minWeekKey
      ? getWeekStartDateKey(params.startWeekKey)
      : getDefaultStarterWeekKey(params.todayDateKey);
  for (let offsetWeeks = 0; offsetWeeks <= 12; offsetWeeks += 1) {
    if (!params.plans[candidate] && !params.drafts[candidate]) {
      return candidate;
    }
    if (offsetWeeks < 12) {
      candidate = shiftDateKey(candidate, 7);
    }
  }
  return candidate;
}

export type FitToGoalSelectedDayStatus = "on-target" | "under" | "over" | "incomplete" | "empty";

export function computeFitToGoalEligibility(params: {
  plan: WeekPlan;
  entries: readonly FoodEntry[];
  todayDateKey: DateKey;
  selectedDate?: DateKey;
  dailyTargetKcal: number;
  goalPlan: GoalPlan | null;
}): {
  canReachGoal: boolean;
  selectedDayStatus: FitToGoalSelectedDayStatus;
  selectedDayGapKcal: number;
} {
  const safeDailyKcal =
    Number.isFinite(params.dailyTargetKcal) && params.dailyTargetKcal > 0
      ? Math.round(params.dailyTargetKcal)
      : (params.goalPlan?.plannedTargets.kcal ?? 2000);

  const baseTargets: DailyTargets = params.goalPlan?.plannedTargets
    ? {
        ...params.goalPlan.plannedTargets,
        kcal: safeDailyKcal,
      }
    : {
        kcal: safeDailyKcal,
        protein: Math.round((safeDailyKcal * 0.25) / 4),
        fat: Math.round((safeDailyKcal * 0.3) / 9),
        carbs: Math.round((safeDailyKcal * 0.45) / 4),
      };

  const weekDateSet = new Set<DateKey>(getWeekDateKeys(params.plan.weekKey));
  const eatenKcalByDate: Record<DateKey, number> = {};
  const manualPlannedKcalByDate: Record<DateKey, number> = {};

  for (const entry of params.entries) {
    if (!weekDateSet.has(entry.date)) continue;
    if (entry.status !== "planned") {
      eatenKcalByDate[entry.date] = (eatenKcalByDate[entry.date] ?? 0) + entry.kcal;
    } else if (isExternalPlannedEntry(entry, params.plan)) {
      manualPlannedKcalByDate[entry.date] = (manualPlannedKcalByDate[entry.date] ?? 0) + entry.kcal;
    }
  }

  const getTargetForDate = (dateKey: DateKey) => getTargetsForDate(dateKey, baseTargets);
  const targetSelectedDate = params.selectedDate ?? params.todayDateKey;
  const dayTargetKcal = Math.max(0, roundKcal(getTargetForDate(targetSelectedDate).kcal));
  const selectedDayEntries = params.entries.filter((e) => e.date === targetSelectedDate);
  const resolvedSelectedMeals = resolveWeekDayMeals(params.plan, targetSelectedDate);

  const plannedSlotKcal = resolvedSelectedMeals.reduce((sum, resolved) => {
    if (resolved.status !== "planned" || !resolved.items) return sum;
    if (isSlotFulfilledByEatenEntry(selectedDayEntries, params.plan.weekKey, resolved.slotId, targetSelectedDate)) {
      const remainingPlanned = selectedDayEntries
        .filter((e) => e.status === "planned" && isEntryOwnedByPlanSlot(e, params.plan.weekKey, resolved.slotId))
        .reduce((acc, e) => acc + e.kcal, 0);
      return sum + remainingPlanned;
    }
    return sum + sumMacros(resolved.items).kcal;
  }, 0);

  const currentDayKcal = roundKcal(
    (eatenKcalByDate[targetSelectedDate] ?? 0) + (manualPlannedKcalByDate[targetSelectedDate] ?? 0) + plannedSlotKcal,
  );
  const hasEmptySlot = resolvedSelectedMeals.some((m) => m.status === "empty");
  const hasAnyPlannedMeal = resolvedSelectedMeals.some((m) => m.status === "planned");

  if (!hasEmptySlot && hasAnyPlannedMeal && currentDayKcal > 0 && dayTargetKcal > 0) {
    if (Math.abs(currentDayKcal - dayTargetKcal) <= dayTargetKcal * FIT_TO_GOAL_TOLERANCE_PCT) {
      return {
        canReachGoal: false,
        selectedDayStatus: "on-target",
        selectedDayGapKcal: 0,
      };
    }
  }

  const selectedDayResult = computeFitToGoalPlan({
    plan: params.plan,
    scope: { kind: "day", dateKey: targetSelectedDate },
    getTargetForDate,
    eatenKcalByDate,
    manualPlannedKcalByDate,
    existingEntries: params.entries,
  });
  const selectedDay = selectedDayResult.days[0];

  let selectedDayStatus: FitToGoalSelectedDayStatus = "empty";
  if (selectedDay && selectedDay.meals.length > 0 && currentDayKcal > 0) {
    if (selectedDay.status === "incomplete") {
      selectedDayStatus = "incomplete";
    } else {
      const toleranceKcal = selectedDay.targetKcal * FIT_TO_GOAL_TOLERANCE_PCT;
      if (currentDayKcal < selectedDay.targetKcal - toleranceKcal) {
        selectedDayStatus = "under";
      } else if (currentDayKcal > selectedDay.targetKcal + toleranceKcal) {
        selectedDayStatus = "over";
      } else {
        selectedDayStatus = "on-target";
      }
    }
  }

  const selectedDayHasMealChange = selectedDay
    ? selectedDay.meals.some((m) => Math.abs(m.scaleFactor - 1) > 0.001 || m.fittedKcal !== m.baseKcal)
    : false;
  const canReachGoal =
    (selectedDayStatus === "under" || selectedDayStatus === "over") &&
    selectedDay?.status === "fitted" &&
    selectedDayHasMealChange;
  const selectedDayGapKcal = selectedDay ? roundKcal(selectedDay.targetKcal - currentDayKcal) : 0;

  return {
    canReachGoal,
    selectedDayStatus,
    selectedDayGapKcal,
  };
}

// ---------------------------------------------------------------------------
// Unified Meal Sheet Save Helper
// ---------------------------------------------------------------------------

export type UnifiedMealSavePayload = {
  slotId: string;
  targetDates: DateKey[];
  meal: WeekPlanMealSnapshot;
  scaleFactor: number;
  hour: Hour;
  mode: "replace" | "add-alongside";
  isAllMatchingDays?: boolean;
  /** True when ONLY the slot's meal time changed (no portion, meal, or day-copy edit). */
  timeOnlyChange?: boolean;
};

function scaleMealSnapshot(meal: WeekPlanMealSnapshot, scaleFactor: number): WeekPlanMealSnapshot {
  if (Math.abs(scaleFactor - 1) < 0.001) return meal;
  const scaledItems: WeekPlanMealItemSnapshot[] = meal.items.map((item) => ({
    ...item,
    amount: Math.max(0.01, roundMacro(item.amount * scaleFactor)),
    totalGrams: Math.max(0.1, roundMacro(item.totalGrams * scaleFactor)),
    kcal: roundKcal(item.kcal * scaleFactor),
    protein: roundMacro(item.protein * scaleFactor),
    fat: roundMacro(item.fat * scaleFactor),
    carbs: roundMacro(item.carbs * scaleFactor),
    ...(item.fiber !== undefined ? { fiber: roundMacro(item.fiber * scaleFactor) } : {}),
    ...(item.sugars !== undefined ? { sugars: roundMacro(item.sugars * scaleFactor) } : {}),
    ...(item.saturatedFat !== undefined ? { saturatedFat: roundMacro(item.saturatedFat * scaleFactor) } : {}),
    ...(item.salt !== undefined ? { salt: roundMacro(item.salt * scaleFactor) } : {}),
    ...(item.alcohol !== undefined ? { alcohol: roundMacro(item.alcohol * scaleFactor) } : {}),
  }));
  const totals = sumMacros(scaledItems);
  return {
    ...meal,
    items: scaledItems,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };
}

function combineMealSnapshots(base: WeekPlanMealSnapshot, extra: WeekPlanMealSnapshot): WeekPlanMealSnapshot {
  const combinedItems = [...base.items, ...extra.items];
  const totals = sumMacros(combinedItems);
  return {
    id: `${base.id}+${extra.id}`,
    title: `${base.title} + ${extra.title}`,
    sourceKind: base.sourceKind,
    items: combinedItems,
    baseKcal: totals.kcal,
    baseProtein: totals.protein,
    baseFat: totals.fat,
    baseCarbs: totals.carbs,
  };
}

export function applyUnifiedMealSaveToPlan(
  plan: WeekPlan,
  payload: UnifiedMealSavePayload,
  isDraft: boolean,
  newSlotMeta?: { label: string },
  nowIso?: string,
): WeekPlan {
  const timestamp = nowIso ?? new Date().toISOString();
  const weekDates = getWeekDateKeys(plan.weekKey);
  const existingSlot = plan.slots.find((s) => s.id === payload.slotId);

  // Item 6: Explicit time-only save preserves fitted per-ingredient scaledItems untouched.
  if (existingSlot !== undefined && payload.timeOnlyChange === true) {
    const nextSlots = plan.slots
      .map((slot) => (slot.id === payload.slotId ? { ...slot, hour: payload.hour } : slot))
      .sort((a, b) => a.hour - b.hour);
    const nextCommittedSlots = plan.committedSlots
      ? plan.committedSlots
          .map((slot) => (slot.id === payload.slotId ? { ...slot, hour: payload.hour } : slot))
          .sort((a, b) => a.hour - b.hour)
      : undefined;
    return {
      ...plan,
      updatedAt: timestamp,
      slots: nextSlots,
      ...(nextCommittedSlots !== undefined ? { committedSlots: nextCommittedSlots } : {}),
    };
  }

  const createNewSlot = (): WeekPlanSlot => ({
    id: payload.slotId,
    label: newSlotMeta?.label ?? "Snack",
    hour: payload.hour,
    optionalDays: true,
    rules: [],
    overrides: {},
  });

  const slotsWithTarget: WeekPlanSlot[] = existingSlot
    ? plan.slots
    : [...plan.slots, createNewSlot()].sort((a, b) => a.hour - b.hour);

  const scaledMeal = scaleMealSnapshot(payload.meal, payload.scaleFactor);
  const allSevenDays = payload.targetDates.length === 7 && weekDates.every((d) => payload.targetDates.includes(d));
  const isAllDaysIntent = allSevenDays || payload.isAllMatchingDays === true;
  const shouldMarkPreAdd = isDraft || isAllDaysIntent;

  const transformSlot = (slot: WeekPlanSlot, resolveSourcePlan: WeekPlan): WeekPlanSlot => {
    if (slot.id !== payload.slotId) return slot;

    if (payload.mode === "add-alongside") {
      const nextOverrides: Record<DateKey, WeekPlanDayOverride> = { ...slot.overrides };
      for (const dateKey of payload.targetDates) {
        const resolved = resolveWeekDayMeals(resolveSourcePlan, dateKey).find((m) => m.slotId === slot.id);
        const existingMeal =
          resolved?.status === "planned" && resolved.meal && resolved.items
            ? {
                ...resolved.meal,
                items: resolved.items,
                baseKcal: resolved.totals?.kcal ?? resolved.meal.baseKcal,
                baseProtein: resolved.totals?.protein ?? resolved.meal.baseProtein,
                baseFat: resolved.totals?.fat ?? resolved.meal.baseFat,
                baseCarbs: resolved.totals?.carbs ?? resolved.meal.baseCarbs,
              }
            : null;
        const nextMeal = existingMeal ? combineMealSnapshots(existingMeal, scaledMeal) : scaledMeal;
        nextOverrides[dateKey] = {
          kind: "replace",
          meal: nextMeal,
          handEdited: true,
          ...(shouldMarkPreAdd ? { preAdd: true } : {}),
        };
      }
      return {
        ...slot,
        hour: payload.hour,
        overrides: nextOverrides,
      };
    }

    if (allSevenDays) {
      return pruneStaleScaleOverrides({
        ...slot,
        hour: payload.hour,
        rules: [
          {
            id: `rule:${slot.id}:${scaledMeal.id}`,
            meal: scaledMeal,
            days: [0, 1, 2, 3, 4, 5, 6] as WeekdayIndex[],
          },
        ],
        overrides: {},
      });
    }

    const nextOverrides: Record<DateKey, WeekPlanDayOverride> = { ...slot.overrides };
    for (const dateKey of payload.targetDates) {
      const wd = weekdayIndexFromDateKey(dateKey);
      const matchingRule = slot.rules.find((r) => r.days.includes(wd));
      const sameMealAsRule =
        matchingRule !== undefined &&
        matchingRule.meal.id === payload.meal.id &&
        matchingRule.meal.baseKcal === payload.meal.baseKcal &&
        matchingRule.meal.items.length === payload.meal.items.length &&
        matchingRule.meal.items.every(
          (it, idx) =>
            it.foodId === payload.meal.items[idx]?.foodId &&
            Math.abs(it.totalGrams - (payload.meal.items[idx]?.totalGrams ?? -1)) < 0.01,
        );

      if (sameMealAsRule) {
        if (Math.abs(payload.scaleFactor - 1) < 0.001) {
          delete nextOverrides[dateKey];
        } else {
          nextOverrides[dateKey] = {
            kind: "scale",
            scaleFactor: payload.scaleFactor,
            scaledItems: scaledMeal.items,
            sourceMealId: payload.meal.id,
            handEdited: true,
            ...(shouldMarkPreAdd ? { preAdd: true } : {}),
          };
        }
      } else {
        nextOverrides[dateKey] = {
          kind: "replace",
          meal: scaledMeal,
          handEdited: true,
          ...(shouldMarkPreAdd ? { preAdd: true } : {}),
        };
      }
    }

    return {
      ...slot,
      hour: payload.hour,
      overrides: nextOverrides,
    };
  };

  const nextSlots = slotsWithTarget.map((slot) => transformSlot(slot, plan)).sort((a, b) => a.hour - b.hour);

  let nextCommittedSlots = plan.committedSlots;
  if (isAllDaysIntent && plan.committedSlots !== undefined) {
    const hasCommittedSlot = plan.committedSlots.some((s) => s.id === payload.slotId);
    const committedBaseSlots = hasCommittedSlot
      ? plan.committedSlots
      : [...plan.committedSlots, createNewSlot()].sort((a, b) => a.hour - b.hour);
    const committedSourcePlan: WeekPlan = { ...plan, slots: committedBaseSlots };
    nextCommittedSlots = committedBaseSlots
      .map((slot) => transformSlot(slot, committedSourcePlan))
      .sort((a, b) => a.hour - b.hour);
  }

  return {
    ...plan,
    updatedAt: timestamp,
    slots: nextSlots,
    ...(nextCommittedSlots !== undefined ? { committedSlots: nextCommittedSlots } : {}),
  };
}

export function mergePendingManualReplacements(
  existing: readonly WeekPlanManualReplacement[] | undefined,
  additions: readonly { date: DateKey; hour: Hour; slotId?: string }[] | undefined,
): WeekPlanManualReplacement[] | undefined {
  if (!additions || additions.length === 0) {
    return existing ? [...existing] : undefined;
  }
  const byKey = new Map<string, { date: DateKey; slotId: string; hours: Set<Hour> }>();
  for (const item of existing ?? []) {
    const key = `${item.date}|${item.slotId}`;
    const entry = byKey.get(key) ?? { date: item.date, slotId: item.slotId, hours: new Set<Hour>() };
    for (const h of item.hours) entry.hours.add(h);
    byKey.set(key, entry);
  }
  for (const add of additions) {
    if (!add.slotId) continue;
    const key = `${add.date}|${add.slotId}`;
    const entry = byKey.get(key) ?? { date: add.date, slotId: add.slotId, hours: new Set<Hour>() };
    entry.hours.add(add.hour);
    byKey.set(key, entry);
  }
  if (byKey.size === 0) return undefined;
  return Array.from(byKey.values()).map((entry) => ({
    date: entry.date,
    slotId: entry.slotId,
    hours: Array.from(entry.hours).sort((a, b) => a - b),
  }));
}

export function isExternalPlannedEntry(entry: FoodEntry, activePlan: WeekPlan | null | undefined): boolean {
  if (entry.status !== "planned") return false;
  if (!activePlan) return true;
  if (!entry.planSlotId || entry.planWeekKey !== activePlan.weekKey) return true;
  return !activePlan.slots.some((slot) => slot.id === entry.planSlotId);
}

export function slotIdForTypicalHour(hour: number): "breakfast" | "lunch" | "dinner" | null {
  if (hour >= 5 && hour <= 10) return "breakfast";
  if (hour >= 11 && hour <= 14) return "lunch";
  if (hour >= 18 && hour <= 22) return "dinner";
  return null;
}

export type ResolvedLibraryTargetSlot = {
  slotId: string;
  label: string;
  hour: Hour;
  isNewSnackSlot: boolean;
};

const DEFAULT_SLOT_META: Record<"breakfast" | "lunch" | "dinner", { label: string; hour: Hour }> = {
  breakfast: { label: "Breakfast", hour: 8 },
  lunch: { label: "Lunch", hour: 13 },
  dinner: { label: "Dinner", hour: 18 },
};

export function resolveLibraryTargetSlot(
  plan: WeekPlan | null | undefined,
  typicalHour: Hour,
): ResolvedLibraryTargetSlot {
  const defaultId = slotIdForTypicalHour(typicalHour);
  if (defaultId !== null) {
    const existing = plan?.slots.find((s) => s.id === defaultId);
    const meta = DEFAULT_SLOT_META[defaultId];
    return {
      slotId: defaultId,
      label: existing?.label ?? meta.label,
      hour: existing?.hour ?? meta.hour,
      isNewSnackSlot: false,
    };
  }

  const existingAtHour = plan?.slots.find((s) => s.hour === typicalHour);
  if (existingAtHour) {
    return {
      slotId: existingAtHour.id,
      label: existingAtHour.label,
      hour: existingAtHour.hour,
      isNewSnackSlot: false,
    };
  }

  const existingSnacks = plan?.slots.filter((s) => s.id.startsWith("snack")) ?? [];
  const snackIndex = existingSnacks.length + 1;
  const candidateId = `snack-${typicalHour}`;
  const slotId = plan?.slots.some((s) => s.id === candidateId) ? `snack-${snackIndex}-${typicalHour}` : candidateId;
  const label = existingSnacks.length === 0 ? "Snack" : `Snack ${snackIndex}`;
  return {
    slotId,
    label,
    hour: typicalHour,
    isNewSnackSlot: true,
  };
}

function assignMealToSlotWeekdays(
  slot: WeekPlanSlot,
  meal: WeekPlanMealSnapshot,
  targetWeekdays: readonly WeekdayIndex[],
  applicableDates: readonly DateKey[],
  replaceExceptions: boolean,
): WeekPlanSlot {
  const targetSet = new Set<WeekdayIndex>(targetWeekdays);
  const nextOverrides = { ...slot.overrides };
  if (replaceExceptions) {
    for (const dateKey of applicableDates) {
      delete nextOverrides[dateKey];
    }
  }

  const baseSlot: WeekPlanSlot = { ...slot, overrides: nextOverrides };

  if (targetWeekdays.length === 7) {
    return pruneStaleScaleOverrides({
      ...baseSlot,
      rules: [
        {
          id: `rule:${slot.id}:${meal.id}`,
          meal,
          days: [0, 1, 2, 3, 4, 5, 6],
        },
      ],
    });
  }

  const existingSameMeal = baseSlot.rules.find((r) => r.meal.id === meal.id);
  if (existingSameMeal) {
    const mergedDays = Array.from(new Set<WeekdayIndex>([...existingSameMeal.days, ...targetWeekdays]));
    const updatedRules = baseSlot.rules.map((r) => (r.id === existingSameMeal.id ? { ...r, meal } : r));
    return setSlotMealDays({ ...baseSlot, rules: updatedRules }, existingSameMeal.id, mergedDays);
  }

  const newRuleId = `rule:${slot.id}:${meal.id}`;
  // Strip targetWeekdays from existing rules and drop any rule left with 0 days.
  const trimmedRules = baseSlot.rules
    .map((r) => ({ ...r, days: r.days.filter((d) => !targetSet.has(d)) }))
    .filter((r) => r.days.length > 0);

  if (trimmedRules.length === 0) {
    return pruneStaleScaleOverrides({
      ...baseSlot,
      rules: [{ id: newRuleId, meal, days: [...targetWeekdays].sort((a, b) => a - b) as WeekdayIndex[] }],
    });
  }

  if (trimmedRules.length === 1) {
    const withNew: WeekPlanSlot = {
      ...baseSlot,
      rules: [...trimmedRules, { id: newRuleId, meal, days: [] }],
    };
    return setSlotMealDays(withNew, newRuleId, targetWeekdays);
  }

  // Already 2 non-empty rules remain (neither matches this meal): preserve both rules
  // and write per-day replace overrides on applicableDates instead of dropping the 2nd rule.
  const overridesWithThirdMeal: Record<DateKey, WeekPlanDayOverride> = { ...baseSlot.overrides };
  for (const dateKey of applicableDates) {
    const existing = overridesWithThirdMeal[dateKey];
    if (!replaceExceptions && existing && isExceptionOverride(existing)) {
      continue;
    }
    overridesWithThirdMeal[dateKey] = {
      kind: "replace",
      meal,
      handEdited: true,
    };
  }
  return {
    ...baseSlot,
    overrides: overridesWithThirdMeal,
  };
}

export function applyLibraryMealToWeekPlan(
  plan: WeekPlan,
  bundle: FrequentMealBundle,
  mode: { kind: "day"; dateKey: DateKey } | { kind: "week"; dates?: readonly DateKey[]; replaceExceptions?: boolean },
  nowIso?: string,
): WeekPlan {
  const targetSlot = resolveLibraryTargetSlot(plan, bundle.typicalHour);
  const meal = bundleToWeekPlanMealSnapshot(bundle);
  const timestamp = nowIso ?? new Date().toISOString();

  const slotsWithTarget: WeekPlanSlot[] = targetSlot.isNewSnackSlot
    ? [
        ...plan.slots,
        {
          id: targetSlot.slotId,
          label: targetSlot.label,
          hour: targetSlot.hour,
          optionalDays: true,
          rules: [],
          overrides: {},
        },
      ].sort((a, b) => a.hour - b.hour)
    : plan.slots;

  return {
    ...plan,
    updatedAt: timestamp,
    slots: slotsWithTarget.map((slot) => {
      if (slot.id !== targetSlot.slotId) return slot;
      if (mode.kind === "day") {
        return {
          ...slot,
          overrides: {
            ...slot.overrides,
            [mode.dateKey]: {
              kind: "replace",
              meal,
              handEdited: true,
            },
          },
        };
      }

      const weekDates = getWeekDateKeys(plan.weekKey);
      const applicableDates =
        mode.dates !== undefined ? mode.dates.filter((d) => getWeekStartDateKey(d) === plan.weekKey) : [...weekDates];
      if (applicableDates.length === 0) return slot;

      const targetWeekdays = Array.from(new Set(applicableDates.map((d) => weekdayIndexFromDateKey(d)))).sort(
        (a, b) => a - b,
      ) as WeekdayIndex[];

      return assignMealToSlotWeekdays(slot, meal, targetWeekdays, applicableDates, mode.replaceExceptions === true);
    }),
  };
}
