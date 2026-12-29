import {
  compareBowelEntries,
  computeBowelTrends,
  daysBetweenDateKeys,
  getBristolCategory,
  getBristolCategoryForAvg,
  shiftDateKey,
  type BowelEntry,
  type BowelTrendPoint,
  type BowelTrendSummary,
  type BristolCategory,
  type DateKey,
} from "@diana/contracts";
import { TREND_RANGE_OPTIONS, type TrendRangeDays } from "./trendDetails";

export type BowelDetailRange = TrendRangeDays;

export const BOWEL_DETAIL_RANGE_OPTIONS = TREND_RANGE_OPTIONS;

export type BowelQuickDatePreset = {
  id: "today" | "yesterday" | "twoDaysAgo";
  label: string;
  date: DateKey;
};

export type BowelDetailSummary = {
  totalCount: number;
  loggedDays: number;
  avgBristol: number | null;
  avgBristolCategory: BristolCategory | null;
  idealPct: number;
  avgPerDay: number;
  redFlagCount: number;
};

export type BowelDetailModel = {
  allTime: BowelDetailSummary;
  points: readonly BowelTrendPoint[];
  windowSummary: BowelTrendSummary;
  firstDate: DateKey | null;
  lastDate: DateKey | null;
  recentEntries: readonly BowelEntry[];
};

const DEFAULT_EMPTY_ALL_WINDOW_DAYS = 30;
const MIN_ALL_WINDOW_DAYS = 7;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computeBowelChartScale(points: readonly Pick<BowelTrendPoint, "count">[]): {
  maxY: number;
  ticks: number[];
} {
  let peak = 2;
  for (const pt of points) {
    if (pt.count > peak) peak = pt.count;
  }
  const maxY = peak <= 3 ? Math.max(2, peak) : Math.ceil(peak / 2) * 2;
  const midY = Math.round(maxY / 2);
  const ticks = midY > 0 && midY < maxY ? [0, midY, maxY] : [0, maxY];
  return { maxY, ticks };
}

export function computeBowelBarLayout(
  pointCount: number,
  plotW: number,
): { step: number; barW: number; barRadius: number } {
  const safeCount = Math.max(1, pointCount);
  const step = plotW / safeCount;
  const rawBarW = safeCount <= 7 ? Math.min(26, step * 0.56) : safeCount <= 31 ? Math.max(4, step * 0.64) : step * 0.72;
  const barW = Math.min(step, Math.max(0.75, rawBarW));
  const barRadius = safeCount <= 7 ? 4 : safeCount <= 31 ? 2 : barW >= 2 ? 1 : 0;
  return { step, barW, barRadius };
}

export function stepBowelDateKey(dateKey: DateKey, deltaDays: number, maxDate: DateKey): DateKey {
  const shifted = shiftDateKey(dateKey, deltaDays);
  return shifted > maxDate ? maxDate : shifted;
}

export function getBowelQuickDatePresets(todayDate: DateKey): readonly BowelQuickDatePreset[] {
  return [
    { id: "today", label: "Today", date: todayDate },
    { id: "yesterday", label: "Yesterday", date: shiftDateKey(todayDate, -1) },
    { id: "twoDaysAgo", label: "2d ago", date: shiftDateKey(todayDate, -2) },
  ];
}

export function sortBowelEntriesNewestFirst(entries: readonly BowelEntry[]): BowelEntry[] {
  return [...entries].sort((a, b) => compareBowelEntries(b, a));
}

function computeAllTimeSummary(entries: readonly BowelEntry[], todayDate: DateKey): BowelDetailSummary {
  const totalCount = entries.length;
  if (totalCount === 0) {
    return {
      totalCount: 0,
      loggedDays: 0,
      avgBristol: null,
      avgBristolCategory: null,
      idealPct: 0,
      avgPerDay: 0,
      redFlagCount: 0,
    };
  }

  const loggedDateSet = new Set<DateKey>();
  let earliestDate: DateKey | null = null;
  let bristolSum = 0;
  let idealCount = 0;
  let redFlagCount = 0;

  for (const entry of entries) {
    loggedDateSet.add(entry.date);
    if (earliestDate === null || entry.date < earliestDate) {
      earliestDate = entry.date;
    }
    bristolSum += entry.bristolType;
    if (getBristolCategory(entry.bristolType) === "ideal") {
      idealCount += 1;
    }
    if (entry.blood || entry.mucus) {
      redFlagCount += 1;
    }
  }

  const avgBristol = round1(bristolSum / totalCount);
  const avgBristolCategory = getBristolCategoryForAvg(avgBristol);
  const spanDays = earliestDate !== null ? Math.max(1, daysBetweenDateKeys(earliestDate, todayDate) + 1) : 1;

  return {
    totalCount,
    loggedDays: loggedDateSet.size,
    avgBristol,
    avgBristolCategory,
    idealPct: Math.round((idealCount / totalCount) * 100),
    avgPerDay: round1(totalCount / spanDays),
    redFlagCount,
  };
}

function resolveAllWindow(
  entries: readonly BowelEntry[],
  todayDate: DateKey,
): { endDate: DateKey; windowDays: number } {
  let earliest: DateKey | null = null;
  let latest: DateKey = todayDate;
  for (const entry of entries) {
    if (earliest === null || entry.date < earliest) {
      earliest = entry.date;
    }
    if (entry.date > latest) {
      latest = entry.date;
    }
  }

  if (earliest === null) {
    return { endDate: todayDate, windowDays: DEFAULT_EMPTY_ALL_WINDOW_DAYS };
  }

  return {
    endDate: latest,
    windowDays: Math.max(MIN_ALL_WINDOW_DAYS, daysBetweenDateKeys(earliest, latest) + 1),
  };
}

export function buildBowelDetailModel(
  entries: readonly BowelEntry[],
  range: BowelDetailRange,
  todayDate: DateKey,
): BowelDetailModel {
  const { endDate, windowDays } =
    range === 0 ? resolveAllWindow(entries, todayDate) : { endDate: todayDate, windowDays: range };
  const allTime = computeAllTimeSummary(entries, endDate);
  const trends = computeBowelTrends(entries, windowDays, endDate);

  const firstPoint = trends.points[0];
  const lastPoint = trends.points[trends.points.length - 1];
  const firstDate = firstPoint?.date ?? null;
  const lastDate = lastPoint?.date ?? null;

  const inWindowEntries =
    firstDate !== null && lastDate !== null
      ? entries.filter((entry) => entry.date >= firstDate && entry.date <= lastDate)
      : [];

  return {
    allTime,
    points: trends.points,
    windowSummary: trends.summary,
    firstDate,
    lastDate,
    recentEntries: sortBowelEntriesNewestFirst(inWindowEntries),
  };
}
