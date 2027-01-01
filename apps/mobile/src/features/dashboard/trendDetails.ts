import { daysBetweenDateKeys, type BowelEntry, type DateKey, type WeightSource } from "@diana/contracts";
import { fixedColors } from "@/ui/tokens";
import { formatShortDate } from "./formatters";

export const BOWEL_DOT_COLOR = fixedColors.bowelDot;
export const BOWEL_DOT_HALO_COLOR = fixedColors.bowelDotHalo;
export const BOWEL_STRIP_HEIGHT = 16;
export const BOWEL_STRIP_BASELINE_OFFSET = 22;

export type BowelDotCoord = {
  date: DateKey;
  x: number;
  count: number;
};

export type BowelDotRadii = {
  single: number;
  multi: number;
  halo: number;
};

export type BowelStripLayout = {
  dots: BowelDotCoord[];
  hasStrip: boolean;
  radii: BowelDotRadii;
  chartHeight: number;
  padBottom: number;
  stripY: number;
};

export type TrendRangeDays = 7 | 30 | 90 | 0;

export const TREND_RANGE_OPTIONS: readonly { id: TrendRangeDays; label: string }[] = [
  { id: 7, label: "7D" },
  { id: 30, label: "30D" },
  { id: 90, label: "90D" },
  { id: 0, label: "ALL" },
];

export type TrendSeriesPoint = {
  date: DateKey;
  value: number;
  trend: number;
  source: WeightSource;
};

export type TrendWindowStats = {
  low: number;
  high: number;
  avg: number;
  change: number | null;
};

export type TrendHistoryItem = {
  date: DateKey;
  value: number;
  deltaFromPrev: number | null;
  source: WeightSource;
};

export type TrendChartCarryForward = {
  x1: number;
  x2: number;
  y: number;
};

type TrendChartGeometry = {
  coords: { date: DateKey; x: number; rawY: number; trendY: number }[];
  lastCoord: { date: DateKey; x: number; rawY: number; trendY: number };
  trendPath: string;
  minLabel: string;
  maxLabel: string;
  topY: number;
  bottomY: number;
  showBottomAxis: boolean;
  firstDateLabel: string;
  lastDateLabel: string;
  carryForward: TrendChartCarryForward | null;
};

function resolveAxisEndDate(lastDate: DateKey, extendToDate?: DateKey): DateKey {
  return extendToDate && extendToDate > lastDate ? extendToDate : lastDate;
}

export function getSignedDeltaColor(delta: number | null): "textMuted" | "primary" | "warning" {
  const safe = delta !== null && Math.abs(delta) < 0.05 ? 0 : delta;
  if (safe === null || safe === 0) return "textMuted";
  return safe < 0 ? "primary" : "warning";
}

export function filterTrendPointsByRange<T extends { date: DateKey }>(
  points: readonly T[],
  range: TrendRangeDays,
): T[] {
  if (range === 0 || points.length <= 1) {
    return [...points];
  }
  const latestPoint = points[points.length - 1];
  if (!latestPoint) {
    return [];
  }
  return points.filter((pt) => daysBetweenDateKeys(pt.date, latestPoint.date) <= range);
}

export function computeTrendWindowStats(
  points: readonly TrendSeriesPoint[],
  roundDelta: (val: number) => number,
): TrendWindowStats | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) {
    return null;
  }

  let low = first.value;
  let high = low;
  let sum = 0;

  for (const pt of points) {
    if (pt.value < low) low = pt.value;
    if (pt.value > high) high = pt.value;
    sum += pt.value;
  }

  const avg = Math.round((sum / points.length) * 10) / 10;
  const change = points.length >= 2 ? roundDelta(last.value - first.value) : null;

  return { low, high, avg, change };
}

export function buildRecentTrendHistory(
  allPoints: readonly TrendSeriesPoint[],
  rangePoints: readonly TrendSeriesPoint[],
  roundDelta: (val: number) => number,
  limit = 10,
): TrendHistoryItem[] {
  if (limit <= 0 || rangePoints.length === 0) {
    return [];
  }

  const offset = allPoints.length - rangePoints.length;
  const startIndex = Math.max(0, rangePoints.length - limit);
  const items: TrendHistoryItem[] = [];

  for (let i = rangePoints.length - 1; i >= startIndex; i -= 1) {
    const pt = rangePoints[i];
    if (!pt) continue;
    const allIndex = offset + i;
    const prev = allIndex > 0 ? allPoints[allIndex - 1] : undefined;
    const deltaFromPrev = prev ? roundDelta(pt.value - prev.value) : null;
    items.push({
      date: pt.date,
      value: pt.value,
      deltaFromPrev,
      source: pt.source,
    });
  }

  return items;
}

export function computeTrendChartGeometry(params: {
  points: readonly TrendSeriesPoint[];
  chartWidth: number;
  chartHeight: number;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  clampMinZero?: boolean;
  formatAxisLabel: (val: number) => string;
  extendToDate?: DateKey;
}): TrendChartGeometry | null {
  const {
    points,
    chartWidth,
    chartHeight,
    padTop,
    padBottom,
    padLeft,
    padRight,
    clampMinZero,
    formatAxisLabel,
    extendToDate,
  } = params;
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  if (!firstPoint || !lastPoint || points.length < 2 || chartWidth <= padLeft + padRight + 20) {
    return null;
  }

  const firstDate = firstPoint.date;
  const lastDate = lastPoint.date;
  const axisEndDate = resolveAxisEndDate(lastDate, extendToDate);
  const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, axisEndDate));

  const allValues = points.flatMap((pt) => [pt.value, pt.trend]);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const pad = Math.max(0.4, (rawMax - rawMin) * 0.18);
  const minVal = clampMinZero ? Math.max(0, rawMin - pad) : rawMin - pad;
  const maxVal = rawMax + pad;
  const span = Math.max(0.5, maxVal - minVal);

  const innerW = chartWidth - padLeft - padRight;
  const innerH = chartHeight - padTop - padBottom;

  const toX = (date: DateKey) => padLeft + (daysBetweenDateKeys(firstDate, date) / totalDays) * innerW;
  const toY = (val: number) => padTop + (1 - (val - minVal) / span) * innerH;

  const coords = points.map((pt) => ({
    date: pt.date,
    x: toX(pt.date),
    rawY: toY(pt.value),
    trendY: toY(pt.trend),
  }));

  const lastCoord = coords[coords.length - 1];
  if (!lastCoord) {
    return null;
  }

  const trendPath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.trendY.toFixed(1)}`)
    .join(" ");

  const topY = toY(rawMax);
  const bottomY = toY(rawMin);

  const carryForward: TrendChartCarryForward | null =
    axisEndDate > lastDate
      ? {
          x1: lastCoord.x,
          x2: padLeft + innerW,
          y: lastCoord.trendY,
        }
      : null;

  return {
    coords,
    lastCoord,
    trendPath,
    minLabel: formatAxisLabel(rawMin),
    maxLabel: formatAxisLabel(rawMax),
    topY,
    bottomY,
    showBottomAxis: bottomY - topY >= 16,
    firstDateLabel: formatShortDate(firstDate),
    lastDateLabel: formatShortDate(axisEndDate),
    carryForward,
  };
}

export function formatWeightSourceLabel(source: WeightSource, isIos: boolean): string {
  switch (source) {
    case "health-connect":
      return isIos ? "Apple Health" : "Health Connect";
    case "manual":
      return "Manual";
  }
}

export function countBowelEntriesByDate(entries: readonly Pick<BowelEntry, "date">[]): Record<DateKey, number> {
  const counts: Record<DateKey, number> = {};
  for (const entry of entries) {
    counts[entry.date] = (counts[entry.date] ?? 0) + 1;
  }
  return counts;
}

export function computeBowelStripDots(params: {
  bowelCountsByDate?: Readonly<Record<DateKey, number>>;
  firstDate: DateKey;
  lastDate: DateKey;
  chartWidth: number;
  padLeft: number;
  padRight: number;
}): BowelDotCoord[] {
  const { bowelCountsByDate, firstDate, lastDate, chartWidth, padLeft, padRight } = params;
  if (!bowelCountsByDate || chartWidth <= padLeft + padRight + 20 || firstDate > lastDate) {
    return [];
  }

  const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, lastDate));
  const innerW = chartWidth - padLeft - padRight;

  return Object.entries(bowelCountsByDate)
    .filter(([date, count]) => count > 0 && date >= firstDate && date <= lastDate)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, count]) => {
      const dateKey = date as DateKey;
      return {
        date: dateKey,
        x: padLeft + (daysBetweenDateKeys(firstDate, dateKey) / totalDays) * innerW,
        count,
      };
    });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getBowelDotRadii(innerWidth: number, totalDays: number): BowelDotRadii {
  const safeDays = Math.max(1, totalDays);
  const pxPerDay = Math.max(0, innerWidth) / safeDays;
  return {
    single: clamp(pxPerDay * 0.42, 0.9, 3),
    multi: clamp(pxPerDay * 0.48, 1.2, 3.6),
    halo: clamp(pxPerDay * 0.72, 2.0, 5.5),
  };
}

export function computeBowelStripLayout(params: {
  points: readonly { date: DateKey }[];
  bowelCountsByDate?: Readonly<Record<DateKey, number>>;
  chartWidth: number;
  baseHeight: number;
  basePadBottom: number;
  padLeft: number;
  padRight: number;
  extendToDate?: DateKey;
}): BowelStripLayout {
  const { points, bowelCountsByDate, chartWidth, baseHeight, basePadBottom, padLeft, padRight, extendToDate } = params;
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  const axisEndDate = lastPoint ? resolveAxisEndDate(lastPoint.date, extendToDate) : undefined;
  const dots =
    firstPoint && axisEndDate && points.length >= 2
      ? computeBowelStripDots({
          bowelCountsByDate,
          firstDate: firstPoint.date,
          lastDate: axisEndDate,
          chartWidth,
          padLeft,
          padRight,
        })
      : [];
  const hasStrip = dots.length > 0;
  const extraHeight = hasStrip ? BOWEL_STRIP_HEIGHT : 0;
  const chartHeight = baseHeight + extraHeight;
  const padBottom = basePadBottom + extraHeight;
  const totalDays = firstPoint && axisEndDate ? Math.max(1, daysBetweenDateKeys(firstPoint.date, axisEndDate)) : 1;
  const innerWidth = Math.max(0, chartWidth - padLeft - padRight);

  return {
    dots,
    hasStrip,
    radii: getBowelDotRadii(innerWidth, totalDays),
    chartHeight,
    padBottom,
    stripY: chartHeight - BOWEL_STRIP_BASELINE_OFFSET,
  };
}
