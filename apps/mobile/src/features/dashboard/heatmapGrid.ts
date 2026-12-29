import {
  daysBetweenDateKeys,
  parseDateKey,
  shiftDateKey,
  weekdayIndexFromDateKey,
  type DateKey,
} from "@diana/contracts";

export type HeatmapRange = "3m" | "6m" | "1y" | "all";

export interface HeatmapWeek<TDay> {
  weekStartKey: DateKey;
  monthLabel: string | null;
  days: readonly TDay[];
}

export interface HeatmapGridBounds {
  weekCount: number;
  gridStartMonday: DateKey;
  startDateKey: DateKey;
  endDateKey: DateKey;
  spanDays: number;
  gridDays: number;
}

export interface HeatmapGridResult<TDay> extends HeatmapGridBounds {
  weeks: readonly HeatmapWeek<TDay>[];
}

export const MIN_HEATMAP_WEEKS = 13;

const RANGE_WEEKS: Record<Exclude<HeatmapRange, "all">, number> = {
  "3m": 13,
  "6m": 26,
  "1y": 52,
};

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function mondayOfWeek(dateKey: DateKey): DateKey {
  return shiftDateKey(dateKey, -weekdayIndexFromDateKey(dateKey));
}

function formatMonthLabel(monthIndex: number, year: number, includeYear: boolean): string {
  const name = MONTH_SHORT[monthIndex] ?? "";
  return includeYear ? `${name} '${String(year).slice(-2)}` : name;
}

export function resolveHeatmapGridBounds(
  endDateKey: DateKey,
  range: HeatmapRange,
  earliestHistoryDate: DateKey | null,
): HeatmapGridBounds {
  const lastMonday = mondayOfWeek(endDateKey);
  let weekCount: number;
  if (range === "all") {
    if (earliestHistoryDate !== null) {
      const earliestMonday = mondayOfWeek(earliestHistoryDate);
      const rawWeeks = Math.floor(daysBetweenDateKeys(earliestMonday, lastMonday) / 7) + 1;
      weekCount = Math.max(MIN_HEATMAP_WEEKS, rawWeeks);
    } else {
      weekCount = MIN_HEATMAP_WEEKS;
    }
  } else {
    weekCount = RANGE_WEEKS[range];
  }

  const gridStartMonday = shiftDateKey(lastMonday, -(weekCount - 1) * 7);
  // Clamp the averaging start date to earliestHistoryDate when the user's history is shorter
  // than the selected window so fixed ranges (e.g. 1Y) do not dilute period averages.
  const startDateKey: DateKey =
    earliestHistoryDate !== null && earliestHistoryDate > gridStartMonday ? earliestHistoryDate : gridStartMonday;
  const spanDays = Math.max(1, daysBetweenDateKeys(startDateKey, endDateKey) + 1);
  const gridDays = Math.max(1, daysBetweenDateKeys(gridStartMonday, endDateKey) + 1);

  return {
    weekCount,
    gridStartMonday,
    startDateKey,
    endDateKey,
    spanDays,
    gridDays,
  };
}

export function buildHeatmapGrid<TDay>(
  bounds: HeatmapGridBounds,
  buildDay: (dateKey: DateKey, isFuture: boolean) => TDay,
): HeatmapGridResult<TDay> {
  const { weekCount, gridStartMonday, endDateKey } = bounds;
  const firstYear = parseDateKey(gridStartMonday).getFullYear();
  const endYear = parseDateKey(endDateKey).getFullYear();
  const spansMultipleYears = firstYear !== endYear;

  const weeks: HeatmapWeek<TDay>[] = [];
  let lastLabeledWeekIdx = -10;

  for (let w = 0; w < weekCount; w += 1) {
    const weekStartKey = shiftDateKey(gridStartMonday, w * 7);
    const days: TDay[] = [];
    let newMonthStartDate: Date | null = null;

    for (let d = 0; d < 7; d += 1) {
      const dateKey = shiftDateKey(weekStartKey, d);
      const isFuture = dateKey > endDateKey;
      if (!isFuture) {
        const parsed = parseDateKey(dateKey);
        if (parsed.getDate() === 1) {
          newMonthStartDate = parsed;
        }
      }
      days.push(buildDay(dateKey, isFuture));
    }

    let monthLabel: string | null = null;
    if (newMonthStartDate !== null) {
      const month = newMonthStartDate.getMonth();
      const year = newMonthStartDate.getFullYear();
      const clearedWeekZero = w <= 2 && lastLabeledWeekIdx === 0;
      if (clearedWeekZero && weeks[0]) {
        weeks[0] = { ...weeks[0], monthLabel: null };
      }
      if (clearedWeekZero || w - lastLabeledWeekIdx >= 3) {
        const includeYear = spansMultipleYears && (month === 0 || w === 0 || clearedWeekZero);
        monthLabel = formatMonthLabel(month, year, includeYear);
        lastLabeledWeekIdx = w;
      }
    } else if (w === 0) {
      const d0 = parseDateKey(weekStartKey);
      monthLabel = formatMonthLabel(d0.getMonth(), d0.getFullYear(), spansMultipleYears);
      lastLabeledWeekIdx = 0;
    }

    weeks.push({
      weekStartKey,
      monthLabel,
      days,
    });
  }

  return {
    ...bounds,
    weeks,
  };
}
