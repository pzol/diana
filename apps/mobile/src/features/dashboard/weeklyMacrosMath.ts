import {
  ALCOHOL_KCAL_PER_GRAM,
  computeMacroGramAdherence,
  computePfcOverallGramCompliancePct,
  evaluateMacroComplianceStatus,
  getTargetsForDate,
  MACRO_COMPLIANCE_BOUNDS,
  resolveFiberTarget,
  roundMacro,
  shiftDateKey,
  type ComplianceStatus,
  type DailyTargets,
  type DailyTrendPoint,
  type DateKey,
} from "@diana/contracts";

export { computeMacroGramAdherence, computePfcOverallGramCompliancePct };

export type MacroKind = "protein" | "fat" | "carbs" | "fiber";
export type MacroWindow = 7 | 30 | 90;
export type ComplianceTone = "success" | "warning" | "danger" | "neutral";

export type MacroWindowConfig = {
  complianceEndDateKey: DateKey;
  seriesEndDateKey: DateKey;
  seriesWindowDays: number;
  includesToday: boolean;
};

/**
 * Resolves the compliance window (completed days ending yesterday, excluding today)
 * and the chart series window (7d+today = 8 bars, 30d+today = 31 bars, 90d = 90 completed days).
 */
export function resolveMacroWindowConfig(todayKey: DateKey, windowDays: MacroWindow): MacroWindowConfig {
  const complianceEndDateKey = shiftDateKey(todayKey, -1);
  if (windowDays === 90) {
    return {
      complianceEndDateKey,
      seriesEndDateKey: complianceEndDateKey,
      seriesWindowDays: 90,
      includesToday: false,
    };
  }
  return {
    complianceEndDateKey,
    seriesEndDateKey: todayKey,
    seriesWindowDays: windowDays + 1,
    includesToday: true,
  };
}

export type EnergySplit = {
  proteinKcal: number;
  fatKcal: number;
  carbsKcal: number;
  alcoholKcal: number;
  totalKcal: number;
  proteinPct: number;
  fatPct: number;
  carbsPct: number;
  alcoholPct: number;
};

export type WeeklyMacroBucket = {
  startDateKey: DateKey;
  endDateKey: DateKey;
  lastLoggedDateKey: DateKey | null;
  totalDays: number;
  loggedDays: number;
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  avgFiber: number;
  avgAlcohol: number;
  status: Record<MacroKind, ComplianceStatus>;
};

/**
 * Computes calorie-weighted macro percentages (P×4, F×9, C×4, optional Alc×7) that always sum to 100
 * whenever totalKcal > 0 (using largest-remainder rounding).
 */
export function computeEnergySplit(
  protein: number,
  fat: number,
  carbs: number,
  alcohol = 0,
  includeAlcohol = true,
): EnergySplit {
  const p = Math.max(0, protein);
  const f = Math.max(0, fat);
  const c = Math.max(0, carbs);
  const a = includeAlcohol ? Math.max(0, alcohol) : 0;
  const proteinKcal = p * 4;
  const fatKcal = f * 9;
  const carbsKcal = c * 4;
  const alcoholKcal = a * ALCOHOL_KCAL_PER_GRAM;
  const totalKcal = proteinKcal + fatKcal + carbsKcal + alcoholKcal;

  if (totalKcal <= 0) {
    return {
      proteinKcal: 0,
      fatKcal: 0,
      carbsKcal: 0,
      alcoholKcal: 0,
      totalKcal: 0,
      proteinPct: 0,
      fatPct: 0,
      carbsPct: 0,
      alcoholPct: 0,
    };
  }

  const raw = [
    (proteinKcal / totalKcal) * 100,
    (fatKcal / totalKcal) * 100,
    (carbsKcal / totalKcal) * 100,
    (alcoholKcal / totalKcal) * 100,
  ] as const;

  const floors = raw.map((v) => Math.floor(v));
  const remainder = 100 - (floors[0]! + floors[1]! + floors[2]! + floors[3]!);
  const order = [0, 1, 2, 3].sort((aIdx, bIdx) => raw[bIdx]! - floors[bIdx]! - (raw[aIdx]! - floors[aIdx]!));
  for (let i = 0; i < remainder; i += 1) {
    const idx = order[i % 4]!;
    floors[idx] = floors[idx]! + 1;
  }

  return {
    proteinKcal,
    fatKcal,
    carbsKcal,
    alcoholKcal,
    totalKcal,
    proteinPct: floors[0]!,
    fatPct: floors[1]!,
    carbsPct: floors[2]!,
    alcoholPct: floors[3]!,
  };
}

/**
 * Returns the visual target band [low, high] aligned with `computeMacroCompliance`:
 * - Protein: 90%–115% (visual band around target; >= 90% is compliant)
 * - Fat: 75%–115%
 * - Carbs: 85%–115%
 * - Fiber: >= 85% (target-floor band from 85% of target up to `maxY`, never `Infinity`)
 */
export function computeTargetBand(kind: MacroKind, target: number, maxY: number): { low: number; high: number } {
  const safeTarget = Math.max(0, target);
  const safeMaxY = Math.max(0, maxY);
  const bounds = MACRO_COMPLIANCE_BOUNDS[kind];
  const low = Math.min(safeMaxY, Math.round(safeTarget * bounds.minRatio * 100) / 100);
  if (kind === "fiber" && bounds.maxRatio === null) {
    return { low, high: safeMaxY };
  }
  const maxRatio = bounds.maxRatio ?? 1.15;
  return {
    low,
    high: Math.min(safeMaxY, Math.round(safeTarget * maxRatio * 100) / 100),
  };
}

/**
 * Evaluates a single macro value against its target using the same compliance bands
 * as `computeMacroCompliance` (P >= 90%, F 75%–115%, C 85%–115%, Fi >= 85%).
 */
export function evaluateMacroStatus(
  kind: MacroKind,
  actual: number,
  target: number,
  hasData: boolean,
): ComplianceStatus {
  return evaluateMacroComplianceStatus(kind, actual, target, hasData);
}

/**
 * Semantic tone for compliance percentage pills.
 */
export function complianceTone(pct: number, denom: number): ComplianceTone {
  if (denom <= 0) return "neutral";
  if (pct >= 75) return "success";
  if (pct >= 50) return "warning";
  return "danger";
}

const GRAM_WARNING_TOLERANCE_PCT = 15;

/**
 * Semantic tone for a per-macro cumulative gram percentage pill evaluated against
 * `MACRO_COMPLIANCE_BOUNDS` (green inside band, amber within 15pp, red beyond 15pp).
 */
export function macroGramComplianceTone(
  kind: MacroKind,
  pctOfTarget: number,
  loggedDays: number,
  target: number,
): ComplianceTone {
  if (loggedDays <= 0 || target <= 0) return "neutral";
  const bounds = MACRO_COMPLIANCE_BOUNDS[kind];
  const minPct = Math.round(bounds.minRatio * 100);
  const maxPct = bounds.maxRatio !== null ? Math.round(bounds.maxRatio * 100) : Infinity;
  if (pctOfTarget >= minPct && pctOfTarget <= maxPct) {
    return "success";
  }
  const distance = pctOfTarget < minPct ? minPct - pctOfTarget : pctOfTarget - maxPct;
  return distance <= GRAM_WARNING_TOLERANCE_PCT ? "warning" : "danger";
}

/**
 * Computes an independent Y-axis upper bound and midpoint for a single macro row
 * so each macro's daily variation and target band read clearly.
 */
export function computeMacroRowScale(
  kind: MacroKind,
  values: readonly number[],
  target: number,
): { maxY: number; midY: number } {
  const step = kind === "fat" || kind === "fiber" ? 5 : 10;
  const minFloor = kind === "fiber" ? 25 : kind === "fat" ? 30 : 100;
  let peak = Math.max(minFloor, target * 1.25);
  for (const v of values) {
    if (v > peak) peak = v;
  }
  const padded = peak * 1.08;
  const maxY = Math.max(step * 2, Math.ceil(padded / step) * step);
  return {
    maxY,
    midY: Math.round(maxY / 2),
  };
}

/**
 * Computes a smoothed EMA overlay for a daily macro series (e.g. 7-day EMA on 30d bars).
 * Unlogged days carry forward the previous EMA rather than pulling the line to zero.
 */
export function computeMacroEmaSeries(
  values: readonly number[],
  loggedMask: readonly boolean[],
  span = 7,
): (number | null)[] {
  const alpha = 2 / (Math.max(2, span) + 1);
  let running: number | null = null;
  return values.map((val, idx) => {
    if (loggedMask[idx]) {
      running = running === null ? val : alpha * val + (1 - alpha) * running;
    }
    return running;
  });
}

/**
 * Groups an ordered daily series (e.g. 90 days) into 7-day buckets anchored to the end date,
 * so the rightmost bucket always covers the most recent 7 days.
 */
export function buildWeeklyMacroBuckets(
  points: readonly DailyTrendPoint[],
  loggedMask: readonly boolean[],
  targets: DailyTargets,
): WeeklyMacroBucket[] {
  if (points.length === 0) return [];
  const buckets: WeeklyMacroBucket[] = [];
  const firstChunkSize = points.length % 7 === 0 ? 7 : points.length % 7;

  let cursor = 0;
  while (cursor < points.length) {
    const size = cursor === 0 ? firstChunkSize : 7;
    const end = Math.min(points.length, cursor + size);
    const first = points[cursor]!;
    const last = points[end - 1]!;

    let loggedDays = 0;
    let lastLoggedDateKey: DateKey | null = null;
    let sumK = 0;
    let sumP = 0;
    let sumF = 0;
    let sumC = 0;
    let sumFiber = 0;
    let sumAlcohol = 0;
    let sumTargetP = 0;
    let sumTargetF = 0;
    let sumTargetC = 0;
    let sumTargetFiber = 0;

    for (let i = cursor; i < end; i += 1) {
      const pt = points[i]!;
      if (loggedMask[i]) {
        const dayTargets = getTargetsForDate(pt.dateKey, targets);
        loggedDays += 1;
        lastLoggedDateKey = pt.dateKey;
        sumK += pt.kcal;
        sumP += pt.protein;
        sumF += pt.fat;
        sumC += pt.carbs;
        sumFiber += pt.fiber;
        sumAlcohol += pt.alcohol;
        sumTargetP += dayTargets.protein;
        sumTargetF += dayTargets.fat;
        sumTargetC += dayTargets.carbs;
        sumTargetFiber += resolveFiberTarget(dayTargets);
      }
    }

    const rawAvgKcal = loggedDays > 0 ? sumK / loggedDays : 0;
    const rawAvgProtein = loggedDays > 0 ? sumP / loggedDays : 0;
    const rawAvgFat = loggedDays > 0 ? sumF / loggedDays : 0;
    const rawAvgCarbs = loggedDays > 0 ? sumC / loggedDays : 0;
    const rawAvgFiber = loggedDays > 0 ? sumFiber / loggedDays : 0;
    const rawAvgAlcohol = loggedDays > 0 ? sumAlcohol / loggedDays : 0;
    const avgTargetP = loggedDays > 0 ? sumTargetP / loggedDays : targets.protein;
    const avgTargetF = loggedDays > 0 ? sumTargetF / loggedDays : targets.fat;
    const avgTargetC = loggedDays > 0 ? sumTargetC / loggedDays : targets.carbs;
    const avgTargetFiber = loggedDays > 0 ? sumTargetFiber / loggedDays : resolveFiberTarget(targets);
    const hasData = loggedDays > 0;

    buckets.push({
      startDateKey: first.dateKey,
      endDateKey: last.dateKey,
      lastLoggedDateKey,
      totalDays: end - cursor,
      loggedDays,
      avgKcal: Math.round(rawAvgKcal),
      avgProtein: Math.round(rawAvgProtein),
      avgFat: Math.round(rawAvgFat),
      avgCarbs: Math.round(rawAvgCarbs),
      avgFiber: Math.round(rawAvgFiber),
      avgAlcohol: roundMacro(rawAvgAlcohol),
      status: {
        protein: evaluateMacroStatus("protein", rawAvgProtein, avgTargetP, hasData),
        fat: evaluateMacroStatus("fat", rawAvgFat, avgTargetF, hasData),
        carbs: evaluateMacroStatus("carbs", rawAvgCarbs, avgTargetC, hasData),
        fiber: evaluateMacroStatus("fiber", rawAvgFiber, avgTargetFiber, hasData),
      },
    });

    cursor = end;
  }

  return buckets;
}

/**
 * Averages raw (unrounded) daily kcal, carbs, and fiber across the compliance-counted logged days.
 * Used for EFSA guideline evaluation so `ceilMacro` rounding on display averages does not create false passes.
 */
export function computeRawLoggedAverages(
  points: readonly DailyTrendPoint[],
  loggedMask: readonly boolean[],
): { loggedDays: number; avgKcal: number; avgCarbs: number; avgFiber: number } {
  let loggedDays = 0;
  let sumKcal = 0;
  let sumCarbs = 0;
  let sumFiber = 0;
  for (let i = 0; i < loggedMask.length; i += 1) {
    if (!loggedMask[i]) continue;
    const pt = points[i];
    if (!pt) continue;
    sumKcal += pt.kcal;
    sumCarbs += pt.carbs;
    sumFiber += pt.fiber;
    loggedDays += 1;
  }
  if (loggedDays === 0) {
    return { loggedDays: 0, avgKcal: 0, avgCarbs: 0, avgFiber: 0 };
  }
  return {
    loggedDays,
    avgKcal: sumKcal / loggedDays,
    avgCarbs: sumCarbs / loggedDays,
    avgFiber: sumFiber / loggedDays,
  };
}

/**
 * Picks the most recent compliance-counted logged index so the inspector defaults to
 * completed data rather than an unlogged or in-progress day; falls back to the last index if empty.
 */
export function defaultSelectedIndex(loggedMask: readonly boolean[]): number {
  for (let i = loggedMask.length - 1; i >= 0; i -= 1) {
    if (loggedMask[i]) return i;
  }
  return Math.max(0, loggedMask.length - 1);
}

/**
 * Builds an SVG path for a bar with rounded top corners and a flat bottom edge.
 */
export function topRoundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0 || w <= 0) return "";
  const cr = Math.min(r, w / 2, h);
  return [
    `M ${x} ${y + h}`,
    `L ${x} ${y + cr}`,
    `Q ${x} ${y} ${x + cr} ${y}`,
    `L ${x + w - cr} ${y}`,
    `Q ${x + w} ${y} ${x + w} ${y + cr}`,
    `L ${x + w} ${y + h}`,
    "Z",
  ].join(" ");
}
