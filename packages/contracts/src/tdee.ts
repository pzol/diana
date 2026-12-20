import { daysBetweenDateKeys } from "./goalPlanner";
import { parseDateKey, roundKcal, shiftDateKey, toDateKey } from "./nutrition";
import {
  DateKeySchema,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "./schemas";

const KCAL_PER_KG_BODY_TISSUE = 7700;
const MIN_TRACKED_DAY_KCAL = 400;
const MIN_SPAN_DAYS = 7;
const MAX_SPAN_DAYS = 30;
const TARGET_SPAN_DAYS = 14;
const MIN_TRACKED_FOOD_DAYS = 4;
const MIN_TDEE_KCAL = 1000;
const MAX_TDEE_KCAL = 6000;

export type TdeeConfidence = "high" | "medium" | "low";

export type DynamicTdeeEstimate =
  | {
      status: "ready";
      estimatedTdeeKcal: number;
      rawTdeeKcal: number;
      isClamped: boolean;
      confidence: TdeeConfidence;
      windowStartDate: DateKey;
      windowEndDate: DateKey;
      spanDays: number;
      trackedFoodDays: number;
      weightPointsInWindow: number;
      avgIntakeKcal: number;
      startTrendKg: number;
      endTrendKg: number;
      trendDeltaKg: number;
      weeklyWeightChangeKg: number;
      /** Negative means calorie deficit (losing weight); positive means surplus (gaining weight). */
      impliedDailyBalanceKcal: number;
      deltaVsFormulaKcal: number | null;
      suggestedTargetKcal: number | null;
      goalPaceWeeklyKg: number | null;
      daysSinceLastWeighIn: number;
    }
  | {
      status: "insufficient-data";
      trackedFoodDays: number;
      requiredFoodDays: number;
      weightSpanDays: number;
      requiredSpanDays: number;
      weightReadingCount: number;
      formulaBaselineKcal: number | null;
      reason: "need-weights" | "need-recent-weight-span" | "need-food-days";
    };

type TrendPoint = {
  date: DateKey;
  scaleKg: number;
  trendKg: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isValidCalendarDateKey(date: string): date is DateKey {
  if (!DateKeySchema.safeParse(date).success) return false;
  return toDateKey(parseDateKey(date as DateKey)) === date;
}

function recordedAtEpoch(iso: string): number {
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : Number.NEGATIVE_INFINITY;
}

/**
 * Computes day-gap-aware 7-day EMA trend weights sorted ascending by calendar date.
 * Filters out invalid calendar dates and future weigh-ins (`> todayKey`), and collapses
 * same-day readings by epoch timestamp (`Date.parse`).
 */
function buildWeightTrendSeries(weightEntries: readonly WeightEntry[], todayKey: DateKey, emaSpan = 7): TrendPoint[] {
  const byDate = new Map<DateKey, WeightEntry>();
  for (const entry of weightEntries) {
    if (!isValidCalendarDateKey(entry.date)) continue;
    if (entry.date > todayKey) continue;
    if (!Number.isFinite(entry.weightKg) || entry.weightKg < 20 || entry.weightKg > 400) continue;
    const prev = byDate.get(entry.date);
    if (!prev || recordedAtEpoch(entry.recordedAt) >= recordedAtEpoch(prev.recordedAt)) {
      byDate.set(entry.date, entry);
    }
  }

  const sorted = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return [];

  const dailyAlpha = 2 / (Math.max(2, Math.floor(emaSpan)) + 1);
  let ema = sorted[0]!.weightKg;
  const points: TrendPoint[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    if (i > 0) {
      const prev = sorted[i - 1]!;
      const gap = Math.max(1, daysBetweenDateKeys(prev.date, cur.date));
      const effectiveAlpha = 1 - Math.pow(1 - dailyAlpha, gap);
      ema = effectiveAlpha * cur.weightKg + (1 - effectiveAlpha) * ema;
    }
    points.push({
      date: cur.date,
      scaleKg: round2(cur.weightKg),
      trendKg: round2(ema),
    });
  }

  return points;
}

/**
 * Aggregates finite eaten (non-planned) calories per calendar day.
 */
function buildDailyEatenKcal(entries: readonly FoodEntry[]): Map<DateKey, number> {
  const map = new Map<DateKey, number>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (!Number.isFinite(entry.kcal) || entry.kcal <= 0) continue;
    map.set(entry.date, (map.get(entry.date) ?? 0) + entry.kcal);
  }
  return map;
}

/**
 * Ordinary least-squares (OLS) linear slope (kg/day) over scale weights in the observation window.
 * Unbiased from day 1 (avoids EMA warmup lag on early cut/bulk data) and minimum-variance under
 * daily scale noise.
 */
function computeWindowSlopeKgPerDay(windowPoints: readonly TrendPoint[], startDate: DateKey): number {
  const n = windowPoints.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  for (const pt of windowPoints) {
    sumX += daysBetweenDateKeys(startDate, pt.date);
    sumY += pt.scaleKg;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let den = 0;
  for (const pt of windowPoints) {
    const dx = daysBetweenDateKeys(startDate, pt.date) - meanX;
    const dy = pt.scaleKg - meanY;
    num += dx * dy;
    den += dx * dx;
  }
  return den > 0 ? num / den : 0;
}

/**
 * Derives desired daily calorie delta from the goal's actual weight & target-date trajectory
 * (rather than subtracting static formula maintenance from `targets.kcal`), preventing any
 * positive feedback loop when the user acts on `suggestedTargetKcal`.
 */
function computeGoalDesiredPace(
  goalPlan: GoalPlan,
  currentWeightKg: number,
  todayKey: DateKey,
): { dailyDeltaKcal: number; weeklyRateKg: number } {
  const daysRemaining = daysBetweenDateKeys(todayKey, goalPlan.targetDate);
  if (daysRemaining <= 0) {
    return { dailyDeltaKcal: 0, weeklyRateKg: 0 };
  }
  const weightDiffKg = goalPlan.targetWeightKg - currentWeightKg;
  const rawWeeklyKg = (weightDiffKg / daysRemaining) * 7;
  // Cap to safe physiological pace (-1.25 kg/wk cut .. +0.75 kg/wk bulk).
  const weeklyRateKg = round2(Math.max(-1.25, Math.min(0.75, rawWeeklyKg)));
  const dailyDeltaKcal = Math.round((weeklyRateKg * KCAL_PER_KG_BODY_TISSUE) / 7);
  return { dailyDeltaKcal, weeklyRateKg };
}

/**
 * Estimates real Total Daily Energy Expenditure (Dynamic TDEE) from actual logged calorie intake
 * and unbiased linear weight-change slope over the observation window:
 *
 *   TDEE = avgDailyIntake - (slopeKgPerDay * 7700)
 *
 * Uses eaten calories in `[windowStartDate, windowEndDate)` (excluding partial/unlogged days < 400 kcal)
 * so morning-to-morning weight change aligns with the intervening full days of eating.
 */
export function computeDynamicTdee(input: {
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  targets?: DailyTargets;
}): DynamicTdeeEstimate {
  const { entries, weightEntries, todayKey, goalPlan } = input;
  const formulaBaselineKcal = goalPlan ? goalPlan.estimatedMaintenanceKcal : null;

  const dailyKcal = buildDailyEatenKcal(entries);
  const trendSeries = buildWeightTrendSeries(weightEntries, todayKey);

  // Count recent tracked food days (last 30 calendar days including today) for calibration progress.
  const recentCutoff = shiftDateKey(todayKey, -(MAX_SPAN_DAYS - 1));
  let recentTrackedFoodDays = 0;
  for (const [date, kcal] of dailyKcal.entries()) {
    if (date >= recentCutoff && date <= todayKey && kcal >= MIN_TRACKED_DAY_KCAL) {
      recentTrackedFoodDays += 1;
    }
  }

  if (trendSeries.length < 2) {
    return {
      status: "insufficient-data",
      trackedFoodDays: recentTrackedFoodDays,
      requiredFoodDays: MIN_TRACKED_FOOD_DAYS,
      weightSpanDays: 0,
      requiredSpanDays: MIN_SPAN_DAYS,
      weightReadingCount: trendSeries.length,
      formulaBaselineKcal,
      reason: "need-weights",
    };
  }

  const endPt = trendSeries[trendSeries.length - 1]!;
  const recentWindowCutoff = shiftDateKey(endPt.date, -MAX_SPAN_DAYS);
  const inMaxWindowPoints = trendSeries.filter((pt) => pt.date >= recentWindowCutoff && pt.date <= endPt.date);
  const recentWeightSpan =
    inMaxWindowPoints.length >= 2 ? daysBetweenDateKeys(inMaxWindowPoints[0]!.date, endPt.date) : 0;

  // Pick the start weight trend point closest to 14 days before endPt within [7, 30] days.
  // On equidistant ties (e.g., 13d vs 15d), prefer the longer span (>= 14d) for higher confidence.
  let bestStart: TrendPoint | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < trendSeries.length - 1; i += 1) {
    const candidate = trendSeries[i]!;
    const span = daysBetweenDateKeys(candidate.date, endPt.date);
    if (span < MIN_SPAN_DAYS || span > MAX_SPAN_DAYS) continue;
    const dist = Math.abs(span - TARGET_SPAN_DAYS);
    if (dist < bestDistance || (dist === bestDistance && bestStart && candidate.date < bestStart.date)) {
      bestDistance = dist;
      bestStart = candidate;
    }
  }

  if (!bestStart) {
    return {
      status: "insufficient-data",
      trackedFoodDays: recentTrackedFoodDays,
      requiredFoodDays: MIN_TRACKED_FOOD_DAYS,
      weightSpanDays: Math.max(0, recentWeightSpan),
      requiredSpanDays: MIN_SPAN_DAYS,
      weightReadingCount: trendSeries.length,
      formulaBaselineKcal,
      reason: "need-recent-weight-span",
    };
  }

  const spanDays = daysBetweenDateKeys(bestStart.date, endPt.date);

  // Collect tracked food days in [bestStart.date, endPt.date) — the full days between the two weigh-ins.
  let trackedFoodDays = 0;
  let totalIntakeKcal = 0;
  for (let offset = 0; offset < spanDays; offset += 1) {
    const day = shiftDateKey(bestStart.date, offset);
    const kcal = dailyKcal.get(day) ?? 0;
    if (kcal >= MIN_TRACKED_DAY_KCAL) {
      trackedFoodDays += 1;
      totalIntakeKcal += kcal;
    }
  }

  if (trackedFoodDays < MIN_TRACKED_FOOD_DAYS) {
    return {
      status: "insufficient-data",
      trackedFoodDays,
      requiredFoodDays: MIN_TRACKED_FOOD_DAYS,
      weightSpanDays: spanDays,
      requiredSpanDays: MIN_SPAN_DAYS,
      weightReadingCount: trendSeries.length,
      formulaBaselineKcal,
      reason: "need-food-days",
    };
  }

  const windowPoints = trendSeries.filter((pt) => pt.date >= bestStart.date && pt.date <= endPt.date);
  const weightPointsInWindow = windowPoints.length;

  const avgIntakeKcal = roundKcal(totalIntakeKcal / trackedFoodDays);
  const slopeKgPerDay = computeWindowSlopeKgPerDay(windowPoints, bestStart.date);
  const trendDeltaKg = round2(slopeKgPerDay * spanDays);
  const weeklyWeightChangeKg = round2(slopeKgPerDay * 7);
  const impliedDailyBalanceKcal = Math.round(slopeKgPerDay * KCAL_PER_KG_BODY_TISSUE);
  const rawTdeeKcal = Math.round(avgIntakeKcal - impliedDailyBalanceKcal);
  const estimatedTdeeKcal = Math.max(MIN_TDEE_KCAL, Math.min(MAX_TDEE_KCAL, rawTdeeKcal));
  const isClamped = estimatedTdeeKcal !== rawTdeeKcal;

  const daysSinceLastWeighIn = Math.max(0, daysBetweenDateKeys(endPt.date, todayKey));
  const loggingDensity = trackedFoodDays / Math.max(1, spanDays);
  let confidence: TdeeConfidence =
    spanDays >= 14 && trackedFoodDays >= 10 && loggingDensity >= 0.5 && weightPointsInWindow >= 7
      ? "high"
      : spanDays >= 10 && trackedFoodDays >= 6 && weightPointsInWindow >= 4
        ? "medium"
        : "low";
  if (daysSinceLastWeighIn > 14) {
    confidence = "low";
  } else if (daysSinceLastWeighIn > 7 && confidence === "high") {
    confidence = "medium";
  }

  const deltaVsFormulaKcal = formulaBaselineKcal !== null ? estimatedTdeeKcal - formulaBaselineKcal : null;

  let suggestedTargetKcal: number | null = null;
  let goalPaceWeeklyKg: number | null = null;
  if (goalPlan) {
    const pace = computeGoalDesiredPace(goalPlan, endPt.trendKg, todayKey);
    goalPaceWeeklyKg = pace.weeklyRateKg;
    suggestedTargetKcal = Math.max(1200, Math.min(MAX_TDEE_KCAL, estimatedTdeeKcal + pace.dailyDeltaKcal));
  }

  return {
    status: "ready",
    estimatedTdeeKcal,
    rawTdeeKcal,
    isClamped,
    confidence,
    windowStartDate: bestStart.date,
    windowEndDate: endPt.date,
    spanDays,
    trackedFoodDays,
    weightPointsInWindow,
    avgIntakeKcal,
    startTrendKg: bestStart.trendKg,
    endTrendKg: endPt.trendKg,
    trendDeltaKg,
    weeklyWeightChangeKg,
    impliedDailyBalanceKcal,
    deltaVsFormulaKcal,
    suggestedTargetKcal,
    goalPaceWeeklyKg,
    daysSinceLastWeighIn,
  };
}
