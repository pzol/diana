import { getTargetsForDate } from "./dayBudgets";
import { resolveFiberTarget } from "./goalPlanner";
import { ceilMacro, roundKcal, roundMacro, shiftDateKey, sumMacros } from "./nutrition";
import type { DailyTargets, DateKey, DayLogFlag, FoodEntry } from "./schemas";

export type DailyTrendPoint = {
  dateKey: DateKey;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  alcohol: number;
  emaKcal: number | null;
  hasEntries: boolean;
};

export type DailyTrendSummary = {
  points: DailyTrendPoint[];
  latestEmaKcal: number | null;
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  avgFiber: number;
  avgAlcohol: number;
  totalAlcohol: number;
  alcoholDays: number;
  alcoholFreeDays: number;
  loggedDays: number;
};

function groupEatenEntriesByDate(entries: readonly FoodEntry[]): Map<DateKey, FoodEntry[]> {
  const grouped = new Map<DateKey, FoodEntry[]>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    const list = grouped.get(entry.date);
    if (list) list.push(entry);
    else grouped.set(entry.date, [entry]);
  }
  return grouped;
}

/**
 * Computes daily calorie & macro totals for `windowDays` ending at `endDateKey` (inclusive)
 * alongside a smoothed exponential moving average (default 7-day EMA, alpha = 2 / (span + 1)).
 *
 * Includes a 21-day warm-up prefix before the visible window so the EMA starts smoothly.
 * Days with no logged entries carry forward the previous EMA rather than crashing to zero.
 */
export function computeDailySeriesWithEma(
  entries: readonly FoodEntry[],
  endDateKey: DateKey,
  windowDays = 7,
  emaSpan = 7,
  dayFlags?: Readonly<Record<string, DayLogFlag>>,
): DailyTrendSummary {
  const safeWindow = Math.max(1, Math.min(90, Math.floor(windowDays)));
  const safeSpan = Math.max(2, Math.floor(emaSpan));
  const alpha = 2 / (safeSpan + 1);
  const warmupDays = safeSpan * 3;

  const grouped = groupEatenEntriesByDate(entries);

  const totalSpan = safeWindow + warmupDays;
  let runningEma: number | null = null;
  const points: DailyTrendPoint[] = [];

  for (let offset = -(totalSpan - 1); offset <= 0; offset += 1) {
    const dateKey = shiftDateKey(endDateKey, offset);
    const flag = dayFlags?.[dateKey];
    const dayEntries = grouped.get(dateKey) ?? [];
    const hasEntries = dayEntries.length > 0;
    const macros = hasEntries ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    const countsForAverage = flag === "fasting" || (flag !== "partial" && hasEntries && macros.kcal > 0);

    if (countsForAverage) {
      runningEma = runningEma === null ? macros.kcal : alpha * macros.kcal + (1 - alpha) * runningEma;
    }

    const inWindow = offset >= -(safeWindow - 1);
    if (inWindow) {
      points.push({
        dateKey,
        kcal: macros.kcal,
        protein: macros.protein,
        fat: macros.fat,
        carbs: macros.carbs,
        fiber: macros.fiber ?? 0,
        alcohol: macros.alcohol ?? 0,
        emaKcal: runningEma !== null ? roundKcal(runningEma) : null,
        hasEntries: countsForAverage,
      });
    }
  }

  const loggedPoints = points.filter((p) => p.hasEntries);
  const loggedDays = loggedPoints.length;

  let sumK = 0;
  let sumP = 0;
  let sumF = 0;
  let sumC = 0;
  let sumFiber = 0;
  let totalAlcoholRaw = 0;
  let alcoholDays = 0;
  for (const p of loggedPoints) {
    sumK += p.kcal;
    sumP += p.protein;
    sumF += p.fat;
    sumC += p.carbs;
    sumFiber += p.fiber;
    totalAlcoholRaw += p.alcohol;
    if (p.alcohol > 0) alcoholDays += 1;
  }

  const lastPoint = points[points.length - 1];
  return {
    points,
    latestEmaKcal: lastPoint?.emaKcal ?? null,
    avgKcal: loggedDays > 0 ? roundKcal(sumK / loggedDays) : 0,
    avgProtein: loggedDays > 0 ? roundMacro(sumP / loggedDays) : 0,
    avgFat: loggedDays > 0 ? roundMacro(sumF / loggedDays) : 0,
    avgCarbs: loggedDays > 0 ? roundMacro(sumC / loggedDays) : 0,
    avgFiber: loggedDays > 0 ? roundMacro(sumFiber / loggedDays) : 0,
    avgAlcohol: loggedDays > 0 ? roundMacro(totalAlcoholRaw / loggedDays) : 0,
    totalAlcohol: roundMacro(totalAlcoholRaw),
    alcoholDays,
    alcoholFreeDays: loggedDays - alcoholDays,
    loggedDays,
  };
}

export type ComplianceStatus = "empty" | "hit" | "under" | "over";

export type MacroComplianceDay = {
  dateKey: DateKey;
  status: ComplianceStatus;
};

export type MacroMetricCompliance = {
  avg: number;
  target: number;
  avgPctOfTarget: number;
  compliantDays: number;
  compliancePct: number;
  days: MacroComplianceDay[];
};

export type MacroComplianceSummary = {
  windowDays: number;
  loggedDays: number;
  overallCompliancePct: number;
  kcal: MacroMetricCompliance;
  protein: MacroMetricCompliance;
  fat: MacroMetricCompliance;
  carbs: MacroMetricCompliance;
  fiber: MacroMetricCompliance;
};

export const MACRO_COMPLIANCE_BOUNDS: Readonly<
  Record<"kcal" | "protein" | "fat" | "carbs" | "fiber", { minRatio: number; maxRatio: number | null }>
> = {
  kcal: { minRatio: 0.9, maxRatio: 1.1 },
  protein: { minRatio: 0.9, maxRatio: null },
  fat: { minRatio: 0.75, maxRatio: 1.15 },
  carbs: { minRatio: 0.85, maxRatio: 1.15 },
  fiber: { minRatio: 0.85, maxRatio: null },
};

export function evaluateMacroComplianceStatus(
  metric: "kcal" | "protein" | "fat" | "carbs" | "fiber",
  actual: number,
  target: number,
  hasEntries: boolean,
): ComplianceStatus {
  if (!hasEntries) return "empty";
  const eps = 1e-9;
  const bounds = MACRO_COMPLIANCE_BOUNDS[metric];
  if (target <= 0) return metric === "fiber" || actual <= eps ? "hit" : "over";
  const ratio = actual / target;
  if (ratio + eps < bounds.minRatio) return "under";
  if (bounds.maxRatio !== null && ratio - eps > bounds.maxRatio) return "over";
  return "hit";
}

export type MacroKindKey = "protein" | "fat" | "carbs";

const MACRO_KIND_KEYS: readonly MacroKindKey[] = ["protein", "fat", "carbs"];

/**
 * Per-macro gram adherence score in `[0, 1]`.
 * Protein is floor-only (exceeding target is 100% adherent); fat and carbs are symmetric around 100%.
 */
export function computeMacroGramAdherence(kind: MacroKindKey, pctOfTarget: number): number {
  const ratio = Math.max(0, pctOfTarget) / 100;
  if (kind === "protein") return Math.min(1, ratio);
  return Math.max(0, 1 - Math.abs(ratio - 1));
}

/**
 * Overall P / F / C cumulative gram compliance percentage across active macro targets (`target > 0`).
 * Returns `null` when there are no logged days or no active targets.
 */
export function computePfcOverallGramCompliancePct(
  metrics: Readonly<Record<MacroKindKey, Pick<MacroMetricCompliance, "avgPctOfTarget" | "target">>>,
  loggedDays: number,
): number | null {
  if (loggedDays <= 0) return null;
  let sumAdherence = 0;
  let activeCount = 0;
  for (const kind of MACRO_KIND_KEYS) {
    const metric = metrics[kind];
    if (metric.target > 0) {
      sumAdherence += computeMacroGramAdherence(kind, metric.avgPctOfTarget);
      activeCount += 1;
    }
  }
  if (activeCount === 0) return null;
  return Math.round((sumAdherence / activeCount) * 100);
}

/**
 * Computes 7-day, 30-day, or 90-day macro & calorie compliance against daily targets.
 * Only eaten entries count; unlogged days are excluded from compliance percentages
 * while still shown in the per-day status strip.
 *
 * Compliance bands:
 * - Calories: 90%–110% of target
 * - Protein: >= 90% of target (exceeding protein target counts as compliant)
 * - Fat: 75%–115% of target
 * - Carbs: 85%–115% of target
 * - Fiber: >= 85% of target (exceeding fiber target counts as compliant)
 */
export function computeMacroCompliance(
  entries: readonly FoodEntry[],
  targets: DailyTargets,
  endDateKey: DateKey,
  windowDays: 7 | 30 | 90 = 7,
  dayFlags?: Readonly<Record<string, DayLogFlag>>,
): MacroComplianceSummary {
  const grouped = groupEatenEntriesByDate(entries);

  const kcalDays: MacroComplianceDay[] = [];
  const proteinDays: MacroComplianceDay[] = [];
  const fatDays: MacroComplianceDay[] = [];
  const carbsDays: MacroComplianceDay[] = [];
  const fiberDays: MacroComplianceDay[] = [];

  let loggedDays = 0;
  let sumK = 0;
  let sumP = 0;
  let sumF = 0;
  let sumC = 0;
  let sumFiber = 0;
  let sumTargetK = 0;
  let sumTargetP = 0;
  let sumTargetF = 0;
  let sumTargetC = 0;
  let sumTargetFiber = 0;

  let hitK = 0;
  let hitP = 0;
  let hitF = 0;
  let hitC = 0;
  let hitFiber = 0;

  for (let offset = -(windowDays - 1); offset <= 0; offset += 1) {
    const dateKey = shiftDateKey(endDateKey, offset);
    const flag = dayFlags?.[dateKey];
    const dayEntries = grouped.get(dateKey) ?? [];
    const macros = dayEntries.length > 0 ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    const dayFiber = macros.fiber ?? 0;
    // Exclude explicitly marked partial or fasting days from daily macro target compliance.
    const hasLogged = flag !== "partial" && flag !== "fasting" && dayEntries.length > 0 && macros.kcal > 0;
    const dayTargets = getTargetsForDate(dateKey, targets);
    const dayFiberTarget = resolveFiberTarget(dayTargets);

    if (hasLogged) {
      loggedDays += 1;
      sumK += macros.kcal;
      sumP += macros.protein;
      sumF += macros.fat;
      sumC += macros.carbs;
      sumFiber += dayFiber;
      sumTargetK += dayTargets.kcal;
      sumTargetP += dayTargets.protein;
      sumTargetF += dayTargets.fat;
      sumTargetC += dayTargets.carbs;
      sumTargetFiber += dayFiberTarget;
    }

    const kStatus = evaluateMacroComplianceStatus("kcal", macros.kcal, dayTargets.kcal, hasLogged);
    const pStatus = evaluateMacroComplianceStatus("protein", macros.protein, dayTargets.protein, hasLogged);
    const fStatus = evaluateMacroComplianceStatus("fat", macros.fat, dayTargets.fat, hasLogged);
    const cStatus = evaluateMacroComplianceStatus("carbs", macros.carbs, dayTargets.carbs, hasLogged);
    const fiStatus = evaluateMacroComplianceStatus("fiber", dayFiber, dayFiberTarget, hasLogged);

    if (kStatus === "hit") hitK += 1;
    if (pStatus === "hit") hitP += 1;
    if (fStatus === "hit") hitF += 1;
    if (cStatus === "hit") hitC += 1;
    if (fiStatus === "hit") hitFiber += 1;

    kcalDays.push({ dateKey, status: kStatus });
    proteinDays.push({ dateKey, status: pStatus });
    fatDays.push({ dateKey, status: fStatus });
    carbsDays.push({ dateKey, status: cStatus });
    fiberDays.push({ dateKey, status: fiStatus });
  }

  const buildMetric = (
    sum: number,
    sumTarget: number,
    fallbackTarget: number,
    compliantDays: number,
    days: MacroComplianceDay[],
    isKcal: boolean,
  ): MacroMetricCompliance => {
    const rawAvg = loggedDays > 0 ? sum / loggedDays : 0;
    const avg = loggedDays > 0 ? (isKcal ? roundKcal(rawAvg) : ceilMacro(rawAvg)) : 0;
    const target = loggedDays > 0 ? Math.round(sumTarget / loggedDays) : fallbackTarget;
    const avgPctOfTarget = sumTarget > 0 && loggedDays > 0 ? Math.round((sum / sumTarget) * 100) : 0;
    const compliancePct = loggedDays > 0 ? Math.round((compliantDays / loggedDays) * 100) : 0;
    return { avg, target, avgPctOfTarget, compliantDays, compliancePct, days };
  };

  const kcal = buildMetric(sumK, sumTargetK, targets.kcal, hitK, kcalDays, true);
  const protein = buildMetric(sumP, sumTargetP, targets.protein, hitP, proteinDays, false);
  const fat = buildMetric(sumF, sumTargetF, targets.fat, hitF, fatDays, false);
  const carbs = buildMetric(sumC, sumTargetC, targets.carbs, hitC, carbsDays, false);
  const fiber = buildMetric(sumFiber, sumTargetFiber, resolveFiberTarget(targets), hitFiber, fiberDays, false);

  const totalHits = kcal.compliantDays + protein.compliantDays + fat.compliantDays + carbs.compliantDays;
  const overallCompliancePct = loggedDays > 0 ? Math.round((totalHits / (4 * loggedDays)) * 100) : 0;

  return {
    windowDays,
    loggedDays,
    overallCompliancePct,
    kcal,
    protein,
    fat,
    carbs,
    fiber,
  };
}
