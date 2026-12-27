import { computeMacroGramAdherence, computePfcOverallGramCompliancePct, MACRO_COMPLIANCE_BOUNDS } from "./analytics";
import { getTargetsForDate, weekdayIndexFromDateKey } from "./dayBudgets";
import { daysBetweenDateKeys } from "./goalPlanner";
import { formatKcal, roundKcal, roundMacro, shiftDateKey, sumMacros } from "./nutrition";
import {
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type WeightEntry,
} from "./schemas";
import { buildWeightTrendSeries } from "./tdee";

export type CompletedWeekRange = {
  /** Monday of the completed week (also serves as stable week identifier). */
  weekKey: DateKey;
  startDate: DateKey;
  endDate: DateKey;
  /** Ordered 7-day array from Monday (index 0) through Sunday (index 6). */
  dates: DateKey[];
};

/**
 * Returns the Monday–Sunday date range for a completed week relative to `todayKey`.
 * - `weekOffset = 0`: the immediately preceding completed Mon–Sun week.
 * - `weekOffset = 1`: the week before that, etc.
 */
export function getCompletedWeekRange(todayKey: DateKey, weekOffset = 0): CompletedWeekRange {
  const safeOffset = Math.max(0, Math.floor(Number.isFinite(weekOffset) ? weekOffset : 0));
  const todayWeekday = weekdayIndexFromDateKey(todayKey);
  const thisMonday = shiftDateKey(todayKey, -todayWeekday);
  const startDate = shiftDateKey(thisMonday, -7 * (1 + safeOffset));
  const dates: DateKey[] = [];
  for (let i = 0; i < 7; i += 1) {
    dates.push(shiftDateKey(startDate, i));
  }
  const endDate = dates[6]!;
  return {
    weekKey: startDate,
    startDate,
    endDate,
    dates,
  };
}

export type WeeklyReviewDay = {
  dateKey: DateKey;
  eatenKcal: number;
  targetKcal: number;
  flag: DayLogFlag | null;
  isComplete: boolean;
};

export type WeeklyReviewProteinSource = {
  foodId: string;
  name: string;
  totalProteinG: number;
  totalKcal: number;
  entriesCount: number;
};

export type WeeklyReviewBestDay = {
  dateKey: DateKey;
  eatenKcal: number;
  targetKcal: number;
  protein: number;
  compliancePct: number;
};

export type WeeklyReviewSummary = {
  weekKey: DateKey;
  startDate: DateKey;
  endDate: DateKey;
  /** Complete logged days out of 7 (excludes `partial` and `fasting` days). */
  loggedDays: number;
  fastingDays: number;
  partialDays: number;
  /** Complete logged days + fasting days (days included in calorie balance comparison). */
  countedDays: number;
  /** True when all 7 days are complete or fasting (`countedDays === 7`). */
  isFullWeekCounted: boolean;
  /** Total eaten kcal across counted days (complete logged + fasting, excluding unlogged and partial). */
  countedEatenKcal: number;
  /** Sum of per-day shifted calorie targets across counted days. */
  countedBudgetKcal: number;
  /** Full 7-day weekly calorie budget (`sum(getTargetsForDate)` for all 7 days). */
  weeklyBudgetKcal: number;
  /** `countedEatenKcal - countedBudgetKcal` (negative = under budget, positive = over budget). */
  calorieDeltaKcal: number;
  /** Average kcal across complete logged days. */
  avgLoggedKcal: number;
  avgLoggedProtein: number;
  avgLoggedFat: number;
  avgLoggedCarbs: number;
  /** Cumulative gram-percentage of target across complete logged days. */
  proteinPct: number | null;
  fatPct: number | null;
  carbsPct: number | null;
  /** Overall P/F/C gram-adherence percentage (0–100) matching the Macro Compliance engine. */
  overallMacroCompliancePct: number | null;
  /** Complete logged days where protein reached >= 90% of that day's protein target. */
  proteinHitDays: number;
  bestDay: WeeklyReviewBestDay | null;
  /** 7-day EMA weight trend delta across the week (null if insufficient weigh-ins). */
  weightTrendDeltaKg: number | null;
  /** 7-day EMA trend weight at end of week (null if no weigh-ins in the week). */
  endTrendWeightKg: number | null;
  /** Average daily steps across days with recorded step counts in this week. */
  avgSteps: number | null;
  /** Average active calories burned across days with recorded active kcal in this week. */
  avgActiveKcal: number | null;
  /** Total grams of pure alcohol across eaten entries in the reviewed week. */
  totalAlcohol: number;
  /** Number of days in the reviewed week with eaten alcohol > 0 g. */
  alcoholDays: number;
  /** Top 3 foods by total protein grams across the week. */
  topProteinSources: WeeklyReviewProteinSource[];
  /** Concise, adherence-neutral plain-English takeaway for the week. */
  highlight: string;
  days: WeeklyReviewDay[];
};

export type WeeklyReviewInput = {
  entries: readonly FoodEntry[];
  baseTargets: DailyTargets;
  /** Monday DateKey starting the 7-day Mon–Sun week (e.g. from `getCompletedWeekRange`). */
  weekStartDate: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  weightEntries?: readonly WeightEntry[];
  activityEntries?: readonly DailyActivityEntry[];
};

function computeDayCompliancePct(
  actual: { kcal: number; protein: number; fat: number; carbs: number },
  target: DailyTargets,
): number {
  const scores: number[] = [];
  if (target.kcal > 0) {
    scores.push(Math.max(0, 1 - Math.abs(Math.max(0, actual.kcal / target.kcal) - 1)));
  }
  if (target.protein > 0) {
    scores.push(computeMacroGramAdherence("protein", (actual.protein / target.protein) * 100));
  }
  if (target.fat > 0) {
    scores.push(computeMacroGramAdherence("fat", (actual.fat / target.fat) * 100));
  }
  if (target.carbs > 0) {
    scores.push(computeMacroGramAdherence("carbs", (actual.carbs / target.carbs) * 100));
  }
  if (scores.length === 0) return 100;
  const avg = scores.reduce((acc, s) => acc + s, 0) / scores.length;
  return Math.round(avg * 100);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeWeekWeightTrend(
  weightEntries: readonly WeightEntry[],
  startDate: DateKey,
  endDate: DateKey,
): { deltaKg: number | null; endTrendKg: number | null } {
  const points = buildWeightTrendSeries(weightEntries, endDate, 7);
  if (points.length === 0) return { deltaKg: null, endTrendKg: null };

  const inWeekPoints = points.filter((pt) => pt.date >= startDate && pt.date <= endDate);
  if (inWeekPoints.length === 0) {
    return { deltaKg: null, endTrendKg: null };
  }

  const endPt = inWeekPoints[inWeekPoints.length - 1]!;
  // Prefer the latest point before the week started (within 10 days of weekStartDate) for a clean week-over-week delta.
  const priorCutoff = shiftDateKey(startDate, -10);
  let refPt: { date: DateKey; trendKg: number } | null = null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const pt = points[i]!;
    if (pt.date < startDate && pt.date >= priorCutoff) {
      refPt = pt;
      break;
    }
  }
  if (!refPt && inWeekPoints.length >= 2) {
    const firstInWeek = inWeekPoints[0]!;
    if (daysBetweenDateKeys(firstInWeek.date, endPt.date) >= 3) {
      refPt = firstInWeek;
    }
  }

  const deltaKg = refPt ? round2(endPt.trendKg - refPt.trendKg) : null;
  return { deltaKg, endTrendKg: endPt.trendKg };
}

function buildHighlight(input: {
  loggedDays: number;
  fastingDays: number;
  countedDays: number;
  isFullWeekCounted: boolean;
  countedBudgetKcal: number;
  calorieDeltaKcal: number;
  avgLoggedKcal: number;
  avgLoggedProtein: number;
  proteinHitDays: number;
  overallMacroCompliancePct: number | null;
}): string {
  const {
    loggedDays,
    fastingDays,
    countedDays,
    isFullWeekCounted,
    countedBudgetKcal,
    calorieDeltaKcal,
    avgLoggedKcal,
    avgLoggedProtein,
    proteinHitDays,
    overallMacroCompliancePct,
  } = input;

  if (loggedDays === 0) {
    if (fastingDays > 0) {
      return `You recorded ${fastingDays} fasting ${fastingDays === 1 ? "day" : "days"} and no regular meal days this week.`;
    }
    return "No complete days were logged this week.";
  }

  const budgetDiffPct =
    countedBudgetKcal > 0 ? Math.round((Math.abs(calorieDeltaKcal) / countedBudgetKcal) * 100) : null;

  if (budgetDiffPct !== null && budgetDiffPct <= 5 && proteinHitDays >= Math.min(loggedDays, 4) && loggedDays >= 4) {
    const pctText = budgetDiffPct === 0 ? "right on" : `within ${budgetDiffPct}% of`;
    const scopeText = isFullWeekCounted
      ? "your weekly calorie budget"
      : `your budget across ${countedDays} logged days`;
    return `You stayed ${pctText} ${scopeText} and hit your protein target ${proteinHitDays} of ${loggedDays} logged days.`;
  }

  if (proteinHitDays >= Math.max(4, loggedDays - 1) && loggedDays >= 3) {
    return `Consistent protein week — you hit your protein target on ${proteinHitDays} of ${loggedDays} logged days.`;
  }

  if (loggedDays >= 5 && overallMacroCompliancePct !== null && overallMacroCompliancePct >= 85) {
    return `Steady week with ${loggedDays}/7 days logged and ${overallMacroCompliancePct}% macro compliance.`;
  }

  if (loggedDays >= 5) {
    return `Solid logging consistency (${loggedDays}/7 days) averaging ${formatKcal(avgLoggedKcal)} kcal and ${Math.round(avgLoggedProtein)}g protein per day.`;
  }

  return `You logged ${loggedDays} complete ${loggedDays === 1 ? "day" : "days"} averaging ${formatKcal(avgLoggedKcal)} kcal and ${Math.round(avgLoggedProtein)}g protein.`;
}

/**
 * Builds a complete Weekly Review digest for any 7-day Monday–Sunday week.
 * All daily target comparisons use `getTargetsForDate` so day-of-week calorie shifts
 * are respected consistently. Calorie balance compares counted days (complete + fasting)
 * against those same days' budgets so unlogged or partial days never skew the delta.
 */
export function buildWeeklyReviewSummary(input: WeeklyReviewInput): WeeklyReviewSummary {
  const { entries, baseTargets, weekStartDate, dayFlags, weightEntries = [], activityEntries = [] } = input;

  const dates: DateKey[] = [];
  for (let i = 0; i < 7; i += 1) {
    dates.push(shiftDateKey(weekStartDate, i));
  }
  const startDate = dates[0]!;
  const endDate = dates[6]!;
  const dateSet = new Set<DateKey>(dates);

  const groupedByDate = new Map<DateKey, FoodEntry[]>();
  const proteinByFood = new Map<
    string,
    { foodId: string; name: string; totalProteinG: number; totalKcal: number; entriesCount: number }
  >();

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (!dateSet.has(entry.date)) continue;

    const list = groupedByDate.get(entry.date);
    if (list) list.push(entry);
    else groupedByDate.set(entry.date, [entry]);

    if (entry.protein > 0) {
      const foodKey = entry.foodId || entry.name.trim().toLowerCase();
      const acc = proteinByFood.get(foodKey);
      if (acc) {
        acc.totalProteinG += entry.protein;
        acc.totalKcal += entry.kcal;
        acc.entriesCount += 1;
      } else {
        proteinByFood.set(foodKey, {
          foodId: entry.foodId,
          name: entry.name,
          totalProteinG: entry.protein,
          totalKcal: entry.kcal,
          entriesCount: 1,
        });
      }
    }
  }

  let loggedDays = 0;
  let fastingDays = 0;
  let partialDays = 0;
  let countedDays = 0;
  let countedEatenKcal = 0;
  let countedBudgetKcal = 0;
  let weeklyBudgetKcal = 0;

  let sumLoggedKcal = 0;
  let sumLoggedP = 0;
  let sumLoggedF = 0;
  let sumLoggedC = 0;
  let sumTargetP = 0;
  let sumTargetF = 0;
  let sumTargetC = 0;
  let proteinHitDays = 0;
  let bestDay: WeeklyReviewBestDay | null = null;
  let totalAlcoholRaw = 0;
  let alcoholDays = 0;

  const days: WeeklyReviewDay[] = [];

  for (const dateKey of dates) {
    const dayTargets = getTargetsForDate(dateKey, baseTargets);
    weeklyBudgetKcal += dayTargets.kcal;

    const flag = dayFlags?.[dateKey] ?? null;
    const dayEntries = groupedByDate.get(dateKey) ?? [];
    const macros = dayEntries.length > 0 ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };

    const dayAlcohol = macros.alcohol ?? 0;
    if (dayAlcohol > 0) {
      totalAlcoholRaw += dayAlcohol;
      alcoholDays += 1;
    }

    if (flag === "fasting") fastingDays += 1;
    if (flag === "partial") partialDays += 1;

    const isComplete = flag !== "partial" && flag !== "fasting" && dayEntries.length > 0 && macros.kcal > 0;
    const isCounted = isComplete || flag === "fasting";

    if (isCounted) {
      countedDays += 1;
      countedEatenKcal += flag === "fasting" ? 0 : macros.kcal;
      countedBudgetKcal += dayTargets.kcal;
    }

    if (isComplete) {
      loggedDays += 1;
      sumLoggedKcal += macros.kcal;
      sumLoggedP += macros.protein;
      sumLoggedF += macros.fat;
      sumLoggedC += macros.carbs;
      sumTargetP += dayTargets.protein;
      sumTargetF += dayTargets.fat;
      sumTargetC += dayTargets.carbs;

      if (
        dayTargets.protein <= 0 ||
        macros.protein + 1e-9 >= dayTargets.protein * MACRO_COMPLIANCE_BOUNDS.protein.minRatio
      ) {
        proteinHitDays += 1;
      }

      const compliancePct = computeDayCompliancePct(macros, dayTargets);
      if (!bestDay || compliancePct > bestDay.compliancePct) {
        bestDay = {
          dateKey,
          eatenKcal: macros.kcal,
          targetKcal: dayTargets.kcal,
          protein: macros.protein,
          compliancePct,
        };
      }
    }

    days.push({
      dateKey,
      eatenKcal: macros.kcal,
      targetKcal: dayTargets.kcal,
      flag,
      isComplete,
    });
  }

  countedEatenKcal = roundKcal(countedEatenKcal);
  const calorieDeltaKcal = countedEatenKcal - countedBudgetKcal;
  const isFullWeekCounted = countedDays === 7;
  const avgLoggedKcal = loggedDays > 0 ? roundKcal(sumLoggedKcal / loggedDays) : 0;
  const avgLoggedProtein = loggedDays > 0 ? roundMacro(sumLoggedP / loggedDays) : 0;
  const avgLoggedFat = loggedDays > 0 ? roundMacro(sumLoggedF / loggedDays) : 0;
  const avgLoggedCarbs = loggedDays > 0 ? roundMacro(sumLoggedC / loggedDays) : 0;

  const proteinPct = loggedDays > 0 && sumTargetP > 0 ? Math.round((sumLoggedP / sumTargetP) * 100) : null;
  const fatPct = loggedDays > 0 && sumTargetF > 0 ? Math.round((sumLoggedF / sumTargetF) * 100) : null;
  const carbsPct = loggedDays > 0 && sumTargetC > 0 ? Math.round((sumLoggedC / sumTargetC) * 100) : null;

  const overallMacroCompliancePct = computePfcOverallGramCompliancePct(
    {
      protein: { avgPctOfTarget: proteinPct ?? 0, target: sumTargetP },
      fat: { avgPctOfTarget: fatPct ?? 0, target: sumTargetF },
      carbs: { avgPctOfTarget: carbsPct ?? 0, target: sumTargetC },
    },
    loggedDays,
  );

  const { deltaKg: weightTrendDeltaKg, endTrendKg: endTrendWeightKg } = computeWeekWeightTrend(
    weightEntries,
    startDate,
    endDate,
  );

  let stepsSum = 0;
  let stepsDays = 0;
  let activeKcalSum = 0;
  let activeKcalDays = 0;
  for (const act of activityEntries) {
    if (!dateSet.has(act.date)) continue;
    if (typeof act.steps === "number" && Number.isFinite(act.steps) && act.steps > 0) {
      stepsSum += act.steps;
      stepsDays += 1;
    }
    if (typeof act.activeKcal === "number" && Number.isFinite(act.activeKcal) && act.activeKcal > 0) {
      activeKcalSum += act.activeKcal;
      activeKcalDays += 1;
    }
  }
  const avgSteps = stepsDays > 0 ? Math.round(stepsSum / stepsDays) : null;
  const avgActiveKcal = activeKcalDays > 0 ? Math.round(activeKcalSum / activeKcalDays) : null;

  const topProteinSources: WeeklyReviewProteinSource[] = Array.from(proteinByFood.values())
    .map((item) => ({
      foodId: item.foodId,
      name: item.name,
      totalProteinG: Math.round(item.totalProteinG),
      totalKcal: roundKcal(item.totalKcal),
      entriesCount: item.entriesCount,
    }))
    .filter((item) => item.totalProteinG > 0)
    .sort((a, b) => b.totalProteinG - a.totalProteinG || a.name.localeCompare(b.name))
    .slice(0, 3);

  const highlight = buildHighlight({
    loggedDays,
    fastingDays,
    countedDays,
    isFullWeekCounted,
    countedBudgetKcal,
    calorieDeltaKcal,
    avgLoggedKcal,
    avgLoggedProtein,
    proteinHitDays,
    overallMacroCompliancePct,
  });

  return {
    weekKey: startDate,
    startDate,
    endDate,
    loggedDays,
    fastingDays,
    partialDays,
    countedDays,
    isFullWeekCounted,
    countedEatenKcal,
    countedBudgetKcal,
    weeklyBudgetKcal,
    calorieDeltaKcal,
    avgLoggedKcal,
    avgLoggedProtein,
    avgLoggedFat,
    avgLoggedCarbs,
    proteinPct,
    fatPct,
    carbsPct,
    overallMacroCompliancePct,
    proteinHitDays,
    bestDay,
    weightTrendDeltaKg,
    endTrendWeightKg,
    avgSteps,
    avgActiveKcal,
    totalAlcohol: roundMacro(totalAlcoholRaw),
    alcoholDays,
    topProteinSources,
    highlight,
    days,
  };
}
