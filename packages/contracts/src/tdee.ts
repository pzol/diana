import { daysBetweenDateKeys } from "./goalPlanner";
import { parseDateKey, roundKcal, shiftDateKey, toDateKey } from "./nutrition";
import {
  DateKeySchema,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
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
      excludedPartialDays: number;
      fastingDays: number;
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
 * Estimates Dynamic TDEE as of `todayKey` from prepared inputs. `trendSeries` must hold no points
 * after `todayKey`; `dailyKcal` may, since only days up to `todayKey` are read.
 */
function computeDynamicTdeeFromPrepared(input: {
  dailyKcal: ReadonlyMap<DateKey, number>;
  trendSeries: readonly TrendPoint[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
}): DynamicTdeeEstimate {
  const { dailyKcal, trendSeries, todayKey, goalPlan, dayFlags } = input;
  const formulaBaselineKcal = goalPlan ? goalPlan.estimatedMaintenanceKcal : null;

  // Count recent tracked food days (last 30 calendar days including today) for calibration progress.
  // - "partial" days are always excluded (even if >= 400 kcal) so incomplete logs never skew TDEE.
  // - "fasting" days are explicitly included (typically 0 kcal) regardless of the 400 kcal floor.
  let recentTrackedFoodDays = 0;
  for (let offset = -(MAX_SPAN_DAYS - 1); offset <= 0; offset += 1) {
    const day = shiftDateKey(todayKey, offset);
    const flag = dayFlags?.[day];
    if (flag === "partial") continue;
    const kcal = dailyKcal.get(day) ?? 0;
    if (flag === "fasting" || kcal >= MIN_TRACKED_DAY_KCAL) {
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
  let excludedPartialDays = 0;
  let fastingDays = 0;
  let totalIntakeKcal = 0;
  for (let offset = 0; offset < spanDays; offset += 1) {
    const day = shiftDateKey(bestStart.date, offset);
    const flag = dayFlags?.[day];
    if (flag === "partial") {
      excludedPartialDays += 1;
      continue;
    }
    const kcal = dailyKcal.get(day) ?? 0;
    if (flag === "fasting") {
      trackedFoodDays += 1;
      fastingDays += 1;
      totalIntakeKcal += kcal;
    } else if (kcal >= MIN_TRACKED_DAY_KCAL) {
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
    excludedPartialDays,
    fastingDays,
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
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
}): DynamicTdeeEstimate {
  const { entries, weightEntries, todayKey, goalPlan, dayFlags } = input;
  return computeDynamicTdeeFromPrepared({
    dailyKcal: buildDailyEatenKcal(entries),
    trendSeries: buildWeightTrendSeries(weightEntries, todayKey),
    todayKey,
    goalPlan,
    dayFlags,
  });
}

export type DynamicTdeeHistoryPoint = {
  date: DateKey;
  estimatedTdeeKcal: number;
  trendTdeeKcal: number;
  avgIntakeKcal: number;
  impliedDailyBalanceKcal: number;
  confidence: TdeeConfidence;
};

export type DynamicTdeeHistory = {
  points: DynamicTdeeHistoryPoint[];
  latestTdeeKcal: number | null;
  latestTrendKcal: number | null;
  delta7dKcal: number | null;
  minTdeeKcal: number | null;
  maxTdeeKcal: number | null;
  avgTdeeKcal: number | null;
};

/**
 * Evaluates Dynamic TDEE across historical dates up to `todayKey` (capped to `maxDays`)
 * and computes a day-gap-aware 7-day EMA trend line plus 7-day delta.
 */
export function computeDynamicTdeeHistory(input: {
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  targets?: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  maxDays?: number;
  emaSpan?: number;
}): DynamicTdeeHistory {
  const { entries, weightEntries, todayKey, goalPlan, dayFlags } = input;
  const maxDays = Math.max(7, Math.min(365, Math.floor(input.maxDays ?? 180)));
  const emaSpan = Math.max(2, Math.floor(input.emaSpan ?? 7));

  const fullTrendSeries = buildWeightTrendSeries(weightEntries, todayKey);
  if (fullTrendSeries.length < 2) {
    return {
      points: [],
      latestTdeeKcal: null,
      latestTrendKcal: null,
      delta7dKcal: null,
      minTdeeKcal: null,
      maxTdeeKcal: null,
      avgTdeeKcal: null,
    };
  }

  const earliestPossible = shiftDateKey(fullTrendSeries[0]!.date, MIN_SPAN_DAYS);
  const windowFloor = shiftDateKey(todayKey, -(maxDays - 1));
  const startDate = earliestPossible > windowFloor ? earliestPossible : windowFloor;

  if (startDate > todayKey) {
    return {
      points: [],
      latestTdeeKcal: null,
      latestTrendKcal: null,
      delta7dKcal: null,
      minTdeeKcal: null,
      maxTdeeKcal: null,
      avgTdeeKcal: null,
    };
  }

  const totalDays = daysBetweenDateKeys(startDate, todayKey);
  const rawPoints: Omit<DynamicTdeeHistoryPoint, "trendTdeeKcal">[] = [];
  let lastWindowSignature = "";
  const dailyKcal = buildDailyEatenKcal(entries);
  let trendEnd = 0;

  for (let offset = 0; offset <= totalDays; offset += 1) {
    const date = shiftDateKey(startDate, offset);
    // The trend EMA only looks backwards, so the series as of `date` is a prefix of the full series.
    while (trendEnd < fullTrendSeries.length && fullTrendSeries[trendEnd]!.date <= date) trendEnd += 1;
    const est = computeDynamicTdeeFromPrepared({
      dailyKcal,
      trendSeries: fullTrendSeries.slice(0, trendEnd),
      todayKey: date,
      goalPlan,
      dayFlags,
    });
    if (est.status !== "ready") continue;

    // Emit a data point on dates where a weigh-in or logged food day updated the window,
    // or on the final date (`todayKey`), avoiding flat duplicate tail points when no new weigh-ins occurred.
    const sig = `${est.windowStartDate}|${est.windowEndDate}|${est.estimatedTdeeKcal}|${est.avgIntakeKcal}`;
    if (sig === lastWindowSignature && date !== todayKey) continue;
    lastWindowSignature = sig;

    rawPoints.push({
      date,
      estimatedTdeeKcal: est.estimatedTdeeKcal,
      avgIntakeKcal: est.avgIntakeKcal,
      impliedDailyBalanceKcal: est.impliedDailyBalanceKcal,
      confidence: est.confidence,
    });
  }

  if (rawPoints.length === 0) {
    return {
      points: [],
      latestTdeeKcal: null,
      latestTrendKcal: null,
      delta7dKcal: null,
      minTdeeKcal: null,
      maxTdeeKcal: null,
      avgTdeeKcal: null,
    };
  }

  const dailyAlpha = 2 / (emaSpan + 1);
  let ema = rawPoints[0]!.estimatedTdeeKcal;
  let minTdee = Number.POSITIVE_INFINITY;
  let maxTdee = Number.NEGATIVE_INFINITY;
  let sumTdee = 0;

  const points: DynamicTdeeHistoryPoint[] = [];
  for (let i = 0; i < rawPoints.length; i += 1) {
    const cur = rawPoints[i]!;
    if (i > 0) {
      const prev = rawPoints[i - 1]!;
      const gap = Math.max(1, daysBetweenDateKeys(prev.date, cur.date));
      const effectiveAlpha = 1 - Math.pow(1 - dailyAlpha, gap);
      ema = effectiveAlpha * cur.estimatedTdeeKcal + (1 - effectiveAlpha) * ema;
    }
    const trendTdeeKcal = Math.round(ema);
    minTdee = Math.min(minTdee, cur.estimatedTdeeKcal);
    maxTdee = Math.max(maxTdee, cur.estimatedTdeeKcal);
    sumTdee += cur.estimatedTdeeKcal;
    points.push({
      ...cur,
      trendTdeeKcal,
    });
  }

  const latest = points[points.length - 1]!;
  let delta7dKcal: number | null = null;
  if (points.length >= 2) {
    let bestRef: DynamicTdeeHistoryPoint | undefined;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length - 1; i += 1) {
      const pt = points[i]!;
      const daysAgo = daysBetweenDateKeys(pt.date, latest.date);
      if (daysAgo < 3 || daysAgo > 10) continue;
      const dist = Math.abs(daysAgo - 7);
      if (dist < bestDist || (dist === bestDist && bestRef && pt.date > bestRef.date)) {
        bestDist = dist;
        bestRef = pt;
      }
    }
    if (bestRef) {
      delta7dKcal = Math.round(latest.trendTdeeKcal - bestRef.trendTdeeKcal);
    }
  }

  return {
    points,
    latestTdeeKcal: latest.estimatedTdeeKcal,
    latestTrendKcal: latest.trendTdeeKcal,
    delta7dKcal,
    minTdeeKcal: minTdee,
    maxTdeeKcal: maxTdee,
    avgTdeeKcal: Math.round(sumTdee / points.length),
  };
}
