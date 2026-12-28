import {
  daysBetweenDateKeys,
  GOAL_PRIORITY_META,
  parseDateKey,
  resolveGoalPlanMacroMode,
  resolveGoalPlanStartDateKey,
  shiftDateKey,
  type DailyTargets,
  type DateKey,
  type GoalPlan,
} from "@diana/contracts";

export type GoalPlanProgressStatus = "goal-reached" | "ahead" | "on-track" | "behind" | "off-pace" | "need-data";

export type GoalPlanProgressLabel =
  "Goal Reached" | "Ahead" | "On Track" | "Slightly Behind" | "Off Pace" | "Need Weigh-ins";

export type GoalPlanProgressTone = "success" | "primary" | "warning" | "danger" | "neutral";

export type GoalPlanProgressInput = {
  goalPlan: GoalPlan;
  activeTargets?: DailyTargets;
  latestWeightKg: number | null;
  isWeightStale?: boolean;
  actualWeeklyRateKg: number | null;
  emaLatestKcal: number | null;
  targetKcal: number;
  todayKey: DateKey;
};

export type GoalPlanProgress = {
  status: GoalPlanProgressStatus;
  statusLabel: GoalPlanProgressLabel;
  statusTone: GoalPlanProgressTone;
  progressPct: number | null;
  expectedProgressPct: number | null;
  expectedWeightKg: number | null;
  remainingKg: number | null;
  projectedDateKey: DateKey | null;
  projectedDeltaDays: number | null;
  paceSummary: string;
  macroModeBadge: string;
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const STATUS_META: Readonly<
  Record<GoalPlanProgressStatus, { label: GoalPlanProgressLabel; tone: GoalPlanProgressTone }>
> = {
  "goal-reached": { label: "Goal Reached", tone: "success" },
  ahead: { label: "Ahead", tone: "success" },
  "on-track": { label: "On Track", tone: "primary" },
  behind: { label: "Slightly Behind", tone: "warning" },
  "off-pace": { label: "Off Pace", tone: "danger" },
  "need-data": { label: "Need Weigh-ins", tone: "neutral" },
};

function formatSignedRate(rateKgPerWeek: number): string {
  const rounded = Math.round(rateKgPerWeek * 100) / 100;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${normalized.toFixed(2)}`;
}

function formatShortDate(dateKey: DateKey): string {
  const date = parseDateKey(dateKey);
  const month = SHORT_MONTHS[date.getMonth()] ?? "Jan";
  return `${date.getDate()} ${month}`;
}

function formatMacroModeBadge(goalPlan: GoalPlan, activeTargets?: DailyTargets): string {
  const mode = resolveGoalPlanMacroMode(goalPlan, activeTargets);
  if (mode === "percent" && goalPlan.macroPercents) {
    const { protein, fat, carbs } = goalPlan.macroPercents;
    return `${protein}/${fat}/${carbs}%`;
  }
  if (mode === "custom") {
    return "Custom";
  }
  return GOAL_PRIORITY_META[goalPlan.priority].shortLabel;
}

export function computeGoalPlanProgress(input: GoalPlanProgressInput): GoalPlanProgress {
  const {
    goalPlan,
    activeTargets,
    latestWeightKg,
    isWeightStale = false,
    actualWeeklyRateKg,
    emaLatestKcal,
    targetKcal,
    todayKey,
  } = input;

  const totalDeltaKg = goalPlan.targetWeightKg - goalPlan.currentWeightKg;
  const isMaintenance = Math.abs(totalDeltaKg) < 0.1;
  const isCut = !isMaintenance && totalDeltaKg < 0;

  const planStartDateKey = resolveGoalPlanStartDateKey(goalPlan, todayKey);
  const totalPlanDays = daysBetweenDateKeys(planStartDateKey, goalPlan.targetDate);
  const elapsedRatio =
    totalPlanDays > 0
      ? Math.max(0, Math.min(1, daysBetweenDateKeys(planStartDateKey, todayKey) / totalPlanDays))
      : null;
  const expectedProgressPct = elapsedRatio !== null ? Math.round(elapsedRatio * 100) : null;
  const expectedWeightKg =
    elapsedRatio !== null ? Math.round((goalPlan.currentWeightKg + totalDeltaKg * elapsedRatio) * 10) / 10 : null;

  let progressPct: number | null = null;
  let rawRemainingKg: number | null = null;
  let remainingKg: number | null = null;

  if (latestWeightKg !== null) {
    if (isMaintenance) {
      remainingKg = Math.round(Math.abs(latestWeightKg - goalPlan.targetWeightKg) * 10) / 10;
    } else {
      const movedKg = isCut ? goalPlan.currentWeightKg - latestWeightKg : latestWeightKg - goalPlan.currentWeightKg;
      const goalSpanKg = Math.abs(totalDeltaKg);
      rawRemainingKg = isCut ? latestWeightKg - goalPlan.targetWeightKg : goalPlan.targetWeightKg - latestWeightKg;

      remainingKg = Math.max(0, Math.round(rawRemainingKg * 10) / 10);
      progressPct = Math.max(0, Math.min(100, Math.round((movedKg / goalSpanKg) * 100)));
    }
  }

  let projectedDateKey: DateKey | null = null;
  let projectedDeltaDays: number | null = null;
  let projectedOverOneYear = false;

  if (!isMaintenance && rawRemainingKg !== null && rawRemainingKg > 0 && actualWeeklyRateKg !== null) {
    const movingRightWay = isCut ? actualWeeklyRateKg <= -0.03 : actualWeeklyRateKg >= 0.03;
    if (movingRightWay) {
      const daysToGoal = Math.max(1, Math.round((rawRemainingKg / Math.abs(actualWeeklyRateKg)) * 7));
      if (daysToGoal > 365) {
        projectedOverOneYear = true;
      } else {
        projectedDateKey = shiftDateKey(todayKey, daysToGoal);
        projectedDeltaDays = daysBetweenDateKeys(goalPlan.targetDate, projectedDateKey);
      }
    }
  }

  let status: GoalPlanProgressStatus;

  if (!isWeightStale && !isMaintenance && rawRemainingKg !== null && rawRemainingKg <= 0) {
    status = "goal-reached";
  } else if (isMaintenance) {
    if (actualWeeklyRateKg !== null) {
      const absRate = Math.abs(actualWeeklyRateKg);
      const driftedFromTarget = latestWeightKg !== null && Math.abs(latestWeightKg - goalPlan.targetWeightKg) > 1.5;
      if (absRate <= 0.15 && !driftedFromTarget) {
        status = "on-track";
      } else if (absRate <= 0.35) {
        status = "behind";
      } else {
        status = "off-pace";
      }
    } else if (emaLatestKcal !== null) {
      const absEmaDiff = Math.abs(emaLatestKcal - targetKcal);
      if (absEmaDiff <= 120) {
        status = "on-track";
      } else if (absEmaDiff <= 250) {
        status = "behind";
      } else {
        status = "off-pace";
      }
    } else {
      status = "need-data";
    }
  } else {
    const dir = isCut ? -1 : 1;
    const signedPlanned = goalPlan.weeklyRateKg * dir;

    if (actualWeeklyRateKg !== null) {
      const directedActual = actualWeeklyRateKg * dir;
      if (directedActual < 0.03 || signedPlanned < 0) {
        status = "off-pace";
      } else {
        const directedPlanned = Math.max(0.05, signedPlanned);
        if (directedActual >= directedPlanned * 1.15 && directedActual - directedPlanned >= 0.03) {
          status = "ahead";
        } else if (directedActual >= directedPlanned * 0.75) {
          status = "on-track";
        } else {
          status = "behind";
        }
      }
    } else if (emaLatestKcal !== null) {
      if (signedPlanned < 0) {
        status = "off-pace";
      } else {
        const emaDiff = emaLatestKcal - targetKcal;
        if (isCut) {
          if (emaDiff > 250) {
            status = "off-pace";
          } else if (emaDiff > 100) {
            status = "behind";
          } else if (emaDiff < -150) {
            status = "ahead";
          } else {
            status = "on-track";
          }
        } else {
          if (emaDiff < -250) {
            status = "off-pace";
          } else if (emaDiff < -100) {
            status = "behind";
          } else if (emaDiff > 150) {
            status = "ahead";
          } else {
            status = "on-track";
          }
        }
      }
    } else {
      status = "need-data";
    }

    if (status !== "need-data" && actualWeeklyRateKg !== null) {
      const scheduleLag =
        expectedProgressPct !== null && progressPct !== null ? expectedProgressPct - progressPct : null;
      if ((projectedDeltaDays !== null && projectedDeltaDays > 45) || (scheduleLag !== null && scheduleLag >= 40)) {
        status = "off-pace";
      } else if (
        (projectedDeltaDays !== null && projectedDeltaDays > 14) ||
        (scheduleLag !== null && scheduleLag >= 20)
      ) {
        if (status === "ahead" || status === "on-track") {
          status = "behind";
        }
      }
    }
  }

  let paceSummary: string;
  if (status === "goal-reached") {
    paceSummary =
      actualWeeklyRateKg !== null
        ? `Target weight reached · Actual ${formatSignedRate(actualWeeklyRateKg)} kg/wk`
        : "Target weight reached";
  } else if (actualWeeklyRateKg !== null) {
    const base = `Actual ${formatSignedRate(actualWeeklyRateKg)} kg/wk vs ${formatSignedRate(goalPlan.weeklyRateKg)} plan`;
    if (projectedDateKey !== null && projectedDeltaDays !== null) {
      const deltaLabel =
        projectedDeltaDays === 0
          ? "on schedule"
          : projectedDeltaDays < 0
            ? `${Math.abs(projectedDeltaDays)}d early`
            : `${projectedDeltaDays}d late`;
      paceSummary = `${base} · Est. ${formatShortDate(projectedDateKey)} (${deltaLabel})`;
    } else if (projectedOverOneYear) {
      paceSummary = `${base} · Est. >1 yr`;
    } else {
      paceSummary = base;
    }
  } else if (emaLatestKcal !== null) {
    const diff = Math.round(emaLatestKcal - targetKcal);
    const diffStr = diff === 0 ? "on target" : diff > 0 ? `+${diff} vs target` : `${diff} vs target`;
    paceSummary = `7d avg ${Math.round(emaLatestKcal)} kcal/day (${diffStr}) · Log weigh-ins for pace`;
  } else {
    paceSummary = "Log weigh-ins to track pace";
  }

  const meta = STATUS_META[status];

  return {
    status,
    statusLabel: meta.label,
    statusTone: meta.tone,
    progressPct,
    expectedProgressPct,
    expectedWeightKg,
    remainingKg,
    projectedDateKey,
    projectedDeltaDays,
    paceSummary,
    macroModeBadge: formatMacroModeBadge(goalPlan, activeTargets),
  };
}
