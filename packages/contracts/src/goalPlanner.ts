import { parseDateKey } from "./nutrition";
import type { ActivityLevel, DailyTargets, DateKey, GoalPlan, GoalPriority } from "./schemas";

const KCAL_PER_KG = 7700;
const MIN_SAFE_KCAL = 1200;
const MAX_SAFE_KCAL = 5000;

const MAINTENANCE_KCAL_PER_KG: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 28,
  light: 31,
  moderate: 33,
  active: 36,
};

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

export const ACTIVITY_LEVEL_META: Readonly<Record<ActivityLevel, { label: string; kcalPerKg: number }>> = {
  sedentary: { label: "Sedentary", kcalPerKg: 28 },
  light: { label: "Light", kcalPerKg: 31 },
  moderate: { label: "Moderate", kcalPerKg: 33 },
  active: { label: "Active", kcalPerKg: 36 },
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
  const raw = clampedKg * MAINTENANCE_KCAL_PER_KG[activityLevel];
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

export function computeGoalPlan(input: {
  currentWeightKg: number;
  targetWeightKg: number;
  targetDate: DateKey;
  todayKey: DateKey;
  priority: GoalPriority;
  activityLevel?: ActivityLevel;
  updatedAt?: string;
}): GoalPlan {
  const currentWeightKg = Math.round(Math.max(30, Math.min(300, input.currentWeightKg)) * 10) / 10;
  const targetWeightKg = Math.round(Math.max(30, Math.min(300, input.targetWeightKg)) * 10) / 10;
  const activityLevel: ActivityLevel = input.activityLevel ?? "moderate";
  const maintenance = estimateMaintenanceKcal(currentWeightKg, activityLevel);

  const rawDays = daysBetweenDateKeys(input.todayKey, input.targetDate);
  const effectiveDays = Math.max(7, rawDays);
  const totalDeltaKg = targetWeightKg - currentWeightKg;
  const rawDailyDelta = Math.round((totalDeltaKg * KCAL_PER_KG) / effectiveDays);
  const unclampedKcal = maintenance + rawDailyDelta;

  const clampedKcal = Math.max(MIN_SAFE_KCAL, Math.min(MAX_SAFE_KCAL, Math.round(unclampedKcal / 10) * 10));
  const actualDailyDelta = clampedKcal - maintenance;
  const weeklyRateKg = Math.round(((actualDailyDelta * 7) / KCAL_PER_KG) * 100) / 100;

  // Use average/target reference weight so protein scales smoothly without over-inflating for heavy cuts
  const proteinRefKg = targetWeightKg < currentWeightKg ? (currentWeightKg + targetWeightKg) / 2 : currentWeightKg;
  const plannedTargets = allocateMacros(clampedKcal, proteinRefKg, input.priority);

  let safetyNote: string | undefined;
  if (rawDays < 7) {
    safetyNote = "Target date is less than 1 week away — paced over a minimum 7-day window.";
  } else if (unclampedKcal < MIN_SAFE_KCAL) {
    safetyNote = `Floor applied at ${MIN_SAFE_KCAL} kcal/day for sustainability. Consider a later target date.`;
  } else if (actualDailyDelta < -1000) {
    safetyNote = "Aggressive deficit (>1,000 kcal/day). Extending your target date makes adherence easier.";
  } else if (actualDailyDelta > 700) {
    safetyNote = "Fast surplus (>700 kcal/day). A slower gain reduces excess fat accumulation.";
  }

  return {
    currentWeightKg,
    targetWeightKg,
    targetDate: input.targetDate,
    priority: input.priority,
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
