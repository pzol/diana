import {
  MACRO_COMPLIANCE_BOUNDS,
  evaluateMacroComplianceStatus,
  shiftDateKey,
  type ComplianceStatus,
  type DailyTargets,
  type DailyTrendPoint,
  type DateKey,
  type MacroMetricCompliance,
} from "@diana/contracts";

export type MacroKind = "protein" | "fat" | "carbs";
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
  totalKcal: number;
  proteinPct: number;
  fatPct: number;
  carbsPct: number;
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
  status: Record<MacroKind, ComplianceStatus>;
};

/**
 * Computes calorie-weighted macro percentages (P×4, F×9, C×4) that always sum to 100
 * whenever totalKcal > 0 (using largest-remainder rounding).
 */
export function computeEnergySplit(protein: number, fat: number, carbs: number): EnergySplit {
  const p = Math.max(0, protein);
  const f = Math.max(0, fat);
  const c = Math.max(0, carbs);
  const proteinKcal = p * 4;
  const fatKcal = f * 9;
  const carbsKcal = c * 4;
  const totalKcal = proteinKcal + fatKcal + carbsKcal;

  if (totalKcal <= 0) {
    return {
      proteinKcal: 0,
      fatKcal: 0,
      carbsKcal: 0,
      totalKcal: 0,
      proteinPct: 0,
      fatPct: 0,
      carbsPct: 0,
    };
  }

  const raw = [(proteinKcal / totalKcal) * 100, (fatKcal / totalKcal) * 100, (carbsKcal / totalKcal) * 100] as const;

  const floors = raw.map((v) => Math.floor(v));
  const remainder = 100 - (floors[0]! + floors[1]! + floors[2]!);
  const order = [0, 1, 2].sort((a, b) => raw[b]! - floors[b]! - (raw[a]! - floors[a]!));
  for (let i = 0; i < remainder; i += 1) {
    const idx = order[i % 3]!;
    floors[idx] = floors[idx]! + 1;
  }

  return {
    proteinKcal,
    fatKcal,
    carbsKcal,
    totalKcal,
    proteinPct: floors[0]!,
    fatPct: floors[1]!,
    carbsPct: floors[2]!,
  };
}

/**
 * Returns the visual target band [low, high] aligned with `computeMacroCompliance`:
 * - Protein: 90%–115% (visual band around target; >= 90% is compliant)
 * - Fat: 75%–115%
 * - Carbs: 85%–115%
 */
export function computeTargetBand(kind: MacroKind, target: number, maxY: number): { low: number; high: number } {
  const safeTarget = Math.max(0, target);
  const minRatio = kind === "protein" ? 0.9 : kind === "fat" ? 0.75 : 0.85;
  const maxRatio = 1.15;
  return {
    low: Math.min(maxY, Math.round(safeTarget * minRatio * 100) / 100),
    high: Math.min(maxY, Math.round(safeTarget * maxRatio * 100) / 100),
  };
}

/**
 * Evaluates a single macro value against its target using the same compliance bands
 * as `computeMacroCompliance` (P >= 90%, F 75%–115%, C 85%–115%).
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

const MACRO_KINDS: readonly MacroKind[] = ["protein", "fat", "carbs"];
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
 * Per-macro gram adherence score in `[0, 1]`.
 * Protein is floor-only (exceeding target is 100% adherent); fat and carbs are symmetric around 100%.
 */
export function computeMacroGramAdherence(kind: MacroKind, pctOfTarget: number): number {
  const ratio = Math.max(0, pctOfTarget) / 100;
  if (kind === "protein") return Math.min(1, ratio);
  return Math.max(0, 1 - Math.abs(ratio - 1));
}

/**
 * Overall P / F / C cumulative gram compliance percentage across active macro targets (`target > 0`).
 * Returns `null` when there are no logged days or no active targets.
 */
export function computePfcOverallGramCompliancePct(
  metrics: Readonly<Record<MacroKind, Pick<MacroMetricCompliance, "avgPctOfTarget" | "target">>>,
  loggedDays: number,
): number | null {
  if (loggedDays <= 0) return null;
  let sumAdherence = 0;
  let activeCount = 0;
  for (const kind of MACRO_KINDS) {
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
 * Computes an independent Y-axis upper bound and midpoint for a single macro row
 * so each macro's daily variation and target band read clearly.
 */
export function computeMacroRowScale(
  kind: MacroKind,
  values: readonly number[],
  target: number,
): { maxY: number; midY: number } {
  const step = kind === "fat" ? 5 : 10;
  const minFloor = kind === "fat" ? 30 : 100;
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

    for (let i = cursor; i < end; i += 1) {
      const pt = points[i]!;
      if (loggedMask[i]) {
        loggedDays += 1;
        lastLoggedDateKey = pt.dateKey;
        sumK += pt.kcal;
        sumP += pt.protein;
        sumF += pt.fat;
        sumC += pt.carbs;
      }
    }

    const rawAvgKcal = loggedDays > 0 ? sumK / loggedDays : 0;
    const rawAvgProtein = loggedDays > 0 ? sumP / loggedDays : 0;
    const rawAvgFat = loggedDays > 0 ? sumF / loggedDays : 0;
    const rawAvgCarbs = loggedDays > 0 ? sumC / loggedDays : 0;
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
      status: {
        protein: evaluateMacroStatus("protein", rawAvgProtein, targets.protein, hasData),
        fat: evaluateMacroStatus("fat", rawAvgFat, targets.fat, hasData),
        carbs: evaluateMacroStatus("carbs", rawAvgCarbs, targets.carbs, hasData),
      },
    });

    cursor = end;
  }

  return buckets;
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
