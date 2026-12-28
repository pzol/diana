import { daysBetweenDateKeys, type DateKey, type WeightSource } from "@diana/contracts";
import { formatShortDate } from "./formatters";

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
};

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
}): TrendChartGeometry | null {
  const { points, chartWidth, chartHeight, padTop, padBottom, padLeft, padRight, clampMinZero, formatAxisLabel } =
    params;
  const firstPoint = points[0];
  const lastPoint = points[points.length - 1];
  if (!firstPoint || !lastPoint || points.length < 2 || chartWidth <= padLeft + padRight + 20) {
    return null;
  }

  const firstDate = firstPoint.date;
  const lastDate = lastPoint.date;
  const totalDays = Math.max(1, daysBetweenDateKeys(firstDate, lastDate));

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
    lastDateLabel: formatShortDate(lastDate),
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
