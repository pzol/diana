import { computeBowelTrends, type BowelEntry, type BristolCategory, type DateKey } from "@diana/contracts";
import { buildHeatmapGrid, resolveHeatmapGridBounds, type HeatmapRange, type HeatmapWeek } from "./heatmapGrid";

export type BowelHeatmapRange = HeatmapRange;
export type BowelHeatmapCellState = "future" | "unlogged" | "logged";
export type BowelHeatmapIntensity = 0 | 1 | 2;

export interface BowelHeatmapDay {
  dateKey: DateKey;
  state: BowelHeatmapCellState;
  count: number;
  intensity: BowelHeatmapIntensity;
  avgBristol: number | null;
  category: BristolCategory | null;
  hasRedFlag: boolean;
  entries: readonly BowelEntry[];
}

export type BowelHeatmapWeek = HeatmapWeek<BowelHeatmapDay>;

export interface BowelHeatmapData {
  range: BowelHeatmapRange;
  weeks: readonly BowelHeatmapWeek[];
  weekCount: number;
  startDateKey: DateKey;
  endDateKey: DateKey;
  spanDays: number;
  loggedDays: number;
  totalEntries: number;
  idealPct: number;
  avgBristol: number | null;
  avgPerWeek: number;
  redFlagCount: number;
  currentIdealStreak: number;
  longestIdealStreak: number;
  defaultSelectedDateKey: DateKey;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function buildBowelHeatmap(
  entries: readonly BowelEntry[],
  range: BowelHeatmapRange,
  todayDate: DateKey,
): BowelHeatmapData {
  let earliestHistoryDate: DateKey | null = null;
  for (const entry of entries) {
    if (entry.date > todayDate) continue;
    if (earliestHistoryDate === null || entry.date < earliestHistoryDate) {
      earliestHistoryDate = entry.date;
    }
  }

  const bounds = resolveHeatmapGridBounds(todayDate, range, earliestHistoryDate);
  const trends = computeBowelTrends(entries, bounds.gridDays, todayDate);
  const pointByDate = new Map(trends.points.map((pt) => [pt.date, pt]));

  let latestLoggedDateKey: DateKey | null = null;
  const grid = buildHeatmapGrid<BowelHeatmapDay>(bounds, (dateKey, isFuture) => {
    if (isFuture) {
      return {
        dateKey,
        state: "future",
        count: 0,
        intensity: 0,
        avgBristol: null,
        category: null,
        hasRedFlag: false,
        entries: [],
      };
    }

    const pt = pointByDate.get(dateKey);
    if (!pt || pt.count === 0) {
      return {
        dateKey,
        state: "unlogged",
        count: 0,
        intensity: 0,
        avgBristol: null,
        category: null,
        hasRedFlag: false,
        entries: [],
      };
    }

    latestLoggedDateKey = dateKey;
    return {
      dateKey,
      state: "logged",
      count: pt.count,
      intensity: pt.count >= 2 ? 2 : 1,
      avgBristol: pt.avgBristol,
      category: pt.category,
      hasRedFlag: pt.hasRedFlag,
      entries: pt.entries,
    };
  });

  const effectiveWeeks = Math.max(1, grid.spanDays / 7);
  const { summary } = trends;

  return {
    range,
    weeks: grid.weeks,
    weekCount: grid.weekCount,
    startDateKey: grid.startDateKey,
    endDateKey: grid.endDateKey,
    spanDays: grid.spanDays,
    loggedDays: summary.loggedDays,
    totalEntries: summary.totalCount,
    idealPct: summary.idealPct,
    avgBristol: summary.avgBristol,
    avgPerWeek: round1(summary.totalCount / effectiveWeeks),
    redFlagCount: summary.redFlagCount,
    currentIdealStreak: summary.currentIdealStreak,
    longestIdealStreak: summary.longestIdealStreak,
    defaultSelectedDateKey: latestLoggedDateKey ?? todayDate,
  };
}
