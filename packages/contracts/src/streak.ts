import { daysBetweenDateKeys } from "./goalPlanner";
import { parseDateKey, shiftDateKey } from "./nutrition";
import type { DateKey, DayLogFlagsMap, FoodEntry } from "./schemas";
import { isValidCalendarDateKey } from "./tdee";

export type LoggingStreakDayStatus = "logged" | "exempt" | "pending" | "missed";
export type LoggingStreakTodayStatus = "logged" | "exempt" | "pending";

export type LoggingStreakRecentDay = {
  date: DateKey;
  weekdayLabel: string;
  status: LoggingStreakDayStatus;
};

export type RecoverableStreakGap = {
  gapDate: DateKey;
  restoredStreakIfLogged: number;
  restoredStreakIfExempt: number;
};

export type LoggingStreakSummary = {
  currentStreak: number;
  longestStreak: number;
  todayStatus: LoggingStreakTodayStatus;
  todayLogged: boolean;
  recoverableGap: RecoverableStreakGap | null;
  recent7Days: LoggingStreakRecentDay[];
};

export type AlcoholFreeStreakStartSource = "custom" | "first-alcohol" | "none";

export type AlcoholFreeStreakSummary = {
  currentStreak: number;
  currentStreakStart: DateKey | null;
  longestStreak: number;
  longestStreakStart: DateKey | null;
  longestStreakEnd: DateKey | null;
  effectiveStartDate: DateKey | null;
  startDateSource: AlcoholFreeStreakStartSource;
};

/**
 * Returns the earliest eaten entry date with `alcohol > 0` on or before `endDateKey`, or `null`.
 */
export function findFirstAlcoholDate(entries: readonly FoodEntry[], endDateKey: DateKey): DateKey | null {
  let earliest: DateKey | null = null;
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date > endDateKey) continue;
    if ((entry.alcohol ?? 0) <= 0) continue;
    if (earliest === null || entry.date < earliest) {
      earliest = entry.date;
    }
  }
  return earliest;
}

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;
const MAX_RECOVERABLE_GAP_AGE_DAYS = 7;
const MIN_PRIOR_STREAK_FOR_RECOVERY = 2;

export function computeLoggingStreak(
  entries: readonly FoodEntry[],
  dayLogFlags: Readonly<DayLogFlagsMap> | undefined,
  todayKey: DateKey,
): LoggingStreakSummary {
  const exemptDates = new Set<DateKey>();
  if (dayLogFlags) {
    for (const [date, flag] of Object.entries(dayLogFlags)) {
      if (date <= todayKey && flag !== undefined) {
        exemptDates.add(date);
      }
    }
  }

  const loggedDates = new Set<DateKey>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date > todayKey) continue;
    if (exemptDates.has(entry.date)) continue;
    loggedDates.add(entry.date);
  }

  const todayStatus: LoggingStreakTodayStatus = exemptDates.has(todayKey)
    ? "exempt"
    : loggedDates.has(todayKey)
      ? "logged"
      : "pending";
  const todayLogged = todayStatus === "logged";

  // Walk backward for current streak. When today is pending, start from yesterday (today grace rule).
  let currentStreak = 0;
  let cursor = todayStatus === "pending" ? shiftDateKey(todayKey, -1) : todayKey;
  while (exemptDates.has(cursor) || loggedDates.has(cursor)) {
    if (loggedDates.has(cursor)) {
      currentStreak += 1;
    }
    cursor = shiftDateKey(cursor, -1);
  }

  // `cursor` is the first missed day (< todayKey) that broke the active walk.
  let recoverableGap: RecoverableStreakGap | null = null;
  const gapAgeDays = daysBetweenDateKeys(cursor, todayKey);
  if (gapAgeDays >= 1 && gapAgeDays <= MAX_RECOVERABLE_GAP_AGE_DAYS) {
    let priorStreak = 0;
    let priorCursor = shiftDateKey(cursor, -1);
    while (exemptDates.has(priorCursor) || loggedDates.has(priorCursor)) {
      if (loggedDates.has(priorCursor)) {
        priorStreak += 1;
      }
      priorCursor = shiftDateKey(priorCursor, -1);
    }
    if (priorStreak >= MIN_PRIOR_STREAK_FOR_RECOVERY) {
      recoverableGap = {
        gapDate: cursor,
        restoredStreakIfLogged: currentStreak + 1 + priorStreak,
        restoredStreakIfExempt: currentStreak + priorStreak,
      };
    }
  }

  // Compute all-time longest streak across all active dates <= todayKey.
  const activeDatesSet = new Set<DateKey>([...loggedDates, ...exemptDates]);
  const activeDates = Array.from(activeDatesSet).sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate: DateKey | null = null;
  for (const date of activeDates) {
    if (prevDate !== null && shiftDateKey(prevDate, 1) !== date) {
      run = 0;
    }
    if (loggedDates.has(date)) {
      run += 1;
      if (run > longestStreak) {
        longestStreak = run;
      }
    }
    prevDate = date;
  }

  // Build chronological 7-day strip ending on todayKey.
  const recent7Days: LoggingStreakRecentDay[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = shiftDateKey(todayKey, offset);
    const weekdayIndex = parseDateKey(date).getDay();
    const weekdayLabel = WEEKDAY_LABELS[weekdayIndex] ?? "";
    const status: LoggingStreakDayStatus =
      offset === 0 ? todayStatus : exemptDates.has(date) ? "exempt" : loggedDates.has(date) ? "logged" : "missed";
    recent7Days.push({ date, weekdayLabel, status });
  }

  return {
    currentStreak,
    longestStreak,
    todayStatus,
    todayLogged,
    recoverableGap,
    recent7Days,
  };
}

/**
 * Computes alcohol-free streaks within `[effectiveStartDate, endDateKey]` (inclusive).
 *
 * Effective start date resolution:
 * 1. If `startDateKey` is a valid `DateKey` with `startDateKey <= endDateKey`, use it (`"custom"`).
 * 2. Otherwise, use the earliest eaten entry with `alcohol > 0` and `date <= endDateKey` (`"first-alcohol"`).
 * 3. Otherwise, return a zeroed summary with `effectiveStartDate: null` and `startDateSource: "none"`.
 *
 * Rules within `[effectiveStartDate, endDateKey]` aligned with `computeDailySeriesWithEma` and `computeLoggingStreak`:
 * - Only eaten entries within the range are considered.
 * - Any day with summed `alcohol > 0` breaks the streak (even if flagged `partial` or `fasting`).
 * - A day with `alcohol === 0` counts toward the streak when `flag === "fasting"` or when it has
 *   eaten entries with `kcal > 0` and is not flagged `partial`.
 * - A `partial` day with `alcohol === 0` bridges adjacent alcohol-free days without inflating the count.
 * - Unlogged gaps break the streak; for `currentStreak`, if `endDateKey` is unlogged (no entries/flags),
 *   the walk starts from yesterday (today grace rule).
 */
export function computeAlcoholFreeStreak(
  entries: readonly FoodEntry[],
  dayLogFlags: Readonly<DayLogFlagsMap> | undefined,
  endDateKey: DateKey,
  startDateKey?: DateKey | null,
): AlcoholFreeStreakSummary {
  let effectiveStartDate: DateKey | null = null;
  let startDateSource: AlcoholFreeStreakStartSource = "none";

  if (typeof startDateKey === "string" && isValidCalendarDateKey(startDateKey) && startDateKey <= endDateKey) {
    effectiveStartDate = startDateKey;
    startDateSource = "custom";
  } else {
    const earliestAlcoholDate = findFirstAlcoholDate(entries, endDateKey);
    if (earliestAlcoholDate !== null) {
      effectiveStartDate = earliestAlcoholDate;
      startDateSource = "first-alcohol";
    }
  }

  if (effectiveStartDate === null) {
    return {
      currentStreak: 0,
      currentStreakStart: null,
      longestStreak: 0,
      longestStreakStart: null,
      longestStreakEnd: null,
      effectiveStartDate: null,
      startDateSource: "none",
    };
  }

  const totalsByDate = new Map<DateKey, { kcal: number; alcohol: number }>();
  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date < effectiveStartDate || entry.date > endDateKey) continue;
    const prev = totalsByDate.get(entry.date);
    const alcohol = entry.alcohol ?? 0;
    if (prev) {
      prev.kcal += entry.kcal;
      prev.alcohol += alcohol;
    } else {
      totalsByDate.set(entry.date, { kcal: entry.kcal, alcohol });
    }
  }

  const candidateDates = new Set<DateKey>(totalsByDate.keys());
  if (dayLogFlags) {
    for (const [date, flag] of Object.entries(dayLogFlags)) {
      if (date >= effectiveStartDate && date <= endDateKey && flag !== undefined) {
        candidateDates.add(date);
      }
    }
  }

  const alcoholFreeDates = new Set<DateKey>();
  const exemptDates = new Set<DateKey>();

  for (const date of candidateDates) {
    const totals = totalsByDate.get(date);
    const flag = dayLogFlags?.[date];
    const alcohol = totals?.alcohol ?? 0;
    const kcal = totals?.kcal ?? 0;

    if (alcohol > 0) {
      continue;
    }

    if (flag === "fasting" || (flag !== "partial" && kcal > 0)) {
      alcoholFreeDates.add(date);
    } else if (flag === "partial") {
      exemptDates.add(date);
    }
  }

  // Longest streak across active dates within [effectiveStartDate, endDateKey].
  const activeDates = Array.from(new Set<DateKey>([...alcoholFreeDates, ...exemptDates])).sort();
  let longestStreak = 0;
  let longestStreakStart: DateKey | null = null;
  let longestStreakEnd: DateKey | null = null;
  let run = 0;
  let runStart: DateKey | null = null;
  let prevDate: DateKey | null = null;

  for (const date of activeDates) {
    if (prevDate !== null && shiftDateKey(prevDate, 1) !== date) {
      run = 0;
      runStart = null;
    }
    if (alcoholFreeDates.has(date)) {
      if (run === 0) runStart = date;
      run += 1;
      if (run >= longestStreak) {
        longestStreak = run;
        longestStreakStart = runStart;
        longestStreakEnd = date;
      }
    }
    prevDate = date;
  }

  // Current streak walking backward from endDateKey (with today grace rule when today is unlogged).
  const todayHasAlcohol = (totalsByDate.get(endDateKey)?.alcohol ?? 0) > 0;
  let currentStreak = 0;
  let currentStreakStart: DateKey | null = null;
  if (!todayHasAlcohol) {
    const todayIsPending = !alcoholFreeDates.has(endDateKey) && !exemptDates.has(endDateKey);
    let cursor = todayIsPending ? shiftDateKey(endDateKey, -1) : endDateKey;
    while (alcoholFreeDates.has(cursor) || exemptDates.has(cursor)) {
      if (alcoholFreeDates.has(cursor)) {
        currentStreak += 1;
        currentStreakStart = cursor;
      }
      cursor = shiftDateKey(cursor, -1);
    }
  }

  return {
    currentStreak,
    currentStreakStart,
    longestStreak,
    longestStreakStart,
    longestStreakEnd,
    effectiveStartDate,
    startDateSource,
  };
}
