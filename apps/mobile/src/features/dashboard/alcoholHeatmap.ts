import {
  alcoholGramsToStandardDrinks,
  DEFAULT_STANDARD_DRINK_GRAMS,
  isValidCalendarDateKey,
  roundMacro,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type StandardDrinkGrams,
} from "@diana/contracts";
import { buildHeatmapGrid, resolveHeatmapGridBounds, type HeatmapRange, type HeatmapWeek } from "./heatmapGrid";

export type AlcoholHeatmapRange = HeatmapRange;
export type AlcoholHeatmapCellState = "future" | "unlogged" | "clean" | 1 | 2 | 3 | 4;

export interface AlcoholHeatmapDay {
  dateKey: DateKey;
  state: AlcoholHeatmapCellState;
  alcoholGrams: number;
  standardDrinks: number;
  hasEntries: boolean;
  isFasting: boolean;
}

export type AlcoholHeatmapWeek = HeatmapWeek<AlcoholHeatmapDay>;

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

const DAYS_PER_YEAR = 365.25;
const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;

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

function classifyAlcoholLevel(rawStandardDrinks: number): 1 | 2 | 3 | 4 {
  if (rawStandardDrinks <= 1.5) return 1;
  if (rawStandardDrinks <= 3) return 2;
  if (rawStandardDrinks <= 5) return 3;
  return 4;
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

  const bounds = resolveHeatmapGridBounds(endDateKey, range, earliestHistoryDate);
  let alcoholDays = 0;
  let loggedDays = 0;
  let rawTotalAlcoholGrams = 0;
  let latestAlcoholDateKey: DateKey | null = null;

  const grid = buildHeatmapGrid<AlcoholHeatmapDay>(bounds, (dateKey, isFuture) => {
    if (isFuture) {
      return {
        dateKey,
        state: "future",
        alcoholGrams: 0,
        standardDrinks: 0,
        hasEntries: false,
        isFasting: false,
      };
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

    return {
      dateKey,
      state,
      alcoholGrams,
      standardDrinks,
      hasEntries,
      isFasting,
    };
  });

  const totalAlcoholGrams = roundMacro(rawTotalAlcoholGrams);
  const totalStandardDrinks = alcoholGramsToStandardDrinks(totalAlcoholGrams, standardDrinkGrams);
  const effectiveMonths = Math.max(1, grid.spanDays / DAYS_PER_MONTH);
  const effectiveYears = Math.max(1 / 12, grid.spanDays / DAYS_PER_YEAR);

  const avgGramsPerMonth = roundMacro(totalAlcoholGrams / effectiveMonths);
  const avgDrinksPerMonth = alcoholGramsToStandardDrinks(avgGramsPerMonth, standardDrinkGrams);
  const avgGramsPerYear = roundMacro(totalAlcoholGrams / effectiveYears);
  const avgDrinksPerYear = alcoholGramsToStandardDrinks(avgGramsPerYear, standardDrinkGrams);

  return {
    range,
    weeks: grid.weeks,
    weekCount: grid.weekCount,
    startDateKey: grid.startDateKey,
    endDateKey: grid.endDateKey,
    spanDays: grid.spanDays,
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
