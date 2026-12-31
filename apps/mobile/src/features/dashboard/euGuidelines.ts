/**
 * Pure official EU / WHO Europe / EFSA nutrition & alcohol guideline evaluators.
 *
 * Kept free of React Native imports so `tsx --test` runs them in Node.
 */

export const EU_ALCOHOL_LOW_RISK_WOMEN_G = 10;
export const EU_ALCOHOL_LOW_RISK_MEN_G = 20;
export const EU_ALCOHOL_FREE_DAYS_PER_WEEK = 2;
export const EFSA_CARBS_ENERGY_MIN_PCT = 45;
export const EFSA_CARBS_ENERGY_MAX_PCT = 60;
export const EFSA_FIBER_AI_G = 25;

export type EuGuidelineTone = "success" | "warning" | "danger";

export type EuGuidelineBadge = {
  label: string;
  tone: EuGuidelineTone;
};

export function evaluateAlcoholAvgEuBadge(avgGramsPerDay: number, loggedDays: number): EuGuidelineBadge | null {
  if (!Number.isFinite(loggedDays) || loggedDays <= 0 || !Number.isFinite(avgGramsPerDay)) {
    return null;
  }
  if (avgGramsPerDay <= 0) {
    return { label: "0g · Best", tone: "success" };
  }
  if (avgGramsPerDay <= EU_ALCOHOL_LOW_RISK_WOMEN_G) {
    return { label: "≤10g EU", tone: "success" };
  }
  if (avgGramsPerDay <= EU_ALCOHOL_LOW_RISK_MEN_G) {
    return { label: "≤20g EU", tone: "warning" };
  }
  return { label: ">20g EU", tone: "danger" };
}

export function evaluateAlcoholFreeDaysEuBadge(alcoholFreeDays: number, loggedDays: number): EuGuidelineBadge | null {
  if (!Number.isFinite(loggedDays) || loggedDays <= 0 || !Number.isFinite(alcoholFreeDays)) {
    return null;
  }
  const requiredFreeDays = Math.ceil((loggedDays * EU_ALCOHOL_FREE_DAYS_PER_WEEK) / 7);
  if (alcoholFreeDays >= requiredFreeDays) {
    return { label: "≥2d/wk ✓", tone: "success" };
  }
  return { label: "<2d/wk", tone: "warning" };
}

export function evaluateCarbsEfsaBadge(
  avgCarbsGrams: number,
  avgKcal: number,
  loggedDays: number,
): EuGuidelineBadge | null {
  if (
    !Number.isFinite(loggedDays) ||
    loggedDays <= 0 ||
    !Number.isFinite(avgCarbsGrams) ||
    !Number.isFinite(avgKcal) ||
    avgKcal <= 0
  ) {
    return null;
  }
  const pct = Math.max(0, Math.round(((avgCarbsGrams * 4) / avgKcal) * 100));
  if (pct >= EFSA_CARBS_ENERGY_MIN_PCT && pct <= EFSA_CARBS_ENERGY_MAX_PCT) {
    return { label: `${pct}% E% ✓`, tone: "success" };
  }
  return { label: `${pct}% E%`, tone: "warning" };
}

export function evaluateFiberEfsaBadge(avgFiberGrams: number, loggedDays: number): EuGuidelineBadge | null {
  if (!Number.isFinite(loggedDays) || loggedDays <= 0 || !Number.isFinite(avgFiberGrams)) {
    return null;
  }
  if (avgFiberGrams >= EFSA_FIBER_AI_G) {
    return { label: "EU ≥25g ✓", tone: "success" };
  }
  return { label: "EU ≥25g", tone: "warning" };
}

/**
 * Picks whether an in-chart EU reference label should sit on the right or left edge of the plot
 * so it avoids colliding with bars that rise above `minThresholdGrams`.
 */
export function pickEuReferenceLabelSide(
  values: readonly number[],
  plotWidth: number,
  barWidth: number,
  labelWidth: number,
  minThresholdGrams: number,
): "left" | "right" {
  const count = values.length;
  if (count === 0 || plotWidth <= 0 || labelWidth <= 0) return "right";
  const step = plotWidth / count;
  const leftZoneEnd = labelWidth + 1;
  const rightZoneStart = plotWidth - labelWidth - 1;
  let leftHits = 0;
  let rightHits = 0;

  for (let idx = 0; idx < count; idx += 1) {
    const val = values[idx] ?? 0;
    if (val <= minThresholdGrams) continue;
    const cx = step * idx + step / 2;
    const x0 = cx - barWidth / 2;
    const x1 = cx + barWidth / 2;
    if (x0 < leftZoneEnd) leftHits += 1;
    if (x1 > rightZoneStart) rightHits += 1;
  }

  if (rightHits === 0) return "right";
  if (leftHits === 0) return "left";
  return leftHits <= rightHits ? "left" : "right";
}
