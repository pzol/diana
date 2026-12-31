import { z } from "zod";
import { computeMacroGramAdherence, computePfcOverallGramCompliancePct, MACRO_COMPLIANCE_BOUNDS } from "./analytics";
import { getTargetsForDate, WEEKDAY_SHORT_LABELS, WEEKDAY_TINY_LABELS, weekdayIndexFromDateKey } from "./dayBudgets";
import { daysBetweenDateKeys } from "./goalPlanner";
import {
  aggregateMealNutriScoreInput,
  computeMealNutriScore,
  NUTRI_SCORE_GRADE_RANK,
  type MealNutriScoreResult,
} from "./nutriScore";
import { formatKcal, roundKcal, roundMacro, shiftDateKey, sumMacros } from "./nutrition";
import {
  DateKeySchema,
  DEFAULT_NUTRI_SCORE_SYSTEM,
  NutriScoreGradeSchema,
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type Hour,
  type NutriScoreGrade,
  type NutriScoreSystem,
  type WeightEntry,
} from "./schemas";
import { computeLoggingStreak } from "./streak";
import { buildWeightTrendSeries } from "./tdee";

export type CompletedWeekRange = {
  /** Monday of the completed week (also serves as stable week identifier). */
  weekKey: DateKey;
  startDate: DateKey;
  endDate: DateKey;
  /** Ordered 7-day array from Monday (index 0) through Sunday (index 6). */
  dates: DateKey[];
};

const FIXED_STREAK_MILESTONES = [7, 14, 30, 50, 100, 200, 365, 500, 750, 1000] as const;
const MAX_PERFECT_WEEKS_LOOKBACK = 3000;

/**
 * Returns the highest streak milestone crossed between `streakStart` (exclusive) and `streakEnd` (inclusive).
 * Milestones are `[7, 14, 30, 50, 100, 200, 365, 500, 750, 1000]` and every `+100` above `1000`.
 */
export function getStreakMilestoneCrossed(streakStart: number, streakEnd: number): number | null {
  if (!Number.isFinite(streakStart) || !Number.isFinite(streakEnd)) return null;
  if (streakEnd <= streakStart || streakEnd < 7) return null;

  let highest: number | null = null;
  for (const milestone of FIXED_STREAK_MILESTONES) {
    if (streakStart < milestone && streakEnd >= milestone) {
      highest = milestone;
    }
  }
  if (streakEnd >= 1100) {
    const topHundred = Math.floor(streakEnd / 100) * 100;
    if (topHundred > 1000 && streakStart < topHundred) {
      highest = topHundred;
    }
  }
  return highest;
}

/**
 * Counts consecutive Mon–Sun weeks ending at `weekStartDate` (going backward until the first
 * imperfect week, bounded by the earliest entry/flag date or `MAX_PERFECT_WEEKS_LOOKBACK`)
 * where all 7 days are complete logged or fasting (`countedDays === 7`).
 */
export function countConsecutivePerfectWeeks(
  entries: readonly FoodEntry[],
  dayFlags: Readonly<Record<string, DayLogFlag>> | undefined,
  weekStartDate: DateKey,
): number {
  const positiveEatenDates = new Set<DateKey>();
  let earliestDate: DateKey | null = null;
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.kcal > 0) {
      positiveEatenDates.add(entry.date);
      if (earliestDate === null || entry.date < earliestDate) {
        earliestDate = entry.date;
      }
    }
  }
  if (dayFlags) {
    for (const [dateKey, flag] of Object.entries(dayFlags)) {
      if (flag === "fasting" && (earliestDate === null || dateKey < earliestDate)) {
        earliestDate = dateKey;
      }
    }
  }

  if (earliestDate === null) return 0;

  let consecutive = 0;
  for (let weekIdx = 0; weekIdx < MAX_PERFECT_WEEKS_LOOKBACK; weekIdx += 1) {
    const start = shiftDateKey(weekStartDate, -7 * weekIdx);
    if (start < earliestDate) break;
    let countedDays = 0;
    for (let d = 0; d < 7; d += 1) {
      const dateKey = shiftDateKey(start, d);
      const flag = dayFlags?.[dateKey];
      if (flag === "fasting" || (flag !== "partial" && positiveEatenDates.has(dateKey))) {
        countedDays += 1;
      }
    }
    if (countedDays === 7) {
      consecutive += 1;
    } else {
      break;
    }
  }
  return consecutive;
}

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
  protein: number;
  fat: number;
  carbs: number;
  compliancePct: number | null;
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

export const WeeklyReviewStampIdSchema = z.enum([
  "streak-milestone",
  "perfect-week",
  "on-pace",
  "protein-anchor",
  "clean-week",
  "personal-best",
]);
export type WeeklyReviewStampId = z.infer<typeof WeeklyReviewStampIdSchema>;

export type WeeklyReviewStamp = {
  id: WeeklyReviewStampId;
  label: string;
  detail: string;
  tone: "gold" | "primary" | "success";
};

export const WeeklyReviewFocusKindSchema = z.enum([
  "protein-days",
  "steps-avg",
  "log-all-days",
  "fat-cap-days",
  "nutri-grade-days",
]);
export type WeeklyReviewFocusKind = z.infer<typeof WeeklyReviewFocusKindSchema>;

export type WeeklyReviewFocusOption = {
  kind: WeeklyReviewFocusKind;
  title: string;
  subtitle: string;
  targetValue: number;
  recommended: boolean;
  minGrade?: NutriScoreGrade;
};

export const WeeklyReviewFocusRecordSchema = z.object({
  weekKey: DateKeySchema,
  kind: WeeklyReviewFocusKindSchema,
  targetValue: z.number(),
  title: z.string().min(1),
  lockedAt: z.string().min(1),
  minGrade: NutriScoreGradeSchema.optional(),
});
export type WeeklyReviewFocusRecord = z.infer<typeof WeeklyReviewFocusRecordSchema>;

export type WeeklyReviewFocusResult = {
  focus: WeeklyReviewFocusRecord;
  achieved: boolean;
  actualValue: number;
  summaryText: string;
};

export const WeeklyReviewClaimRecordSchema = z.object({
  weekKey: DateKeySchema,
  claimedAt: z.string().min(1),
  stampIds: z.array(WeeklyReviewStampIdSchema),
});
export type WeeklyReviewClaimRecord = z.infer<typeof WeeklyReviewClaimRecordSchema>;

export type WeeklyReviewFoodDriver = {
  foodId: string;
  name: string;
  totalGrams: number;
  totalKcal: number;
  entriesCount: number;
};

export type WeeklyReviewLever = {
  macro: "protein" | "fat" | "carbs" | "consistency";
  headline: string;
  body: string;
  tip: string;
  weakDayLabels: string[];
  topDrivers?: WeeklyReviewFoodDriver[];
};

export type WeeklyReviewWoWDeltas = {
  macroComplianceDeltaPct: number | null;
  avgProteinDeltaG: number | null;
  avgStepsDelta: number | null;
};

export type WeeklyReviewPersonalBest = {
  kind: "weight-90d-low" | "compliance-8w-high" | "steps-8w-high";
  label: string;
};

export type WeeklyReviewGoalPace = {
  status: "on-pace" | "ahead" | "behind" | "maintaining";
  label: string;
  etaWeeks: number | null;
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
  /** Number of days in the week with recorded steps > 0. */
  stepsDays: number;
  /** Average active calories burned across days with recorded active kcal in this week. */
  avgActiveKcal: number | null;
  /** Total grams of pure alcohol across eaten entries in the reviewed week. */
  totalAlcohol: number;
  /** Number of days in the reviewed week with eaten alcohol > 0 g. */
  alcoholDays: number;
  /** Top 3 foods by total protein grams across the week. */
  topProteinSources: WeeklyReviewProteinSource[];
  /** Top fat-contributing foods when weekly fat exceeds 105% of target. */
  topFatDrivers: WeeklyReviewFoodDriver[];
  /** Concise, adherence-neutral plain-English takeaway for the week. */
  highlight: string;
  days: WeeklyReviewDay[];
  /** Active logging streak at the end of the reviewed week (Sunday). */
  streakAtEnd: number;
  /** Streak change from the day before the week started to the end of the week. */
  streakDelta: number;
  /** Highest streak milestone crossed during the reviewed week, if any. */
  streakMilestone: number | null;
  /** Consecutive perfect 7/7 weeks ending at this week. */
  perfectWeeksStreak: number;
  /** Short punchy hero title for the Weekly Review sheet. */
  headline: string;
  /** Deterministic collectible stamps earned during this week. */
  stamps: WeeklyReviewStamp[];
  /** Week-over-week deltas compared against the immediately preceding week. */
  wowDeltas: WeeklyReviewWoWDeltas;
  /** Personal bests achieved during this week. */
  personalBests: WeeklyReviewPersonalBest[];
  /** Progress vs. active GoalPlan, if provided and weight trend is available. */
  goalPace: WeeklyReviewGoalPace | null;
  /** Single highest-impact coaching lever for next week (when >= 3 days logged). */
  lever: WeeklyReviewLever | null;
  /** Grading result for the focus locked for this week, if any. */
  focusResult: WeeklyReviewFocusResult | null;
  /** Up to 3 tailored, winnable focus options proposed for next week (2 core + Nutri-Score when enabled). */
  suggestedFocuses: WeeklyReviewFocusOption[];
};

export type WeeklyReviewInput = {
  entries: readonly FoodEntry[];
  baseTargets: DailyTargets;
  /** Monday DateKey starting the 7-day Mon–Sun week (e.g. from `getCompletedWeekRange`). */
  weekStartDate: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  weightEntries?: readonly WeightEntry[];
  activityEntries?: readonly DailyActivityEntry[];
  goalPlan?: GoalPlan | null;
  showAlcohol?: boolean;
  lockedFocus?: WeeklyReviewFocusRecord | null;
  nutriScoreSystem?: NutriScoreSystem;
};

type LightweightWeekStats = {
  loggedDays: number;
  avgLoggedProtein: number;
  overallMacroCompliancePct: number | null;
  avgSteps: number | null;
  stepsDays: number;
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

function weekdayShortLabel(dateKey: DateKey): string {
  return WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)] ?? "Day";
}

function computeLightweightWeekStats(
  groupedAllEaten: ReadonlyMap<DateKey, FoodEntry[]>,
  activityByDate: ReadonlyMap<DateKey, DailyActivityEntry>,
  baseTargets: DailyTargets,
  dayFlags: Readonly<Record<string, DayLogFlag>> | undefined,
  weekStartDate: DateKey,
): LightweightWeekStats {
  let loggedDays = 0;
  let sumLoggedP = 0;
  let sumLoggedF = 0;
  let sumLoggedC = 0;
  let sumTargetP = 0;
  let sumTargetF = 0;
  let sumTargetC = 0;
  let stepsSum = 0;
  let stepsDays = 0;

  for (let i = 0; i < 7; i += 1) {
    const dateKey = shiftDateKey(weekStartDate, i);
    const dayTargets = getTargetsForDate(dateKey, baseTargets);
    const flag = dayFlags?.[dateKey] ?? null;
    const dayEntries = groupedAllEaten.get(dateKey) ?? [];
    const macros = dayEntries.length > 0 ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };

    const isComplete = flag !== "partial" && flag !== "fasting" && dayEntries.length > 0 && macros.kcal > 0;

    if (isComplete) {
      loggedDays += 1;
      sumLoggedP += macros.protein;
      sumLoggedF += macros.fat;
      sumLoggedC += macros.carbs;
      sumTargetP += dayTargets.protein;
      sumTargetF += dayTargets.fat;
      sumTargetC += dayTargets.carbs;
    }

    const act = activityByDate.get(dateKey);
    if (act && typeof act.steps === "number" && Number.isFinite(act.steps) && act.steps > 0) {
      stepsSum += act.steps;
      stepsDays += 1;
    }
  }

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

  return {
    loggedDays,
    avgLoggedProtein: loggedDays > 0 ? roundMacro(sumLoggedP / loggedDays) : 0,
    overallMacroCompliancePct,
    avgSteps: stepsDays > 0 ? Math.round(stepsSum / stepsDays) : null,
    stepsDays,
  };
}

function computeWeekWeightTrend(
  weightEntries: readonly WeightEntry[],
  startDate: DateKey,
  endDate: DateKey,
): {
  deltaKg: number | null;
  endTrendKg: number | null;
  is90dLow: boolean;
} {
  const points = buildWeightTrendSeries(weightEntries, endDate, 7);
  if (points.length === 0) return { deltaKg: null, endTrendKg: null, is90dLow: false };

  const inWeekPoints = points.filter((pt) => pt.date >= startDate && pt.date <= endDate);
  if (inWeekPoints.length === 0) {
    return { deltaKg: null, endTrendKg: null, is90dLow: false };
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

  const ninetyDayCutoff = shiftDateKey(endDate, -90);
  const prior90dPoints = points.filter((pt) => pt.date >= ninetyDayCutoff && pt.date < startDate);
  let is90dLow = false;
  if (prior90dPoints.length >= 2) {
    let minPrior = Infinity;
    for (const pt of prior90dPoints) {
      if (pt.trendKg < minPrior) minPrior = pt.trendKg;
    }
    if (endPt.trendKg < minPrior - 1e-6) {
      is90dLow = true;
    }
  }

  const deltaKg = refPt ? round2(endPt.trendKg - refPt.trendKg) : null;
  return { deltaKg, endTrendKg: endPt.trendKg, is90dLow };
}

function computeGoalPace(input: {
  goalPlan: GoalPlan | null | undefined;
  endTrendWeightKg: number | null;
  weightTrendDeltaKg: number | null;
  calorieDeltaKcal: number;
  countedBudgetKcal: number;
  countedDays: number;
}): WeeklyReviewGoalPace | null {
  const { goalPlan, endTrendWeightKg, weightTrendDeltaKg, calorieDeltaKcal, countedBudgetKcal, countedDays } = input;
  if (!goalPlan || endTrendWeightKg === null) return null;

  const totalGoalDiff = goalPlan.targetWeightKg - goalPlan.currentWeightKg;
  if (Math.abs(goalPlan.weeklyRateKg) < 0.05 || Math.abs(totalGoalDiff) < 0.2) {
    if (weightTrendDeltaKg === null) return null;
    if (Math.abs(weightTrendDeltaKg) <= 0.3) {
      return {
        status: "maintaining",
        label: "Maintaining",
        etaWeeks: null,
      };
    }
    return {
      status: "behind",
      label: "Off maintenance pace",
      etaWeeks: null,
    };
  }

  if (weightTrendDeltaKg === null && (countedDays < 4 || countedBudgetKcal <= 0)) {
    return null;
  }

  const isCut = goalPlan.weeklyRateKg < 0;
  const remainingKg = goalPlan.targetWeightKg - endTrendWeightKg;
  let etaWeeks: number | null = null;
  if ((isCut && remainingKg < -0.05) || (!isCut && remainingKg > 0.05)) {
    etaWeeks = Math.max(1, Math.round(Math.abs(remainingKg / goalPlan.weeklyRateKg)));
  } else {
    etaWeeks = 0;
  }

  let status: "on-pace" | "ahead" | "behind";
  if (isCut) {
    if (weightTrendDeltaKg === null) {
      status = calorieDeltaKcal <= countedBudgetKcal * 0.05 ? "on-pace" : "behind";
    } else if (weightTrendDeltaKg <= goalPlan.weeklyRateKg * 1.25) {
      status = "ahead";
    } else if (weightTrendDeltaKg <= goalPlan.weeklyRateKg * 0.5) {
      status = "on-pace";
    } else {
      status = "behind";
    }
  } else {
    if (weightTrendDeltaKg === null) {
      status = calorieDeltaKcal >= -countedBudgetKcal * 0.05 ? "on-pace" : "behind";
    } else if (weightTrendDeltaKg >= goalPlan.weeklyRateKg * 1.25) {
      status = "ahead";
    } else if (weightTrendDeltaKg >= goalPlan.weeklyRateKg * 0.5) {
      status = "on-pace";
    } else {
      status = "behind";
    }
  }

  const etaSuffix = etaWeeks !== null && etaWeeks > 0 ? ` · ETA ~${etaWeeks} wks` : "";
  const statusPrefix = status === "ahead" ? "Ahead of pace" : status === "on-pace" ? "On pace" : "Behind pace";
  return {
    status,
    label: `${statusPrefix}${etaSuffix}`,
    etaWeeks,
  };
}

function buildHeadline(input: {
  streakMilestone: number | null;
  isFullWeekCounted: boolean;
  loggedDays: number;
  overallMacroCompliancePct: number | null;
  goalPace: WeeklyReviewGoalPace | null;
  goalPlan: GoalPlan | null | undefined;
}): string {
  const { streakMilestone, isFullWeekCounted, loggedDays, overallMacroCompliancePct, goalPace, goalPlan } = input;
  const isCut = goalPlan ? goalPlan.targetWeightKg < goalPlan.currentWeightKg - 0.1 : false;

  if (streakMilestone !== null) {
    const milestoneText = `${streakMilestone.toLocaleString("en-US")}-day milestone`;
    if (goalPace && (goalPace.status === "on-pace" || goalPace.status === "ahead")) {
      return isCut ? `On-pace cut & ${milestoneText}` : `On-pace week & ${milestoneText}`;
    }
    if (isFullWeekCounted) {
      return `Perfect 7/7 & ${milestoneText}`;
    }
    return `${streakMilestone.toLocaleString("en-US")}-day streak milestone`;
  }

  if (isFullWeekCounted && overallMacroCompliancePct !== null && overallMacroCompliancePct >= 85) {
    return "Perfect 7/7 week";
  }
  if (isFullWeekCounted) {
    return "Full 7/7 logged week";
  }
  if (goalPace && (goalPace.status === "on-pace" || goalPace.status === "ahead")) {
    return isCut ? "On-pace cut week" : "On-pace progress week";
  }
  if (loggedDays >= 5) {
    return `Steady ${loggedDays}/7 week`;
  }
  if (loggedDays >= 3) {
    return `Solid ${loggedDays}-day week`;
  }
  if (loggedDays > 0) {
    return `Light logging week (${loggedDays}/7)`;
  }
  return "Quiet week";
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

function buildLever(input: {
  loggedDays: number;
  proteinPct: number | null;
  fatPct: number | null;
  carbsPct: number | null;
  avgLoggedProtein: number;
  avgLoggedFat: number;
  avgLoggedCarbs: number;
  avgTargetProtein: number;
  avgTargetFat: number;
  avgTargetCarbs: number;
  completeDayStats: ReadonlyArray<{
    dateKey: DateKey;
    proteinRatio: number;
    fatRatio: number;
    carbsRatio: number;
  }>;
  unloggedDayLabels: string[];
  topProteinSources: readonly WeeklyReviewProteinSource[];
  topFatDrivers: readonly WeeklyReviewFoodDriver[];
}): WeeklyReviewLever | null {
  const {
    loggedDays,
    proteinPct,
    fatPct,
    carbsPct,
    avgLoggedProtein,
    avgLoggedFat,
    avgLoggedCarbs,
    avgTargetProtein,
    avgTargetFat,
    avgTargetCarbs,
    completeDayStats,
    unloggedDayLabels,
    topProteinSources,
    topFatDrivers,
  } = input;

  if (loggedDays < 3) return null;

  type Candidate = { score: number; lever: WeeklyReviewLever };
  const candidates: Candidate[] = [];

  if (proteinPct !== null && proteinPct < 90 && avgTargetProtein > 0) {
    const deficitG = Math.max(1, Math.round(avgTargetProtein - avgLoggedProtein));
    const weakest = [...completeDayStats]
      .sort((a, b) => a.proteinRatio - b.proteinRatio)
      .slice(0, 2)
      .map((d) => weekdayShortLabel(d.dateKey));
    const dayPhrase = weakest.length === 2 ? `${weakest[0]} and ${weakest[1]}` : (weakest[0] ?? "lighter days");
    const topFood = topProteinSources[0];
    const tip = topFood
      ? `Add 1 extra serving of ${topFood.name} (~${Math.max(10, Math.round(topFood.totalProteinG / Math.max(1, topFood.entriesCount)))}g protein) on lighter days to close the gap.`
      : `Anchor your lightest meal with a ~${Math.min(35, Math.max(20, deficitG))}g protein staple to lift weekly compliance.`;
    candidates.push({
      score: 90 - proteinPct + 15,
      lever: {
        macro: "protein",
        headline: `Close the ${deficitG}g/day protein gap`,
        body: `You averaged ${Math.round(avgLoggedProtein)}g protein (−${deficitG}g/day short), with the biggest dips on ${dayPhrase}.`,
        tip,
        weakDayLabels: weakest,
      },
    });
  }

  if (fatPct !== null && fatPct > 105 && avgTargetFat > 0) {
    const surplusG = Math.max(1, Math.round(avgLoggedFat - avgTargetFat));
    const highest = [...completeDayStats]
      .sort((a, b) => b.fatRatio - a.fatRatio)
      .slice(0, 2)
      .map((d) => weekdayShortLabel(d.dateKey));
    const dayPhrase = highest.length === 2 ? `${highest[0]} and ${highest[1]}` : (highest[0] ?? "heavier days");
    const topDriver = topFatDrivers[0];
    const tip = topDriver
      ? `Trimming portions of ${topDriver.name} (${topDriver.totalGrams}g fat this week) brings fat back inside target.`
      : `Swap one high-fat side or cooking oil pour on ${dayPhrase} to save ~${surplusG}g fat/day.`;
    candidates.push({
      score: fatPct - 105,
      lever: {
        macro: "fat",
        headline: `Trim fat by ~${surplusG}g/day`,
        body: `Fat averaged ${Math.round(avgLoggedFat)}g/day (+${surplusG}g over target), peaking on ${dayPhrase}.`,
        tip,
        weakDayLabels: highest,
        ...(topFatDrivers.length > 0 ? { topDrivers: [...topFatDrivers] } : {}),
      },
    });
  }

  if (carbsPct !== null && (carbsPct > 112 || carbsPct < 80) && avgTargetCarbs > 0) {
    const isOver = carbsPct > 112;
    const diffG = Math.max(1, Math.round(Math.abs(avgLoggedCarbs - avgTargetCarbs)));
    const sorted = [...completeDayStats]
      .sort((a, b) => (isOver ? b.carbsRatio - a.carbsRatio : a.carbsRatio - b.carbsRatio))
      .slice(0, 2)
      .map((d) => weekdayShortLabel(d.dateKey));
    const dayPhrase = sorted.length === 2 ? `${sorted[0]} and ${sorted[1]}` : (sorted[0] ?? "key days");
    candidates.push({
      score: isOver ? carbsPct - 110 : 80 - carbsPct,
      lever: {
        macro: "carbs",
        headline: isOver ? `Ease carbs by ~${diffG}g/day` : `Add ~${diffG}g/day carbs for steady energy`,
        body: isOver
          ? `Carbs averaged ${Math.round(avgLoggedCarbs)}g/day (+${diffG}g over target), highest on ${dayPhrase}.`
          : `Carbs averaged ${Math.round(avgLoggedCarbs)}g/day (−${diffG}g under target), lowest on ${dayPhrase}.`,
        tip: isOver
          ? `Scale back one starchy side on ${dayPhrase} to keep calories and carbs aligned.`
          : `Add a simple carb side around training or lunch on ${dayPhrase}.`,
        weakDayLabels: sorted,
      },
    });
  }

  if (loggedDays < 5 && unloggedDayLabels.length > 0) {
    const weakDays = unloggedDayLabels.slice(0, 2);
    candidates.push({
      score: (7 - loggedDays) * 8,
      lever: {
        macro: "consistency",
        headline: `Close the ${7 - loggedDays} unlogged-day gap`,
        body: `You logged ${loggedDays}/7 complete days this week, with gaps on ${weakDays.join(" and ")}.`,
        tip: "Quick-repeating yesterday's breakfast keeps logging friction low on busy days.",
        weakDayLabels: weakDays,
      },
    });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]!.lever;
}

function isProteinHit(protein: number, targetProtein: number): boolean {
  return targetProtein <= 0 || protein + 1e-9 >= targetProtein * MACRO_COMPLIANCE_BOUNDS.protein.minRatio;
}

function isFatCapHit(fat: number, targetFat: number): boolean {
  return targetFat <= 0 || fat <= targetFat * 1.05 + 1e-9;
}

export const DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE: NutriScoreGrade = "B";

function resolveGradingNutriSystem(system: NutriScoreSystem): Exclude<NutriScoreSystem, "off"> {
  return system === "off" ? DEFAULT_NUTRI_SCORE_SYSTEM : system;
}

function formatNutriMinGradeLabel(minGrade: NutriScoreGrade): string {
  return minGrade === "A" ? "A" : `${minGrade}+`;
}

function gradeMeetsMin(grade: NutriScoreGrade, minGrade: NutriScoreGrade): boolean {
  return NUTRI_SCORE_GRADE_RANK[grade] >= NUTRI_SCORE_GRADE_RANK[minGrade];
}

function isNutriGradeHit(
  dayEntries: readonly FoodEntry[],
  minGrade: NutriScoreGrade,
  system: Exclude<NutriScoreSystem, "off">,
): boolean {
  const result = computeMealNutriScore(aggregateMealNutriScoreInput(dayEntries), system);
  if (!result) return false;
  return gradeMeetsMin(result.grade, minGrade);
}

function gradeFocus(input: {
  lockedFocus: WeeklyReviewFocusRecord | null | undefined;
  proteinHitDays: number;
  avgSteps: number | null;
  stepsDays: number;
  countedDays: number;
  fatCapHitDays: number;
  nutriGradeHitDays: number;
}): WeeklyReviewFocusResult | null {
  const { lockedFocus, proteinHitDays, avgSteps, stepsDays, countedDays, fatCapHitDays, nutriGradeHitDays } = input;
  if (!lockedFocus) return null;

  switch (lockedFocus.kind) {
    case "protein-days": {
      const actualValue = proteinHitDays;
      const achieved = actualValue >= lockedFocus.targetValue;
      return {
        focus: lockedFocus,
        achieved,
        actualValue,
        summaryText: achieved
          ? `Hit ≥90% protein on ${actualValue}/7 days`
          : `Focus: ${actualValue}/${lockedFocus.targetValue} protein days`,
      };
    }
    case "steps-avg": {
      const actualValue = avgSteps ?? 0;
      const achieved = avgSteps !== null && stepsDays >= 4 && avgSteps >= lockedFocus.targetValue;
      return {
        focus: lockedFocus,
        achieved,
        actualValue,
        summaryText: achieved
          ? `Averaged ${actualValue.toLocaleString("en-US")} steps/day`
          : `Focus: ${actualValue.toLocaleString("en-US")} / ${lockedFocus.targetValue.toLocaleString("en-US")} steps`,
      };
    }
    case "log-all-days": {
      const actualValue = countedDays;
      const achieved = actualValue >= lockedFocus.targetValue;
      return {
        focus: lockedFocus,
        achieved,
        actualValue,
        summaryText: achieved
          ? `Logged ${actualValue}/7 days`
          : `Focus: ${actualValue}/${lockedFocus.targetValue} days logged`,
      };
    }
    case "fat-cap-days": {
      const actualValue = fatCapHitDays;
      const achieved = actualValue >= lockedFocus.targetValue;
      return {
        focus: lockedFocus,
        achieved,
        actualValue,
        summaryText: achieved
          ? `Kept fat ≤105% on ${actualValue} days`
          : `Focus: ${actualValue}/${lockedFocus.targetValue} fat-cap days`,
      };
    }
    case "nutri-grade-days": {
      const minGrade = lockedFocus.minGrade ?? DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE;
      const gradeLabel = formatNutriMinGradeLabel(minGrade);
      const actualValue = nutriGradeHitDays;
      const achieved = actualValue >= lockedFocus.targetValue;
      return {
        focus: lockedFocus,
        achieved,
        actualValue,
        summaryText: achieved
          ? `Hit Nutri-Score ${gradeLabel} on ${actualValue}/7 days`
          : `Focus: ${actualValue}/${lockedFocus.targetValue} ${gradeLabel} days`,
      };
    }
  }
}

function buildSuggestedFocuses(input: {
  proteinPct: number | null;
  proteinHitDays: number;
  fatPct: number | null;
  fatCapHitDays: number;
  countedDays: number;
  avgSteps: number | null;
  nutriScoreSystem: NutriScoreSystem;
  nutriBHitDays: number;
}): WeeklyReviewFocusOption[] {
  const { proteinPct, proteinHitDays, fatPct, fatCapHitDays, countedDays, avgSteps, nutriScoreSystem, nutriBHitDays } =
    input;
  const options: WeeklyReviewFocusOption[] = [];
  const seen = new Set<WeeklyReviewFocusKind>();

  const pushOption = (opt: Omit<WeeklyReviewFocusOption, "recommended">) => {
    if (seen.has(opt.kind)) return;
    seen.add(opt.kind);
    options.push({ ...opt, recommended: false });
  };

  if ((proteinPct !== null && proteinPct < 90) || proteinHitDays < 5) {
    const target = Math.max(4, Math.min(6, proteinHitDays + 1));
    pushOption({
      kind: "protein-days",
      title: `Hit ≥90% protein on ${target}+ days`,
      subtitle: `Up from ${proteinHitDays} ${proteinHitDays === 1 ? "day" : "days"} this week`,
      targetValue: target,
    });
  }

  if (fatPct !== null && fatPct > 105) {
    const target = Math.max(4, Math.min(6, fatCapHitDays + 1));
    pushOption({
      kind: "fat-cap-days",
      title: `Keep fat ≤105% on ${target}+ days`,
      subtitle: `You averaged ${fatPct}% of your fat target`,
      targetValue: target,
    });
  }

  if (countedDays < 7) {
    const target = Math.min(7, Math.max(5, countedDays + 1));
    pushOption({
      kind: "log-all-days",
      title: target === 7 ? "Log all 7 days" : `Log ${target}+ complete days`,
      subtitle: `Up from ${countedDays}/7 days this week`,
      targetValue: target,
    });
  }

  if (avgSteps === null || avgSteps < 18000) {
    const stepsTarget =
      avgSteps !== null ? Math.min(20000, Math.max(4000, Math.ceil((avgSteps + 500) / 500) * 500)) : 6000;
    pushOption({
      kind: "steps-avg",
      title: `Average ${stepsTarget.toLocaleString("en-US")}+ steps / day`,
      subtitle:
        avgSteps !== null ? `Up from ${avgSteps.toLocaleString("en-US")} steps/day` : "Build a steady daily step floor",
      targetValue: stepsTarget,
    });
  }

  // Fallbacks so we always return 2 options
  pushOption({
    kind: "protein-days",
    title: "Hit ≥90% protein on 5+ days",
    subtitle: "Keep your protein anchor locked in",
    targetValue: 5,
  });
  pushOption({
    kind: "log-all-days",
    title: "Log all 7 days",
    subtitle: "Keep your 7/7 consistency streak rolling",
    targetValue: 7,
  });

  const selected = options.slice(0, 2);
  if (selected[0]) selected[0].recommended = true;

  if (nutriScoreSystem !== "off") {
    const target = Math.max(4, Math.min(6, nutriBHitDays + 1));
    const subtitle =
      nutriBHitDays === 0
        ? "Aim for daily grade B or better"
        : nutriBHitDays < target
          ? `Up from ${nutriBHitDays} ${nutriBHitDays === 1 ? "day" : "days"} this week`
          : `Keep your ${nutriBHitDays}/7 B+ streak going`;
    selected.push({
      kind: "nutri-grade-days",
      title: `Hit Nutri-Score B+ on ${target}+ days`,
      subtitle,
      targetValue: target,
      recommended: false,
      minGrade: "B",
    });
  }

  return selected;
}

/**
 * Builds a complete Weekly Review digest for any 7-day Monday–Sunday week.
 * All daily target comparisons use `getTargetsForDate` so day-of-week calorie shifts
 * are respected consistently. Calorie balance compares counted days (complete + fasting)
 * against those same days' budgets so unlogged or partial days never skew the delta.
 */
export function buildWeeklyReviewSummary(input: WeeklyReviewInput): WeeklyReviewSummary {
  const {
    entries,
    baseTargets,
    weekStartDate,
    dayFlags,
    weightEntries = [],
    activityEntries = [],
    goalPlan = null,
    showAlcohol = true,
    lockedFocus = null,
    nutriScoreSystem = DEFAULT_NUTRI_SCORE_SYSTEM,
  } = input;

  const effectiveGradingNutriSystem = resolveGradingNutriSystem(nutriScoreSystem);
  const lockedMinGrade: NutriScoreGrade = lockedFocus?.minGrade ?? DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE;

  const dates: DateKey[] = [];
  for (let i = 0; i < 7; i += 1) {
    dates.push(shiftDateKey(weekStartDate, i));
  }
  const startDate = dates[0]!;
  const endDate = dates[6]!;
  const dateSet = new Set<DateKey>(dates);

  const groupedAllEaten = new Map<DateKey, FoodEntry[]>();
  const proteinByFood = new Map<
    string,
    { foodId: string; name: string; totalProteinG: number; totalKcal: number; entriesCount: number }
  >();
  const fatByFood = new Map<
    string,
    { foodId: string; name: string; totalFatG: number; totalKcal: number; entriesCount: number }
  >();

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    const allList = groupedAllEaten.get(entry.date);
    if (allList) allList.push(entry);
    else groupedAllEaten.set(entry.date, [entry]);

    if (!dateSet.has(entry.date)) continue;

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

    if (entry.fat > 0) {
      const foodKey = entry.foodId || entry.name.trim().toLowerCase();
      const acc = fatByFood.get(foodKey);
      if (acc) {
        acc.totalFatG += entry.fat;
        acc.totalKcal += entry.kcal;
        acc.entriesCount += 1;
      } else {
        fatByFood.set(foodKey, {
          foodId: entry.foodId,
          name: entry.name,
          totalFatG: entry.fat,
          totalKcal: entry.kcal,
          entriesCount: 1,
        });
      }
    }
  }

  const activityByDate = new Map<DateKey, DailyActivityEntry>();
  for (const act of activityEntries) {
    activityByDate.set(act.date, act);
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
  let fatCapHitDays = 0;
  let nutriBHitDays = 0;
  let lockedNutriHitDays = 0;
  let bestDay: WeeklyReviewBestDay | null = null;
  let totalAlcoholRaw = 0;
  let alcoholDays = 0;

  const days: WeeklyReviewDay[] = [];
  const completeDayStats: Array<{
    dateKey: DateKey;
    proteinRatio: number;
    fatRatio: number;
    carbsRatio: number;
  }> = [];
  const unloggedDayLabels: string[] = [];

  for (const dateKey of dates) {
    const dayTargets = getTargetsForDate(dateKey, baseTargets);
    weeklyBudgetKcal += dayTargets.kcal;

    const flag = dayFlags?.[dateKey] ?? null;
    const dayEntries = groupedAllEaten.get(dateKey) ?? [];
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
    } else {
      unloggedDayLabels.push(weekdayShortLabel(dateKey));
    }

    let dayCompliancePct: number | null = null;
    if (isComplete) {
      loggedDays += 1;
      sumLoggedKcal += macros.kcal;
      sumLoggedP += macros.protein;
      sumLoggedF += macros.fat;
      sumLoggedC += macros.carbs;
      sumTargetP += dayTargets.protein;
      sumTargetF += dayTargets.fat;
      sumTargetC += dayTargets.carbs;

      if (isProteinHit(macros.protein, dayTargets.protein)) {
        proteinHitDays += 1;
      }

      if (isFatCapHit(macros.fat, dayTargets.fat)) {
        fatCapHitDays += 1;
      }

      if (nutriScoreSystem !== "off" && isNutriGradeHit(dayEntries, "B", nutriScoreSystem)) {
        nutriBHitDays += 1;
      }

      if (
        lockedFocus?.kind === "nutri-grade-days" &&
        isNutriGradeHit(dayEntries, lockedMinGrade, effectiveGradingNutriSystem)
      ) {
        lockedNutriHitDays += 1;
      }

      completeDayStats.push({
        dateKey,
        proteinRatio: dayTargets.protein > 0 ? macros.protein / dayTargets.protein : 1,
        fatRatio: dayTargets.fat > 0 ? macros.fat / dayTargets.fat : 1,
        carbsRatio: dayTargets.carbs > 0 ? macros.carbs / dayTargets.carbs : 1,
      });

      dayCompliancePct = computeDayCompliancePct(macros, dayTargets);
      if (!bestDay || dayCompliancePct > bestDay.compliancePct) {
        bestDay = {
          dateKey,
          eatenKcal: macros.kcal,
          targetKcal: dayTargets.kcal,
          protein: macros.protein,
          compliancePct: dayCompliancePct,
        };
      }
    }

    days.push({
      dateKey,
      eatenKcal: macros.kcal,
      targetKcal: dayTargets.kcal,
      protein: roundMacro(macros.protein),
      fat: roundMacro(macros.fat),
      carbs: roundMacro(macros.carbs),
      compliancePct: dayCompliancePct,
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

  const avgTargetProtein = loggedDays > 0 ? sumTargetP / loggedDays : baseTargets.protein;
  const avgTargetFat = loggedDays > 0 ? sumTargetF / loggedDays : baseTargets.fat;
  const avgTargetCarbs = loggedDays > 0 ? sumTargetC / loggedDays : baseTargets.carbs;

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

  const {
    deltaKg: weightTrendDeltaKg,
    endTrendKg: endTrendWeightKg,
    is90dLow,
  } = computeWeekWeightTrend(weightEntries, startDate, endDate);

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

  const topFatDrivers: WeeklyReviewFoodDriver[] = Array.from(fatByFood.values())
    .map((item) => ({
      foodId: item.foodId,
      name: item.name,
      totalGrams: Math.round(item.totalFatG),
      totalKcal: roundKcal(item.totalKcal),
      entriesCount: item.entriesCount,
    }))
    .filter((item) => item.totalGrams > 0)
    .sort((a, b) => b.totalGrams - a.totalGrams || a.name.localeCompare(b.name))
    .slice(0, 2);

  // Streak metrics — for completed historical dates, a pending day (neither logged nor flagged) breaks the streak.
  const streakBeforeSummary = computeLoggingStreak(entries, dayFlags, shiftDateKey(startDate, -1));
  const streakBefore = streakBeforeSummary.todayStatus === "pending" ? 0 : streakBeforeSummary.currentStreak;
  const streakAtEndSummary = computeLoggingStreak(entries, dayFlags, endDate);
  const streakAtEnd = streakAtEndSummary.todayStatus === "pending" ? 0 : streakAtEndSummary.currentStreak;
  const streakDelta = streakAtEnd - streakBefore;
  const streakMilestone = getStreakMilestoneCrossed(streakBefore, streakAtEnd);
  const perfectWeeksStreak = countConsecutivePerfectWeeks(entries, dayFlags, weekStartDate);

  // Prior 8 weeks lightweight stats for WoW deltas & personal bests (zero recursion)
  const priorWeeks: LightweightWeekStats[] = [];
  for (let w = 1; w <= 8; w += 1) {
    priorWeeks.push(
      computeLightweightWeekStats(
        groupedAllEaten,
        activityByDate,
        baseTargets,
        dayFlags,
        shiftDateKey(weekStartDate, -7 * w),
      ),
    );
  }
  const prevWeek = priorWeeks[0]!;

  const wowDeltas: WeeklyReviewWoWDeltas = {
    macroComplianceDeltaPct:
      overallMacroCompliancePct !== null && prevWeek.overallMacroCompliancePct !== null
        ? overallMacroCompliancePct - prevWeek.overallMacroCompliancePct
        : null,
    avgProteinDeltaG:
      loggedDays > 0 && prevWeek.loggedDays > 0 ? roundMacro(avgLoggedProtein - prevWeek.avgLoggedProtein) : null,
    avgStepsDelta: avgSteps !== null && prevWeek.avgSteps !== null ? avgSteps - prevWeek.avgSteps : null,
  };

  // Personal bests
  const personalBests: WeeklyReviewPersonalBest[] = [];
  const isCutGoal = goalPlan ? goalPlan.targetWeightKg < goalPlan.currentWeightKg - 0.1 : false;
  const isWeightDroppingWithoutPlan = !goalPlan && weightTrendDeltaKg !== null && weightTrendDeltaKg < 0;
  if (is90dLow && (isCutGoal || isWeightDroppingWithoutPlan)) {
    personalBests.push({ kind: "weight-90d-low", label: "90D Low" });
  }

  const priorComplianceWeeks = priorWeeks.filter((w) => w.loggedDays >= 3 && w.overallMacroCompliancePct !== null);
  if (loggedDays >= 3 && overallMacroCompliancePct !== null && priorComplianceWeeks.length >= 8) {
    const maxPriorCompliance = Math.max(...priorComplianceWeeks.map((w) => w.overallMacroCompliancePct!));
    if (overallMacroCompliancePct > maxPriorCompliance) {
      personalBests.push({ kind: "compliance-8w-high", label: "8W Best Macros" });
    }
  }

  const priorStepsWeeks = priorWeeks.filter((w) => w.stepsDays >= 4 && w.avgSteps !== null);
  if (stepsDays >= 4 && avgSteps !== null && priorStepsWeeks.length >= 8) {
    const maxPriorSteps = Math.max(...priorStepsWeeks.map((w) => w.avgSteps!));
    if (avgSteps > maxPriorSteps) {
      personalBests.push({ kind: "steps-8w-high", label: "8W Best Steps" });
    }
  }

  // Goal pace
  const goalPace = computeGoalPace({
    goalPlan,
    endTrendWeightKg,
    weightTrendDeltaKg,
    calorieDeltaKcal,
    countedBudgetKcal,
    countedDays,
  });

  // Deterministic stamps
  const totalAlcohol = roundMacro(totalAlcoholRaw);
  const stamps: WeeklyReviewStamp[] = [];
  if (streakMilestone !== null) {
    const formatted = streakMilestone.toLocaleString("en-US");
    stamps.push({
      id: "streak-milestone",
      label: `${formatted}d Streak`,
      detail: `Crossed ${formatted}-day logging milestone`,
      tone: "gold",
    });
  }
  if (isFullWeekCounted) {
    stamps.push({
      id: "perfect-week",
      label: "7/7 Perfect",
      detail: "All 7 days logged or fasted",
      tone: "primary",
    });
  }
  const hasEnoughBudgetData = countedDays >= 4 && countedBudgetKcal > 0;
  const budgetDiffPct = hasEnoughBudgetData ? Math.round((Math.abs(calorieDeltaKcal) / countedBudgetKcal) * 100) : null;
  const isCalorieOnPace = hasEnoughBudgetData && budgetDiffPct !== null && budgetDiffPct <= 5;
  const isWeightOnPace =
    hasEnoughBudgetData &&
    goalPace !== null &&
    (goalPace.status === "on-pace" || goalPace.status === "ahead" || goalPace.status === "maintaining");
  if (isCalorieOnPace || isWeightOnPace) {
    stamps.push({
      id: "on-pace",
      label: "On-Pace",
      detail: isWeightOnPace ? goalPace.label : "Calorie balance within ±5% of budget",
      tone: "success",
    });
  }
  if (proteinHitDays >= 5) {
    stamps.push({
      id: "protein-anchor",
      label: "Protein Anchor",
      detail: `Hit ≥90% protein on ${proteinHitDays}/7 days`,
      tone: "primary",
    });
  }
  if (showAlcohol && isFullWeekCounted && totalAlcohol === 0) {
    stamps.push({
      id: "clean-week",
      label: "Clean Week",
      detail: "0 g alcohol across the week",
      tone: "success",
    });
  }
  if (personalBests.length > 0) {
    stamps.push({
      id: "personal-best",
      label: "Personal Best",
      detail: personalBests[0]!.label,
      tone: "gold",
    });
  }

  const headline = buildHeadline({
    streakMilestone,
    isFullWeekCounted,
    loggedDays,
    overallMacroCompliancePct,
    goalPace,
    goalPlan,
  });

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

  const lever = buildLever({
    loggedDays,
    proteinPct,
    fatPct,
    carbsPct,
    avgLoggedProtein,
    avgLoggedFat,
    avgLoggedCarbs,
    avgTargetProtein,
    avgTargetFat,
    avgTargetCarbs,
    completeDayStats,
    unloggedDayLabels,
    topProteinSources,
    topFatDrivers,
  });

  const focusResult = gradeFocus({
    lockedFocus,
    proteinHitDays,
    avgSteps,
    stepsDays,
    countedDays,
    fatCapHitDays,
    nutriGradeHitDays: lockedNutriHitDays,
  });

  const suggestedFocuses = buildSuggestedFocuses({
    proteinPct,
    proteinHitDays,
    fatPct,
    fatCapHitDays,
    countedDays,
    avgSteps,
    nutriScoreSystem,
    nutriBHitDays,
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
    stepsDays,
    avgActiveKcal,
    totalAlcohol,
    alcoholDays,
    topProteinSources,
    topFatDrivers: fatPct !== null && fatPct > 105 ? topFatDrivers : [],
    highlight,
    days,
    streakAtEnd,
    streakDelta,
    streakMilestone,
    perfectWeeksStreak,
    headline,
    stamps,
    wowDeltas,
    personalBests,
    goalPace,
    lever,
    focusResult,
    suggestedFocuses,
  };
}

export type CurrentWeekFocusProgressInput = {
  focus: WeeklyReviewFocusRecord;
  todayKey: DateKey;
  entries: readonly FoodEntry[];
  baseTargets: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  activityEntries?: readonly DailyActivityEntry[];
  nutriScoreSystem?: NutriScoreSystem;
};

export type WeeklyFocusNutriMacros = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
};

export type WeeklyFocusNutriMeal = {
  hour: Hour;
  nutriScore: MealNutriScoreResult;
  macros: WeeklyFocusNutriMacros;
  entryCount: number;
};

export type WeeklyFocusNutriDayStatus = "logged" | "today-empty" | "unlogged" | "partial" | "fasting" | "future";

export type WeeklyFocusNutriDay = {
  dateKey: DateKey;
  weekdayIndex: number;
  weekdayLetter: string;
  isToday: boolean;
  status: WeeklyFocusNutriDayStatus;
  dailyNutriScore: MealNutriScoreResult | null;
  dailyMacros: WeeklyFocusNutriMacros | null;
  isHit: boolean;
  meals: WeeklyFocusNutriMeal[];
};

function toNutriMacros(macros: ReturnType<typeof sumMacros>): WeeklyFocusNutriMacros {
  const base: WeeklyFocusNutriMacros = {
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
  };
  if (macros.fiber !== undefined) {
    base.fiber = macros.fiber;
  }
  return base;
}

function emptyNutriDay(
  weekdayIndex: number,
  dateKey: DateKey,
  isToday: boolean,
  status: Exclude<WeeklyFocusNutriDayStatus, "logged">,
): WeeklyFocusNutriDay {
  return {
    dateKey,
    weekdayIndex,
    weekdayLetter: WEEKDAY_TINY_LABELS[weekdayIndex]!,
    isToday,
    status,
    dailyNutriScore: null,
    dailyMacros: null,
    isHit: false,
    meals: [],
  };
}

function buildWeeklyFocusNutriMeals(
  dayEntries: readonly FoodEntry[],
  system: Exclude<NutriScoreSystem, "off">,
): WeeklyFocusNutriMeal[] {
  const entriesByHour = new Map<Hour, FoodEntry[]>();
  for (const entry of dayEntries) {
    const hourList = entriesByHour.get(entry.hour);
    if (hourList) hourList.push(entry);
    else entriesByHour.set(entry.hour, [entry]);
  }
  const sortedHours = Array.from(entriesByHour.keys()).sort((a, b) => a - b);
  const meals: WeeklyFocusNutriMeal[] = [];
  for (const hour of sortedHours) {
    const hourEntries = entriesByHour.get(hour)!;
    const mealNutriScore = computeMealNutriScore(aggregateMealNutriScoreInput(hourEntries), system);
    if (!mealNutriScore) continue;
    meals.push({
      hour,
      nutriScore: mealNutriScore,
      macros: toNutriMacros(sumMacros(hourEntries)),
      entryCount: hourEntries.length,
    });
  }
  return meals;
}

export type CurrentWeekFocusProgress = {
  focus: WeeklyReviewFocusRecord;
  weekStartDate: DateKey;
  weekEndDate: DateKey;
  actualValue: number;
  targetValue: number;
  progressPct: number;
  achieved: boolean;
  daysElapsed: number;
  daysRemaining: number;
  badgeLabel: string;
  detailLabel: string;
  nutriDays?: WeeklyFocusNutriDay[];
};

/**
 * Evaluates live progress for an active `WeeklyReviewFocusRecord` across
 * `[focus.weekKey .. min(todayKey, weekEndDate)]` using the same per-day completeness,
 * shifted day-budget, macro, and step definitions as `buildWeeklyReviewSummary` and `gradeFocus`.
 */
export function computeCurrentWeekFocusProgress(input: CurrentWeekFocusProgressInput): CurrentWeekFocusProgress {
  const {
    focus,
    todayKey,
    entries,
    baseTargets,
    dayFlags,
    activityEntries = [],
    nutriScoreSystem = DEFAULT_NUTRI_SCORE_SYSTEM,
  } = input;
  const effectiveGradingNutriSystem = resolveGradingNutriSystem(nutriScoreSystem);
  const lockedMinGrade: NutriScoreGrade = focus.minGrade ?? DEFAULT_WEEKLY_FOCUS_NUTRI_MIN_GRADE;
  const weekStartDate = focus.weekKey;
  const weekEndDate = shiftDateKey(weekStartDate, 6);
  const targetValue = focus.targetValue;

  let daysElapsed = 0;
  let daysRemaining = 7;

  if (todayKey >= weekStartDate) {
    const effectiveEndDate = todayKey <= weekEndDate ? todayKey : weekEndDate;
    daysElapsed = Math.min(7, Math.max(1, daysBetweenDateKeys(weekStartDate, effectiveEndDate) + 1));
    daysRemaining = Math.max(0, 7 - daysElapsed);
  }

  const evaluatedDates: DateKey[] = [];
  for (let i = 0; i < daysElapsed; i += 1) {
    evaluatedDates.push(shiftDateKey(weekStartDate, i));
  }
  const dateSet = new Set<DateKey>(evaluatedDates);

  const groupedEaten = new Map<DateKey, FoodEntry[]>();
  if (daysElapsed > 0) {
    for (const entry of entries) {
      if (entry.status === "planned") continue;
      if (!dateSet.has(entry.date)) continue;
      const list = groupedEaten.get(entry.date);
      if (list) list.push(entry);
      else groupedEaten.set(entry.date, [entry]);
    }
  }

  const activityByDate = new Map<DateKey, DailyActivityEntry>();
  if (daysElapsed > 0) {
    for (const act of activityEntries) {
      if (!dateSet.has(act.date)) continue;
      activityByDate.set(act.date, act);
    }
  }

  let countedDays = 0;
  let proteinHitDays = 0;
  let fatCapHitDays = 0;
  let nutriGradeHitDays = 0;
  let stepsSum = 0;
  let stepsDays = 0;
  const nutriDays: WeeklyFocusNutriDay[] | undefined = focus.kind === "nutri-grade-days" ? [] : undefined;

  for (let i = 0; i < evaluatedDates.length; i += 1) {
    const dateKey = evaluatedDates[i]!;
    const dayTargets = getTargetsForDate(dateKey, baseTargets);
    const flag = dayFlags?.[dateKey] ?? null;
    const dayEntries = groupedEaten.get(dateKey) ?? [];
    const macros = dayEntries.length > 0 ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };

    const isComplete = flag !== "partial" && flag !== "fasting" && dayEntries.length > 0 && macros.kcal > 0;
    const isCounted = isComplete || flag === "fasting";

    if (isCounted) {
      countedDays += 1;
    }

    if (isComplete) {
      if (isProteinHit(macros.protein, dayTargets.protein)) {
        proteinHitDays += 1;
      }

      if (isFatCapHit(macros.fat, dayTargets.fat)) {
        fatCapHitDays += 1;
      }
    }

    if (nutriDays) {
      const isToday = dateKey === todayKey;

      if (flag === "fasting" || flag === "partial") {
        nutriDays.push(emptyNutriDay(i, dateKey, isToday, flag));
      } else if (isComplete) {
        const dailyNutriScore = computeMealNutriScore(
          aggregateMealNutriScoreInput(dayEntries),
          effectiveGradingNutriSystem,
        );
        const isHit = dailyNutriScore !== null && gradeMeetsMin(dailyNutriScore.grade, lockedMinGrade);
        if (isHit) {
          nutriGradeHitDays += 1;
        }
        nutriDays.push({
          dateKey,
          weekdayIndex: i,
          weekdayLetter: WEEKDAY_TINY_LABELS[i]!,
          isToday,
          status: "logged",
          dailyNutriScore,
          dailyMacros: toNutriMacros(macros),
          isHit,
          meals: buildWeeklyFocusNutriMeals(dayEntries, effectiveGradingNutriSystem),
        });
      } else {
        nutriDays.push(emptyNutriDay(i, dateKey, isToday, isToday ? "today-empty" : "unlogged"));
      }
    }

    const act = activityByDate.get(dateKey);
    if (act && typeof act.steps === "number" && Number.isFinite(act.steps) && act.steps > 0) {
      stepsSum += act.steps;
      stepsDays += 1;
    }
  }

  if (nutriDays) {
    for (let i = evaluatedDates.length; i < 7; i += 1) {
      nutriDays.push(emptyNutriDay(i, shiftDateKey(weekStartDate, i), false, "future"));
    }
  }

  const graded =
    daysElapsed > 0
      ? gradeFocus({
          lockedFocus: focus,
          proteinHitDays,
          avgSteps: stepsDays > 0 ? Math.round(stepsSum / stepsDays) : null,
          stepsDays,
          countedDays,
          fatCapHitDays,
          nutriGradeHitDays,
        })
      : null;

  const actualValue = graded?.actualValue ?? 0;
  const achieved = graded?.achieved ?? false;
  const progressPct =
    daysElapsed > 0
      ? targetValue > 0
        ? Math.max(0, Math.min(100, Math.round((actualValue / targetValue) * 100)))
        : 100
      : 0;

  const canRegressBeforeWeekEnd =
    daysRemaining > 0 &&
    (focus.kind === "fat-cap-days" || focus.kind === "steps-avg" || focus.kind === "nutri-grade-days");

  const badgeLabel = achieved
    ? canRegressBeforeWeekEnd
      ? "✓ On track"
      : "✓ Achieved"
    : focus.kind === "steps-avg"
      ? `${actualValue.toLocaleString("en-US")} / ${targetValue.toLocaleString("en-US")}`
      : `${actualValue} / ${targetValue} days`;

  const suffix =
    (achieved && !canRegressBeforeWeekEnd) || daysRemaining === 0
      ? "Graded Monday"
      : daysRemaining === 1
        ? "1 day left"
        : `${daysRemaining} days left`;

  const detailLabel =
    focus.kind === "steps-avg"
      ? `${actualValue.toLocaleString("en-US")} avg (${stepsDays}d) · ${suffix}`
      : `${actualValue} of ${targetValue} days · ${suffix}`;

  return {
    focus,
    weekStartDate,
    weekEndDate,
    actualValue,
    targetValue,
    progressPct,
    achieved,
    daysElapsed,
    daysRemaining,
    badgeLabel,
    detailLabel,
    ...(nutriDays ? { nutriDays } : {}),
  };
}
