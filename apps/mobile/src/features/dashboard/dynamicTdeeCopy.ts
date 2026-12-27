import { formatKcal, type DynamicTdeeEstimate, type GoalPlan } from "@diana/contracts";
import { formatSignedKg } from "./formatters";

export type ReadyTdee = Extract<DynamicTdeeEstimate, { status: "ready" }>;

export type EquationTone = "good" | "warn" | "neutral";

export type TdeeEquation = {
  leftLabel: "BURNED" | "AVG ATE";
  leftValue: string;
  rightLabel: "AVG ATE" | "BURNED";
  rightValue: string;
  resultLabel: "DEFICIT" | "SURPLUS" | "EVEN";
  resultValue: string;
  resultSub: string;
  tone: EquationTone;
  isClamped: boolean;
};

export type TdeeTakeaway = {
  headline: string;
  body: string;
  targetChip: string | null;
};

const KCAL_PER_KG = 7700;
const SAFETY_FLOOR_KCAL = 1200;

export function balanceToneFor(
  impliedDailyBalanceKcal: number,
  goalPlan?: GoalPlan,
  goalPaceWeeklyKg?: number | null,
): EquationTone {
  if (Math.abs(impliedDailyBalanceKcal) < 50) return "neutral";

  if (goalPaceWeeklyKg !== null && goalPaceWeeklyKg !== undefined) {
    if (Math.abs(goalPaceWeeklyKg) <= 0.03) return "warn";
    const aligned = goalPaceWeeklyKg > 0 ? impliedDailyBalanceKcal > 0 : impliedDailyBalanceKcal < 0;
    return aligned ? "good" : "warn";
  }

  if (!goalPlan) return "neutral";
  const weightDiff = goalPlan.targetWeightKg - goalPlan.currentWeightKg;
  if (Math.abs(weightDiff) < 0.05) return "warn";
  const isBulkGoal = weightDiff > 0;
  const alignedWithGoal = isBulkGoal ? impliedDailyBalanceKcal > 0 : impliedDailyBalanceKcal < 0;
  return alignedWithGoal ? "good" : "warn";
}

export function buildTdeeEquation(tdee: ReadyTdee, goalPlan?: GoalPlan): TdeeEquation {
  // Use displayed values when clamped so left − right = result always holds visibly.
  const balance = tdee.isClamped ? tdee.avgIntakeKcal - tdee.estimatedTdeeKcal : tdee.impliedDailyBalanceKcal;
  const tone = balanceToneFor(balance, goalPlan, tdee.goalPaceWeeklyKg);
  const paceSub = tdee.isClamped ? "clamped" : `${formatSignedKg(tdee.weeklyWeightChangeKg, 2)}/wk`;

  if (balance <= -50) {
    return {
      leftLabel: "BURNED",
      leftValue: formatKcal(tdee.estimatedTdeeKcal),
      rightLabel: "AVG ATE",
      rightValue: formatKcal(tdee.avgIntakeKcal),
      resultLabel: "DEFICIT",
      resultValue: formatKcal(Math.abs(balance)),
      resultSub: paceSub,
      tone,
      isClamped: tdee.isClamped,
    };
  }

  if (balance >= 50) {
    return {
      leftLabel: "AVG ATE",
      leftValue: formatKcal(tdee.avgIntakeKcal),
      rightLabel: "BURNED",
      rightValue: formatKcal(tdee.estimatedTdeeKcal),
      resultLabel: "SURPLUS",
      resultValue: formatKcal(Math.abs(balance)),
      resultSub: paceSub,
      tone,
      isClamped: tdee.isClamped,
    };
  }

  return {
    leftLabel: "BURNED",
    leftValue: formatKcal(tdee.estimatedTdeeKcal),
    rightLabel: "AVG ATE",
    rightValue: formatKcal(tdee.avgIntakeKcal),
    resultLabel: "EVEN",
    resultValue: "~0",
    resultSub: paceSub,
    tone: "neutral",
    isClamped: tdee.isClamped,
  };
}

export function buildTdeeTakeaway(tdee: ReadyTdee, goalPlan?: GoalPlan): TdeeTakeaway | null {
  if (tdee.deltaVsFormulaKcal === null || !goalPlan) return null;

  const delta = tdee.deltaVsFormulaKcal;
  const burnComparison =
    delta >= 25 ? "more than estimated" : delta <= -25 ? "less than estimated" : "right around the textbook estimate";

  if (tdee.goalPaceWeeklyKg !== null && tdee.suggestedTargetKcal !== null) {
    const goalPace = tdee.goalPaceWeeklyKg;
    const actualPace = tdee.weeklyWeightChangeKg;

    let headline: string;
    if (goalPace < -0.03) {
      if (actualPace > 0.03) headline = "Gaining instead of losing";
      else if (actualPace >= -0.03) headline = "Holding steady (not losing yet)";
      else if (actualPace < goalPace - 0.1) headline = "Losing faster than planned";
      else if (actualPace > goalPace + 0.1) headline = "Losing slower than planned";
      else headline = "Right on pace for your goal";
    } else if (goalPace > 0.03) {
      if (actualPace < -0.03) headline = "Losing instead of gaining";
      else if (actualPace <= 0.03) headline = "Holding steady (not gaining yet)";
      else if (actualPace > goalPace + 0.1) headline = "Gaining faster than planned";
      else if (actualPace < goalPace - 0.1) headline = "Gaining slower than planned";
      else headline = "Right on pace for your goal";
    } else {
      if (Math.abs(actualPace) <= 0.1) headline = "Holding steady at maintenance";
      else if (actualPace < -0.1) headline = "Drifting below maintenance";
      else headline = "Drifting above maintenance";
    }

    const suggested = formatKcal(tdee.suggestedTargetKcal);
    const unclampedTarget = tdee.estimatedTdeeKcal + Math.round((goalPace * KCAL_PER_KG) / 7);
    const hitSafetyFloor = tdee.suggestedTargetKcal <= SAFETY_FLOOR_KCAL && unclampedTarget < SAFETY_FLOOR_KCAL;

    const body = hitSafetyFloor
      ? `Your goal is ${formatSignedKg(goalPace, 2)}/wk, but the suggested target is floored at ${suggested} kcal/day for safety — a gentler pace may be more realistic.`
      : `Your goal is ${formatSignedKg(goalPace, 2)}/wk. Because your body burns ${burnComparison}, aim for ~${suggested} kcal/day to stay on track.`;

    return {
      headline,
      targetChip: `Target ≈ ${suggested} kcal`,
      body,
    };
  }

  return null;
}
