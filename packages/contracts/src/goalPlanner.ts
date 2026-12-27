import { parseDateKey, toDateKey } from "./nutrition";
import {
  MacroPercentsSchema,
  type ActivityLevel,
  type DailyTargets,
  type DateKey,
  type DayBudgetSchedule,
  type GoalMacroMode,
  type GoalPlan,
  type GoalPriority,
  type MacroPercents,
} from "./schemas";

const KCAL_PER_KG = 7700;
export const MIN_SAFE_KCAL = 1200;
export const MAX_SAFE_KCAL = 5000;
const MIN_DEFAULT_FIBER_G = 15;
const MAX_DEFAULT_FIBER_G = 60;
const MAX_FIBER_TARGET_G = 200;

/**
 * Computes the guideline default daily fiber target (14 g per 1,000 kcal),
 * rounded to the nearest integer and clamped to `[15, 60]` g.
 */
export function computeDefaultFiberTarget(kcal: number): number {
  if (!Number.isFinite(kcal) || kcal <= 0) return MIN_DEFAULT_FIBER_G;
  return Math.max(MIN_DEFAULT_FIBER_G, Math.min(MAX_DEFAULT_FIBER_G, Math.round((kcal / 1000) * 14)));
}

/**
 * Resolves the effective daily fiber target: returns explicit `targets.fiber` when set,
 * otherwise derives the guideline default from `targets.kcal`.
 */
export function resolveFiberTarget(targets: Pick<DailyTargets, "kcal" | "fiber">): number {
  return targets.fiber !== undefined ? targets.fiber : computeDefaultFiberTarget(targets.kcal);
}

export const GOAL_PRIORITY_META: Readonly<
  Record<GoalPriority, { label: string; shortLabel: string; description: string }>
> = {
  "high-protein": {
    label: "High Protein",
    shortLabel: "High Protein",
    description: "~2.2 g/kg protein to preserve lean mass",
  },
  balanced: {
    label: "Balanced",
    shortLabel: "Balanced",
    description: "~1.8 g/kg protein with even carbs & fats",
  },
  "low-carb": {
    label: "Low Carb",
    shortLabel: "Low Carb",
    description: "High protein, ~20% carbs, higher healthy fats",
  },
  "high-carb": {
    label: "High Carb",
    shortLabel: "High Carb",
    description: "Training fuel: moderate protein, lower fat, higher carbs",
  },
};

export const ACTIVITY_LEVEL_META: Readonly<
  Record<ActivityLevel, { label: string; kcalPerKg: number; stepsShort: string; stepsHint: string }>
> = {
  sedentary: { label: "Sedentary", kcalPerKg: 28, stepsShort: "<5k", stepsHint: "<5 000 steps/day" },
  light: { label: "Light", kcalPerKg: 31, stepsShort: "5–8k", stepsHint: "5 000–8 000 steps/day" },
  moderate: { label: "Moderate", kcalPerKg: 33, stepsShort: "8–12k", stepsHint: "8 000–12 000 steps/day" },
  active: { label: "Active", kcalPerKg: 36, stepsShort: "12k+", stepsHint: "12 000+ steps/day" },
};

export function daysBetweenDateKeys(fromKey: DateKey, toKey: DateKey): number {
  const from = parseDateKey(fromKey);
  const to = parseDateKey(toKey);
  const utcFrom = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const utcTo = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((utcTo - utcFrom) / 86_400_000);
}

export function estimateMaintenanceKcal(currentWeightKg: number, activityLevel: ActivityLevel): number {
  const clampedKg = Math.max(30, Math.min(300, currentWeightKg));
  const raw = clampedKg * ACTIVITY_LEVEL_META[activityLevel].kcalPerKg;
  return Math.max(1200, Math.min(5000, Math.round(raw / 10) * 10));
}

function allocateMacros(kcal: number, refWeightKg: number, priority: GoalPriority): DailyTargets {
  const safeKcal = Math.max(MIN_SAFE_KCAL, Math.min(MAX_SAFE_KCAL, Math.round(kcal)));
  const clampedKg = Math.max(35, Math.min(200, refWeightKg));

  let proteinG: number;
  let fatG: number;
  let carbsG: number;

  switch (priority) {
    case "high-protein": {
      const targetProtein = Math.round(clampedKg * 2.2);
      const maxProteinFromKcal = Math.floor((safeKcal * 0.42) / 4);
      proteinG = Math.max(70, Math.min(targetProtein, maxProteinFromKcal));
      const minFat = Math.round(clampedKg * 0.6);
      const pctFat = Math.round((safeKcal * 0.25) / 9);
      fatG = Math.max(35, Math.min(Math.max(minFat, pctFat), Math.floor((safeKcal - proteinG * 4) / 9)));
      carbsG = Math.max(0, Math.round((safeKcal - proteinG * 4 - fatG * 9) / 4));
      break;
    }
    case "balanced": {
      const targetProtein = Math.round(clampedKg * 1.8);
      const maxProteinFromKcal = Math.floor((safeKcal * 0.35) / 4);
      proteinG = Math.max(60, Math.min(targetProtein, maxProteinFromKcal));
      fatG = Math.max(35, Math.min(Math.round((safeKcal * 0.28) / 9), Math.floor((safeKcal - proteinG * 4) / 9)));
      carbsG = Math.max(0, Math.round((safeKcal - proteinG * 4 - fatG * 9) / 4));
      break;
    }
    case "low-carb": {
      const targetProtein = Math.round(clampedKg * 2.1);
      const maxProteinFromKcal = Math.floor((safeKcal * 0.4) / 4);
      proteinG = Math.max(70, Math.min(targetProtein, maxProteinFromKcal));
      carbsG = Math.max(20, Math.min(Math.round((safeKcal * 0.2) / 4), Math.floor((safeKcal - proteinG * 4) / 4)));
      fatG = Math.max(30, Math.round((safeKcal - proteinG * 4 - carbsG * 4) / 9));
      break;
    }
    case "high-carb": {
      const targetProtein = Math.round(clampedKg * 1.8);
      const maxProteinFromKcal = Math.floor((safeKcal * 0.32) / 4);
      proteinG = Math.max(60, Math.min(targetProtein, maxProteinFromKcal));
      fatG = Math.max(35, Math.min(Math.round((safeKcal * 0.22) / 9), Math.floor((safeKcal - proteinG * 4) / 9)));
      carbsG = Math.max(0, Math.round((safeKcal - proteinG * 4 - fatG * 9) / 4));
      break;
    }
  }

  return {
    kcal: safeKcal,
    protein: Math.max(0, Math.min(600, proteinG)),
    fat: Math.max(0, Math.min(400, fatG)),
    carbs: Math.max(0, Math.min(1200, carbsG)),
  };
}

export function allocateMacrosFromPercents(kcal: number, percents: MacroPercents): DailyTargets {
  const safeKcal = Math.max(MIN_SAFE_KCAL, Math.min(MAX_SAFE_KCAL, Math.round(kcal)));
  const protein = Math.max(0, Math.min(600, Math.round((safeKcal * percents.protein) / 100 / 4)));
  const fat = Math.max(0, Math.min(400, Math.round((safeKcal * percents.fat) / 100 / 9)));
  const carbs = Math.max(0, Math.min(1200, Math.round((safeKcal - protein * 4 - fat * 9) / 4)));
  return {
    kcal: safeKcal,
    protein,
    fat,
    carbs,
  };
}

export function allocatePresetMacros(
  kcal: number,
  currentWeightKg: number,
  targetWeightKg: number,
  priority: GoalPriority,
): DailyTargets {
  // Use average/target reference weight so protein scales smoothly without over-inflating for heavy cuts
  const proteinRefKg = targetWeightKg < currentWeightKg ? (currentWeightKg + targetWeightKg) / 2 : currentWeightKg;
  return allocateMacros(kcal, proteinRefKg, priority);
}

export function resolveGoalPlanStartDateKey(goalPlan: GoalPlan, fallback: DateKey): DateKey {
  if (goalPlan.startDate) {
    return goalPlan.startDate;
  }
  const parsed = Date.parse(goalPlan.updatedAt);
  if (Number.isFinite(parsed)) {
    return toDateKey(new Date(parsed));
  }
  return fallback;
}

export function resolveGoalPlanMacroMode(goalPlan: GoalPlan, activeTargets?: DailyTargets): GoalMacroMode {
  if (goalPlan.macroMode) {
    return goalPlan.macroMode;
  }
  const candidate = activeTargets ?? goalPlan.plannedTargets;
  if (
    candidate.kcal !== goalPlan.plannedTargets.kcal ||
    candidate.protein !== goalPlan.plannedTargets.protein ||
    candidate.fat !== goalPlan.plannedTargets.fat ||
    candidate.carbs !== goalPlan.plannedTargets.carbs
  ) {
    return "custom";
  }
  const plannedKcal = goalPlan.estimatedMaintenanceKcal + goalPlan.dailyDeltaKcal;
  if (candidate.kcal !== plannedKcal) {
    return "custom";
  }
  const expectedPreset = allocatePresetMacros(
    candidate.kcal,
    goalPlan.currentWeightKg,
    goalPlan.targetWeightKg,
    goalPlan.priority,
  );
  if (
    candidate.kcal !== expectedPreset.kcal ||
    candidate.protein !== expectedPreset.protein ||
    candidate.fat !== expectedPreset.fat ||
    candidate.carbs !== expectedPreset.carbs
  ) {
    return "custom";
  }
  return "preset";
}

export function computeGoalPlan(input: {
  currentWeightKg: number;
  targetWeightKg: number;
  startDate?: DateKey;
  targetDate: DateKey;
  todayKey: DateKey;
  priority: GoalPriority;
  activityLevel?: ActivityLevel;
  macroMode?: GoalMacroMode;
  macroPercents?: MacroPercents;
  customTargets?: DailyTargets;
  customFiber?: number;
  dayBudgetSchedule?: DayBudgetSchedule;
  updatedAt?: string;
}): GoalPlan {
  const currentWeightKg = Math.round(Math.max(30, Math.min(300, input.currentWeightKg)) * 10) / 10;
  const targetWeightKg = Math.round(Math.max(30, Math.min(300, input.targetWeightKg)) * 10) / 10;
  const activityLevel: ActivityLevel = input.activityLevel ?? "moderate";
  const maintenance = estimateMaintenanceKcal(currentWeightKg, activityLevel);

  const paceStartDate = input.startDate ?? input.todayKey;
  const rawDays = daysBetweenDateKeys(paceStartDate, input.targetDate);
  const effectiveDays = Math.max(7, rawDays);
  const totalDeltaKg = targetWeightKg - currentWeightKg;
  const rawDailyDelta = Math.round((totalDeltaKg * KCAL_PER_KG) / effectiveDays);
  const unclampedKcal = maintenance + rawDailyDelta;

  const clampedKcal = Math.max(MIN_SAFE_KCAL, Math.min(MAX_SAFE_KCAL, Math.round(unclampedKcal / 10) * 10));
  let actualDailyDelta = clampedKcal - maintenance;
  let weeklyRateKg = Math.round(((actualDailyDelta * 7) / KCAL_PER_KG) * 100) / 100;

  const allocatePresetTargets = (): DailyTargets =>
    allocatePresetMacros(clampedKcal, currentWeightKg, targetWeightKg, input.priority);

  let plannedTargets: DailyTargets;
  let resolvedMacroMode: GoalMacroMode | undefined;
  let resolvedMacroPercents: MacroPercents | undefined;

  if (input.macroMode === "percent" && input.macroPercents) {
    const parsedPercents = MacroPercentsSchema.safeParse(input.macroPercents);
    if (parsedPercents.success) {
      plannedTargets = allocateMacrosFromPercents(clampedKcal, parsedPercents.data);
      resolvedMacroMode = "percent";
      resolvedMacroPercents = parsedPercents.data;
    } else {
      plannedTargets = allocatePresetTargets();
    }
  } else if (input.macroMode === "custom" && input.customTargets) {
    plannedTargets = {
      kcal: Math.max(500, Math.min(10000, Math.round(input.customTargets.kcal))),
      protein: Math.max(0, Math.min(600, Math.round(input.customTargets.protein))),
      fat: Math.max(0, Math.min(400, Math.round(input.customTargets.fat))),
      carbs: Math.max(0, Math.min(1200, Math.round(input.customTargets.carbs))),
    };
    actualDailyDelta = Math.max(-4000, Math.min(4000, plannedTargets.kcal - maintenance));
    weeklyRateKg = Math.max(-5, Math.min(5, Math.round(((actualDailyDelta * 7) / KCAL_PER_KG) * 100) / 100));
    resolvedMacroMode = "custom";
  } else {
    plannedTargets = allocatePresetTargets();
    if (input.macroMode === "preset") {
      resolvedMacroMode = "preset";
    }
  }

  const daysFromToday = daysBetweenDateKeys(input.todayKey, input.targetDate);
  let safetyNote: string | undefined;
  if (resolvedMacroMode === "custom" && totalDeltaKg < -0.1 && actualDailyDelta > 50) {
    safetyNote = "Custom calories are above maintenance while your target weight is lower than your current weight.";
  } else if (resolvedMacroMode === "custom" && totalDeltaKg > 0.1 && actualDailyDelta < -50) {
    safetyNote = "Custom calories are below maintenance while your target weight is higher than your current weight.";
  } else if (rawDays < 7) {
    safetyNote = "Target date is less than 1 week away — paced over a minimum 7-day window.";
  } else if (daysFromToday < 7) {
    safetyNote =
      daysFromToday <= 0
        ? "Target date has passed — consider setting a new target date."
        : "Target date is less than 1 week away — consider extending your target date.";
  } else if (resolvedMacroMode !== "custom" && unclampedKcal < MIN_SAFE_KCAL) {
    safetyNote = `Floor applied at ${MIN_SAFE_KCAL} kcal/day for sustainability. Consider a later target date.`;
  } else if (actualDailyDelta < -1000) {
    safetyNote = "Aggressive deficit (>1,000 kcal/day). Extending your target date makes adherence easier.";
  } else if (actualDailyDelta > 700) {
    safetyNote = "Fast surplus (>700 kcal/day). A slower gain reduces excess fat accumulation.";
  }

  const rawFiber = input.customFiber ?? (resolvedMacroMode === "custom" ? input.customTargets?.fiber : undefined);
  if (rawFiber !== undefined && Number.isFinite(rawFiber)) {
    plannedTargets = {
      ...plannedTargets,
      fiber: Math.max(0, Math.min(MAX_FIBER_TARGET_G, Math.round(rawFiber))),
    };
  }

  if (input.dayBudgetSchedule) {
    plannedTargets = {
      ...plannedTargets,
      dayBudgetSchedule: input.dayBudgetSchedule,
    };
  }

  return {
    currentWeightKg,
    targetWeightKg,
    startDate: input.startDate ?? input.todayKey,
    targetDate: input.targetDate,
    priority: input.priority,
    ...(resolvedMacroMode ? { macroMode: resolvedMacroMode } : {}),
    ...(resolvedMacroPercents ? { macroPercents: resolvedMacroPercents } : {}),
    activityLevel,
    estimatedMaintenanceKcal: maintenance,
    weeklyRateKg,
    dailyDeltaKcal: actualDailyDelta,
    plannedTargets,
    ...(safetyNote ? { safetyNote } : {}),
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
}

export function goalDirectionLabel(
  plan: Pick<GoalPlan, "currentWeightKg" | "targetWeightKg" | "weeklyRateKg">,
): string {
  const diff = plan.targetWeightKg - plan.currentWeightKg;
  if (Math.abs(diff) < 0.2) return "Maintenance";
  if (diff < 0) return Math.abs(plan.weeklyRateKg) > 0.75 ? "Aggressive Cut" : "Steady Cut";
  return plan.weeklyRateKg > 0.5 ? "Fast Bulk" : "Lean Bulk";
}
