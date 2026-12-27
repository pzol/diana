import { daysBetweenDateKeys } from "./goalPlanner";
import { parseDateKey, shiftDateKey } from "./nutrition";
import type { DateKey, DayLogFlagsMap, FoodEntry } from "./schemas";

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
