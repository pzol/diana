import {
  aggregateMealNutriScoreInput,
  computeEntryNutrition,
  computeMealNutriScore,
  computeRecipeNutrition,
  createEmptyWeekPlan,
  getWeekDateKeys,
  getWeekStartDateKey,
  normalizePolish,
  parseDateKey,
  pruneStaleScaleOverrides,
  resolveWeekDayMeals,
  roundKcal,
  roundMacro,
  setSlotMealDays,
  sumMacros,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
  type FoodEntry,
  type FrequentMealSeedBundle,
  type Hour,
  type MealNutriScoreResult,
  type NutriScoreSystem,
  type Recipe,
  type WeekdayIndex,
  type WeekPlan,
  type WeekPlanDayOverride,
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
// Start Week Source Availability
// ---------------------------------------------------------------------------

export type StartWeekSourceId = "repeat-plan" | "copy-log" | "frequent-meals" | "scratch";

export type StartWeekSourceOption = {
  id: StartWeekSourceId;
  title: string;
  subtitle: string;
  recommended: boolean;
  skipsRepeatSheet: boolean;
};

function hasPlannedContent(plan: WeekPlan | null): boolean {
  if (!plan) return false;
  return plan.slots.some((slot) => slot.rules.length > 0 || Object.keys(slot.overrides).length > 0);
}

export function getAvailableStartSources(params: {
  previousPlan: WeekPlan | null;
  lastWeekLoggedEntries: readonly FoodEntry[];
  frequentBundles: readonly FrequentMealBundle[];
}): StartWeekSourceOption[] {
  const options: Omit<StartWeekSourceOption, "recommended">[] = [];

  if (hasPlannedContent(params.previousPlan)) {
    options.push({
      id: "repeat-plan",
      title: "Repeat last plan",
      subtitle: "Carry over your repeating meals and schedule directly into Draft",
      skipsRepeatSheet: true,
    });
  }

  const loggedCount = params.lastWeekLoggedEntries.filter((e) => e.status !== "planned").length;
  if (loggedCount > 0) {
    options.push({
      id: "copy-log",
      title: "Copy last week's log",
      subtitle: `Seed from ${loggedCount} logged ${loggedCount === 1 ? "item" : "items"} from last week`,
      skipsRepeatSheet: true,
    });
  }

  const eligibleFrequent = params.frequentBundles.filter((b) => b.items.length > 0 && b.timesLogged > 0);
  if (eligibleFrequent.length > 0) {
    options.push({
      id: "frequent-meals",
      title: "Seed from top frequent meals",
      subtitle: "Pre-fill breakfast, lunch & dinner from your most-logged meals",
      skipsRepeatSheet: false,
    });
  }

  options.push({
    id: "scratch",
    title: "Build from scratch",
    subtitle: "Pick repeating meals for each slot and choose their days",
    skipsRepeatSheet: false,
  });

  return options.map((opt, index) => ({
    ...opt,
    recommended: index === 0,
  }));
}

// ---------------------------------------------------------------------------
// Repeat Slot Update Preserving Exceptions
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

export function getSlotExceptionDates(slot: WeekPlanSlot): DateKey[] {
  return Object.entries(slot.overrides)
    .filter(([, override]) => isExceptionOverride(override))
    .map(([dateKey]) => dateKey)
    .sort();
}

export function applyRepeatSlotUpdatePreservingExceptions(
  plan: WeekPlan,
  slotId: string,
  updater: (slot: WeekPlanSlot) => WeekPlanSlot,
): { nextPlan: WeekPlan; keptExceptionDates: DateKey[] } {
  let keptExceptionDates: DateKey[] = [];
  let found = false;

  const nextSlots = plan.slots.map((slot) => {
    if (slot.id !== slotId) return slot;
    found = true;
    const updated = updater(slot);
    // Preserve existing overrides on this slot so single-day exceptions survive repeat edits,
    // while pruning any stale `scale` overrides whose meal or repeat day no longer matches.
    const mergedSlot = pruneStaleScaleOverrides({
      ...updated,
      overrides: { ...slot.overrides },
    });
    keptExceptionDates = getSlotExceptionDates(mergedSlot);
    return mergedSlot;
  });

  if (!found) {
    return { nextPlan: plan, keptExceptionDates: [] };
  }

  return {
    nextPlan: {
      ...plan,
      updatedAt: new Date().toISOString(),
      slots: nextSlots,
    },
    keptExceptionDates,
  };
}

export function clearSlotExceptions(plan: WeekPlan, slotId: string): WeekPlan {
  let changed = false;
  const nextSlots = plan.slots.map((slot) => {
    if (slot.id !== slotId) return slot;
    if (Object.keys(slot.overrides).length === 0) return slot;
    changed = true;
    return {
      ...slot,
      overrides: {},
    };
  });

  if (!changed) return plan;

  return {
    ...plan,
    updatedAt: new Date().toISOString(),
    slots: nextSlots,
  };
}

// ---------------------------------------------------------------------------
// Formatting & UI Helpers
// ---------------------------------------------------------------------------

export function formatWeekdayRangeLabel(days: readonly WeekdayIndex[]): string {
  const unique = Array.from(new Set(days)).sort((a, b) => a - b) as WeekdayIndex[];
  if (unique.length === 0) return "No days";
  if (unique.length === 7) return "Every day";
  if (unique.length === 5 && unique[0] === 0 && unique[4] === 4) return "Mon–Fri";
  if (unique.length === 2 && unique[0] === 5 && unique[1] === 6) return "Sat–Sun";
  return unique.map((d) => WEEKDAY_SHORT_LABELS[d]).join(", ");
}

export function formatExceptionDaysLabel(dates: readonly DateKey[]): string {
  const labels = Array.from(new Set(dates.map((d) => WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(d)])));
  return labels.join(", ");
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

export function formatWeekRangeLabel(weekKey: DateKey): string {
  const days = getWeekDateKeys(weekKey);
  const startDate = parseDateKey(days[0]);
  const endDate = parseDateKey(days[6]);
  const startDay = startDate.getDate();
  const endDay = endDate.getDate();
  const startMonth = SHORT_MONTHS[startDate.getMonth()] ?? "";
  const endMonth = SHORT_MONTHS[endDate.getMonth()] ?? "";
  if (startDate.getMonth() === endDate.getMonth()) {
    return `Mon ${startDay} – Sun ${endDay} ${endMonth}`;
  }
  return `Mon ${startDay} ${startMonth} – Sun ${endDay} ${endMonth}`;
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

export function seedStarterBreakfastDraft(weekKey: DateKey, meal: WeekPlanMealSnapshot, nowIso?: string): WeekPlan {
  const plan = createEmptyWeekPlan(weekKey, nowIso);
  plan.isDraft = true;
  return {
    ...plan,
    slots: plan.slots.map((slot) =>
      slot.id === "breakfast"
        ? {
            ...slot,
            rules: [
              {
                id: `rule:breakfast:${meal.id}`,
                meal,
                days: [0, 1, 2, 3, 4, 5, 6],
              },
            ],
          }
        : slot,
    ),
  };
}

export function isLibrarySlotOccupiedInWeekPlan(
  plan: WeekPlan | null | undefined,
  slotId: string,
  dates: readonly DateKey[],
): boolean {
  if (!plan) return false;
  for (const dateKey of dates) {
    const resolved = resolveWeekDayMeals(plan, dateKey);
    const match = resolved.find((m) => m.slotId === slotId);
    if (match?.status === "planned") return true;
  }
  return false;
}

export function hasLibraryPlanConflict(params: {
  typicalHour: Hour;
  dates: readonly DateKey[];
  getActivePlanForWeek: (weekKey: DateKey) => WeekPlan | null;
  entries: readonly FoodEntry[];
}): boolean {
  const { typicalHour, dates, getActivePlanForWeek, entries } = params;

  for (const dateKey of dates) {
    const weekKey = getWeekStartDateKey(dateKey);
    const activePlan = getActivePlanForWeek(weekKey);
    const targetSlot = resolveLibraryTargetSlot(activePlan, typicalHour);

    if (activePlan && !targetSlot.isNewSnackSlot) {
      const resolved = resolveWeekDayMeals(activePlan, dateKey);
      const match = resolved.find((m) => m.slotId === targetSlot.slotId);
      if (match?.status === "planned") return true;
    }

    for (const entry of entries) {
      if (entry.date !== dateKey) continue;
      if (entry.status !== "planned") {
        if (
          entry.hour === targetSlot.hour ||
          entry.hour === typicalHour ||
          (entry.planWeekKey === weekKey && entry.planSlotId === targetSlot.slotId)
        ) {
          return true;
        }
      } else if (isExternalPlannedEntry(entry, activePlan)) {
        if (entry.hour === targetSlot.hour || entry.hour === typicalHour) {
          return true;
        }
      }
    }
  }

  return false;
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
