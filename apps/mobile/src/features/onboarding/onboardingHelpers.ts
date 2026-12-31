import {
  computeGoalPlan,
  daysBetweenDateKeys,
  resolveFiberTarget,
  shiftDateKey,
  type ActivityLevel,
  type DateKey,
  type GoalPlan,
  type GoalPriority,
} from "@diana/contracts";

export type OnboardingGoalDirection = "lose" | "maintain" | "gain";

export type OnboardingGoalDraft = {
  direction: OnboardingGoalDirection;
  currentWeightKg: number;
  targetWeightKg: number;
  horizonDays: number;
  /** Preserved targetDate from an existing GoalPlan until the user picks a new timeframe preset. */
  targetDate?: DateKey;
  activityLevel: ActivityLevel;
  priority: GoalPriority;
};

export type OnboardingTargetPreview = {
  plan: GoalPlan;
  fiberTarget: number;
  weeklyPaceLabel: string;
};

export type OnboardingWeightValidation = {
  valid: boolean;
  currentWeightKg: number | null;
  targetWeightKg: number | null;
  currentError?: string;
  targetError?: string;
};

export const DEFAULT_ONBOARDING_WEIGHT_KG = 75;
export const DEFAULT_ONBOARDING_HORIZON_DAYS = 84;
export const DEFAULT_LOSE_DELTA_KG = 4;
export const DEFAULT_GAIN_DELTA_KG = 3;

export const ONBOARDING_HORIZON_PRESETS = [
  { label: "+4w", days: 28 },
  { label: "+8w", days: 56 },
  { label: "+12w", days: 84 },
  { label: "+16w", days: 112 },
  { label: "+6m", days: 180 },
] as const;

export const MIN_ONBOARDING_WEIGHT_KG = 30;
export const MAX_ONBOARDING_WEIGHT_KG = 300;
const MIN_HORIZON_DAYS = 7;
const MAX_HORIZON_DAYS = 365;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function roundWeight(kg: number): number {
  return Math.round(kg * 10) / 10;
}

function clampWeight(kg: number): number {
  if (!Number.isFinite(kg)) return DEFAULT_ONBOARDING_WEIGHT_KG;
  return roundWeight(Math.max(MIN_ONBOARDING_WEIGHT_KG, Math.min(MAX_ONBOARDING_WEIGHT_KG, kg)));
}

export function parseOnboardingDecimal(raw: string): number | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function validateOnboardingWeights(
  direction: OnboardingGoalDirection,
  currentRaw: string,
  targetRaw: string,
): OnboardingWeightValidation {
  const currentWeightKg = parseOnboardingDecimal(currentRaw);
  let currentError: string | undefined;
  if (
    currentWeightKg === null ||
    currentWeightKg < MIN_ONBOARDING_WEIGHT_KG ||
    currentWeightKg > MAX_ONBOARDING_WEIGHT_KG
  ) {
    currentError = `Enter a weight between ${MIN_ONBOARDING_WEIGHT_KG} and ${MAX_ONBOARDING_WEIGHT_KG} kg.`;
  }

  if (direction === "maintain") {
    return {
      valid: !currentError,
      currentWeightKg,
      targetWeightKg: currentWeightKg,
      ...(currentError ? { currentError } : {}),
    };
  }

  const targetWeightKg = parseOnboardingDecimal(targetRaw);
  let targetError: string | undefined;
  if (
    targetWeightKg === null ||
    targetWeightKg < MIN_ONBOARDING_WEIGHT_KG ||
    targetWeightKg > MAX_ONBOARDING_WEIGHT_KG
  ) {
    targetError = `Enter a target between ${MIN_ONBOARDING_WEIGHT_KG} and ${MAX_ONBOARDING_WEIGHT_KG} kg.`;
  } else if (!currentError && currentWeightKg !== null) {
    if (direction === "lose" && targetWeightKg >= currentWeightKg) {
      targetError = "Target weight must be lower than current weight to lose weight.";
    } else if (direction === "gain" && targetWeightKg <= currentWeightKg) {
      targetError = "Target weight must be higher than current weight to gain weight.";
    }
  }

  return {
    valid: !currentError && !targetError,
    currentWeightKg,
    targetWeightKg,
    ...(currentError ? { currentError } : {}),
    ...(targetError ? { targetError } : {}),
  };
}

function resolveExistingHorizonDays(existingPlan: GoalPlan): number {
  const startCandidate =
    existingPlan.startDate ??
    (existingPlan.updatedAt && DATE_KEY_RE.test(existingPlan.updatedAt.slice(0, 10))
      ? existingPlan.updatedAt.slice(0, 10)
      : undefined);

  if (!startCandidate || !DATE_KEY_RE.test(existingPlan.targetDate)) {
    return DEFAULT_ONBOARDING_HORIZON_DAYS;
  }

  const rawDays = daysBetweenDateKeys(startCandidate, existingPlan.targetDate);
  if (!Number.isFinite(rawDays) || rawDays < MIN_HORIZON_DAYS) {
    return DEFAULT_ONBOARDING_HORIZON_DAYS;
  }
  return Math.min(MAX_HORIZON_DAYS, Math.round(rawDays));
}

export function buildOnboardingGoalDraft(existingPlan?: GoalPlan, latestWeightKg?: number): OnboardingGoalDraft {
  const hasLatestWeight = latestWeightKg !== undefined && Number.isFinite(latestWeightKg) && latestWeightKg > 0;

  if (existingPlan) {
    const currentWeightKg = clampWeight(hasLatestWeight ? latestWeightKg : existingPlan.currentWeightKg);
    const targetWeightKg = clampWeight(existingPlan.targetWeightKg);
    const diff = targetWeightKg - currentWeightKg;
    const direction: OnboardingGoalDirection = Math.abs(diff) < 0.2 ? "maintain" : diff < 0 ? "lose" : "gain";

    return {
      direction,
      currentWeightKg,
      targetWeightKg: direction === "maintain" ? currentWeightKg : targetWeightKg,
      horizonDays: resolveExistingHorizonDays(existingPlan),
      ...(DATE_KEY_RE.test(existingPlan.targetDate) ? { targetDate: existingPlan.targetDate } : {}),
      activityLevel: existingPlan.activityLevel ?? "moderate",
      priority: existingPlan.priority ?? "high-protein",
    };
  }

  const baseWeight = clampWeight(hasLatestWeight ? latestWeightKg : DEFAULT_ONBOARDING_WEIGHT_KG);

  return {
    direction: "maintain",
    currentWeightKg: baseWeight,
    targetWeightKg: baseWeight,
    horizonDays: DEFAULT_ONBOARDING_HORIZON_DAYS,
    activityLevel: "moderate",
    priority: "high-protein",
  };
}

export function applyGoalDirectionToDraft(
  draft: OnboardingGoalDraft,
  direction: OnboardingGoalDirection,
): OnboardingGoalDraft {
  const currentWeightKg = clampWeight(draft.currentWeightKg);

  if (direction === "maintain") {
    return {
      ...draft,
      direction,
      currentWeightKg,
      targetWeightKg: currentWeightKg,
    };
  }

  if (direction === "lose") {
    const targetWeightKg =
      draft.targetWeightKg < currentWeightKg - 0.1
        ? clampWeight(draft.targetWeightKg)
        : clampWeight(currentWeightKg - DEFAULT_LOSE_DELTA_KG);

    return {
      ...draft,
      direction,
      currentWeightKg,
      targetWeightKg,
    };
  }

  const targetWeightKg =
    draft.targetWeightKg > currentWeightKg + 0.1
      ? clampWeight(draft.targetWeightKg)
      : clampWeight(currentWeightKg + DEFAULT_GAIN_DELTA_KG);

  return {
    ...draft,
    direction,
    currentWeightKg,
    targetWeightKg,
  };
}

function formatWeeklyPaceLabel(direction: OnboardingGoalDirection, weeklyRateKg: number): string {
  if (direction === "maintain" || Math.abs(weeklyRateKg) < 0.05) {
    return "Maintenance";
  }
  const sign = weeklyRateKg > 0 ? "+" : "-";
  return `${sign}${Math.abs(weeklyRateKg).toFixed(2)} kg/wk`;
}

export function computeOnboardingTargetPreview(
  draft: OnboardingGoalDraft,
  today: DateKey,
  existingPlan?: GoalPlan,
  goalEdited = true,
): OnboardingTargetPreview {
  if (existingPlan && !goalEdited) {
    return {
      plan: existingPlan,
      fiberTarget: resolveFiberTarget(existingPlan.plannedTargets),
      weeklyPaceLabel: formatWeeklyPaceLabel(draft.direction, existingPlan.weeklyRateKg),
    };
  }

  const currentWeightKg = clampWeight(draft.currentWeightKg);
  const targetWeightKg = draft.direction === "maintain" ? currentWeightKg : clampWeight(draft.targetWeightKg);
  const horizonDays = Math.max(
    MIN_HORIZON_DAYS,
    Math.min(
      MAX_HORIZON_DAYS,
      Math.round(Number.isFinite(draft.horizonDays) ? draft.horizonDays : DEFAULT_ONBOARDING_HORIZON_DAYS),
    ),
  );
  const preservedTargetDate =
    draft.targetDate && DATE_KEY_RE.test(draft.targetDate) && daysBetweenDateKeys(today, draft.targetDate) >= 1
      ? draft.targetDate
      : undefined;
  const targetDate = preservedTargetDate ?? shiftDateKey(today, horizonDays);

  const weightsUnchanged =
    existingPlan !== undefined &&
    Math.abs(currentWeightKg - existingPlan.currentWeightKg) < 0.05 &&
    Math.abs(targetWeightKg - existingPlan.targetWeightKg) < 0.05;
  const targetDateUnchanged = existingPlan !== undefined && targetDate === existingPlan.targetDate;
  const startDate = weightsUnchanged && targetDateUnchanged ? (existingPlan.startDate ?? today) : today;

  const computed = computeGoalPlan({
    currentWeightKg,
    targetWeightKg,
    startDate,
    targetDate,
    todayKey: today,
    priority: draft.priority,
    activityLevel: draft.activityLevel,
    macroMode: "preset",
  });

  const preservedFiber = existingPlan?.plannedTargets.fiber;
  const preservedSchedule = existingPlan?.plannedTargets.dayBudgetSchedule;
  const plan: GoalPlan =
    preservedFiber !== undefined || preservedSchedule !== undefined
      ? {
          ...computed,
          plannedTargets: {
            ...computed.plannedTargets,
            ...(preservedFiber !== undefined ? { fiber: preservedFiber } : {}),
            ...(preservedSchedule !== undefined ? { dayBudgetSchedule: preservedSchedule } : {}),
          },
        }
      : computed;

  return {
    plan,
    fiberTarget: resolveFiberTarget(plan.plannedTargets),
    weeklyPaceLabel: formatWeeklyPaceLabel(draft.direction, plan.weeklyRateKg),
  };
}
