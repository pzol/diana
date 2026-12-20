import { roundKcal, roundMacro, shiftDateKey, sumMacros } from "./nutrition";
import type { DateKey, FoodEntry } from "./schemas";

export type DailyTrendPoint = {
  dateKey: DateKey;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  emaKcal: number | null;
  hasEntries: boolean;
};

export type DailyTrendSummary = {
  points: DailyTrendPoint[];
  latestEmaKcal: number | null;
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  loggedDays: number;
};

/**
 * Computes daily calorie & macro totals for `windowDays` ending at `endDateKey` (inclusive)
 * alongside a smoothed exponential moving average (default 7-day EMA, alpha = 2 / (span + 1)).
 *
 * Includes a 21-day warm-up prefix before the visible window so the EMA starts smoothly.
 * Days with no logged entries carry forward the previous EMA rather than crashing to zero.
 */
export function computeDailySeriesWithEma(
  entries: readonly FoodEntry[],
  endDateKey: DateKey,
  windowDays = 7,
  emaSpan = 7,
): DailyTrendSummary {
  const safeWindow = Math.max(1, Math.min(90, Math.floor(windowDays)));
  const safeSpan = Math.max(2, Math.floor(emaSpan));
  const alpha = 2 / (safeSpan + 1);
  const warmupDays = safeSpan * 3;

  const grouped = new Map<DateKey, FoodEntry[]>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    const list = grouped.get(entry.date);
    if (list) list.push(entry);
    else grouped.set(entry.date, [entry]);
  }

  const totalSpan = safeWindow + warmupDays;
  let runningEma: number | null = null;
  const points: DailyTrendPoint[] = [];

  for (let offset = -(totalSpan - 1); offset <= 0; offset += 1) {
    const dateKey = shiftDateKey(endDateKey, offset);
    const dayEntries = grouped.get(dateKey) ?? [];
    const hasEntries = dayEntries.length > 0;
    const macros = hasEntries ? sumMacros(dayEntries) : { kcal: 0, protein: 0, fat: 0, carbs: 0 };

    if (hasEntries && macros.kcal > 0) {
      runningEma = runningEma === null ? macros.kcal : alpha * macros.kcal + (1 - alpha) * runningEma;
    }

    const inWindow = offset >= -(safeWindow - 1);
    if (inWindow) {
      points.push({
        dateKey,
        kcal: macros.kcal,
        protein: macros.protein,
        fat: macros.fat,
        carbs: macros.carbs,
        emaKcal: runningEma !== null ? roundKcal(runningEma) : null,
        hasEntries,
      });
    }
  }

  const loggedPoints = points.filter((p) => p.hasEntries && p.kcal > 0);
  const loggedDays = loggedPoints.length;
  const divisor = Math.max(1, loggedDays);

  let sumK = 0;
  let sumP = 0;
  let sumF = 0;
  let sumC = 0;
  for (const p of loggedPoints) {
    sumK += p.kcal;
    sumP += p.protein;
    sumF += p.fat;
    sumC += p.carbs;
  }

  const lastPoint = points[points.length - 1];
  return {
    points,
    latestEmaKcal: lastPoint?.emaKcal ?? null,
    avgKcal: loggedDays > 0 ? roundKcal(sumK / divisor) : 0,
    avgProtein: loggedDays > 0 ? roundMacro(sumP / divisor) : 0,
    avgFat: loggedDays > 0 ? roundMacro(sumF / divisor) : 0,
    avgCarbs: loggedDays > 0 ? roundMacro(sumC / divisor) : 0,
    loggedDays,
  };
}
