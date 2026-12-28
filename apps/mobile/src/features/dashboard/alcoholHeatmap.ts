import {
  alcoholGramsToStandardDrinks,
  daysBetweenDateKeys,
  DEFAULT_STANDARD_DRINK_GRAMS,
  isValidCalendarDateKey,
  parseDateKey,
  roundMacro,
  shiftDateKey,
  weekdayIndexFromDateKey,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type StandardDrinkGrams,
} from "@diana/contracts";

export type AlcoholHeatmapRange = "3m" | "6m" | "1y" | "all";
export type AlcoholHeatmapCellState = "future" | "unlogged" | "clean" | 1 | 2 | 3 | 4;

export interface AlcoholHeatmapDay {
  dateKey: DateKey;
  state: AlcoholHeatmapCellState;
  alcoholGrams: number;
  standardDrinks: number;
  hasEntries: boolean;
  isFasting: boolean;
}

export interface AlcoholHeatmapWeek {
  weekStartKey: DateKey;
  monthLabel: string | null;
  days: readonly AlcoholHeatmapDay[];
}

export interface AlcoholHeatmapData {
  range: AlcoholHeatmapRange;
  weeks: readonly AlcoholHeatmapWeek[];
  weekCount: number;
  startDateKey: DateKey;
  endDateKey: DateKey;
  spanDays: number;
  alcoholDays: number;
  loggedDays: number;
  totalAlcoholGrams: number;
  totalStandardDrinks: number;
  avgGramsPerMonth: number;
  avgDrinksPerMonth: number;
  avgGramsPerYear: number;
  avgDrinksPerYear: number;
  defaultSelectedDateKey: DateKey;
}

const MIN_WEEKS = 13;
const DAYS_PER_YEAR = 365.25;
const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;

const RANGE_WEEKS: Record<Exclude<AlcoholHeatmapRange, "all">, number> = {
  "3m": 13,
  "6m": 26,
  "1y": 52,
};

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function formatAlcoholGrams(grams: number): string {
  const rounded = roundMacro(grams);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function formatDrinks(drinks: number): string {
  const label = drinks === 1 ? "drink" : "drinks";
  return `${drinks} ${label}`;
}

export function formatStreakDays(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

function mondayOfWeek(dateKey: DateKey): DateKey {
  return shiftDateKey(dateKey, -weekdayIndexFromDateKey(dateKey));
}

function classifyAlcoholLevel(rawStandardDrinks: number): 1 | 2 | 3 | 4 {
  if (rawStandardDrinks <= 1.5) return 1;
  if (rawStandardDrinks <= 3) return 2;
  if (rawStandardDrinks <= 5) return 3;
  return 4;
}

function formatMonthLabel(monthIndex: number, year: number, includeYear: boolean): string {
  const name = MONTH_SHORT[monthIndex] ?? "";
  return includeYear ? `${name} '${String(year).slice(-2)}` : name;
}

export function buildAlcoholHeatmap(
  entries: readonly FoodEntry[],
  dayFlags: Readonly<Record<string, DayLogFlag>> | undefined,
  endDateKey: DateKey,
  range: AlcoholHeatmapRange,
  standardDrinkGrams: StandardDrinkGrams = DEFAULT_STANDARD_DRINK_GRAMS,
): AlcoholHeatmapData {
  const alcoholByDate = new Map<DateKey, number>();
  const entryDates = new Set<DateKey>();
  let earliestHistoryDate: DateKey | null = null;

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date > endDateKey) continue;
    entryDates.add(entry.date);
    if (earliestHistoryDate === null || entry.date < earliestHistoryDate) {
      earliestHistoryDate = entry.date;
    }
    const alcohol = entry.alcohol ?? 0;
    if (alcohol > 0) {
      alcoholByDate.set(entry.date, (alcoholByDate.get(entry.date) ?? 0) + alcohol);
    }
  }

  const fastingDates = new Set<DateKey>();
  if (dayFlags) {
    for (const [date, flag] of Object.entries(dayFlags)) {
      if (flag !== "fasting") continue;
      if (!isValidCalendarDateKey(date)) continue;
      if (date > endDateKey) continue;
      fastingDates.add(date);
      if (earliestHistoryDate === null || date < earliestHistoryDate) {
        earliestHistoryDate = date;
      }
    }
  }

  const lastMonday = mondayOfWeek(endDateKey);
  let weekCount: number;
  if (range === "all") {
    if (earliestHistoryDate !== null) {
      const earliestMonday = mondayOfWeek(earliestHistoryDate);
      const rawWeeks = Math.floor(daysBetweenDateKeys(earliestMonday, lastMonday) / 7) + 1;
      weekCount = Math.max(MIN_WEEKS, rawWeeks);
    } else {
      weekCount = MIN_WEEKS;
    }
  } else {
    weekCount = RANGE_WEEKS[range];
  }

  const gridStartMonday = shiftDateKey(lastMonday, -(weekCount - 1) * 7);
  // Clamp the averaging start date to earliestHistoryDate when the user's history is shorter
  // than the selected window so fixed ranges (e.g. 1Y) do not dilute monthly/yearly averages.
  const startDateKey: DateKey =
    earliestHistoryDate !== null && earliestHistoryDate > gridStartMonday ? earliestHistoryDate : gridStartMonday;

  const firstYear = parseDateKey(gridStartMonday).getFullYear();
  const endYear = parseDateKey(endDateKey).getFullYear();
  const spansMultipleYears = firstYear !== endYear;

  const weeks: AlcoholHeatmapWeek[] = [];
  let alcoholDays = 0;
  let loggedDays = 0;
  let rawTotalAlcoholGrams = 0;
  let latestAlcoholDateKey: DateKey | null = null;
  let lastLabeledWeekIdx = -10;

  for (let w = 0; w < weekCount; w += 1) {
    const weekStartKey = shiftDateKey(gridStartMonday, w * 7);
    const days: AlcoholHeatmapDay[] = [];
    let newMonthStartDate: Date | null = null;

    for (let d = 0; d < 7; d += 1) {
      const dateKey = shiftDateKey(weekStartKey, d);
      if (dateKey > endDateKey) {
        days.push({
          dateKey,
          state: "future",
          alcoholGrams: 0,
          standardDrinks: 0,
          hasEntries: false,
          isFasting: false,
        });
        continue;
      }

      const parsed = parseDateKey(dateKey);
      if (parsed.getDate() === 1) {
        newMonthStartDate = parsed;
      }

      const rawGrams = alcoholByDate.get(dateKey) ?? 0;
      const alcoholGrams = roundMacro(rawGrams);
      const hasEntries = entryDates.has(dateKey);
      const isFasting = fastingDates.has(dateKey);
      const standardDrinks = alcoholGrams > 0 ? alcoholGramsToStandardDrinks(alcoholGrams, standardDrinkGrams) : 0;

      let state: AlcoholHeatmapCellState;
      if (alcoholGrams > 0) {
        state = classifyAlcoholLevel(rawGrams / standardDrinkGrams);
        alcoholDays += 1;
        rawTotalAlcoholGrams += rawGrams;
        latestAlcoholDateKey = dateKey;
      } else if (hasEntries || isFasting) {
        state = "clean";
      } else {
        state = "unlogged";
      }

      if (hasEntries || isFasting) {
        loggedDays += 1;
      }

      days.push({
        dateKey,
        state,
        alcoholGrams,
        standardDrinks,
        hasEntries,
        isFasting,
      });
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

  const totalAlcoholGrams = roundMacro(rawTotalAlcoholGrams);
  const totalStandardDrinks = alcoholGramsToStandardDrinks(totalAlcoholGrams, standardDrinkGrams);
  const spanDays = Math.max(1, daysBetweenDateKeys(startDateKey, endDateKey) + 1);
  const effectiveMonths = Math.max(1, spanDays / DAYS_PER_MONTH);
  const effectiveYears = Math.max(1 / 12, spanDays / DAYS_PER_YEAR);

  const avgGramsPerMonth = roundMacro(totalAlcoholGrams / effectiveMonths);
  const avgDrinksPerMonth = alcoholGramsToStandardDrinks(avgGramsPerMonth, standardDrinkGrams);
  const avgGramsPerYear = roundMacro(totalAlcoholGrams / effectiveYears);
  const avgDrinksPerYear = alcoholGramsToStandardDrinks(avgGramsPerYear, standardDrinkGrams);

  return {
    range,
    weeks,
    weekCount,
    startDateKey,
    endDateKey,
    spanDays,
    alcoholDays,
    loggedDays,
    totalAlcoholGrams,
    totalStandardDrinks,
    avgGramsPerMonth,
    avgDrinksPerMonth,
    avgGramsPerYear,
    avgDrinksPerYear,
    defaultSelectedDateKey: latestAlcoholDateKey ?? endDateKey,
  };
}
