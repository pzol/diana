import {
  formatKcal,
  parseDateKey,
  shiftDateKey,
  WEEKDAY_SHORT_LABELS,
  weekdayIndexFromDateKey,
  type DateKey,
} from "@diana/contracts";

const MONTH_SHORT_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const MONTH_LONG_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

type CalendarDayDotStatus = "logged" | "planned" | "none";

export function formatMealCalendarDayLabel(dateKey: DateKey, todayKey: DateKey): string {
  const date = parseDateKey(dateKey);
  const weekday = WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(dateKey)];
  const month = MONTH_SHORT_LABELS[date.getMonth()] ?? "";
  const shortDate = `${weekday} ${date.getDate()} ${month}`;

  if (dateKey === todayKey) {
    return `Today · ${shortDate}`;
  }
  if (dateKey === shiftDateKey(todayKey, 1)) {
    return `Tomorrow · ${shortDate}`;
  }
  const todayYear = parseDateKey(todayKey).getFullYear();
  if (date.getFullYear() !== todayYear) {
    return `${shortDate} ${date.getFullYear()}`;
  }
  return shortDate;
}

export function formatMealCalendarCtaLabel(dateKey: DateKey, todayKey: DateKey): string {
  return `Add to ${formatMealCalendarDayLabel(dateKey, todayKey)}`;
}

export function formatMealCalendarMonthTitle(year: number, monthIndex: number): string {
  const month = MONTH_LONG_LABELS[monthIndex] ?? "";
  return `${month} ${year}`;
}

export function shiftCalendarMonth(
  year: number,
  monthIndex: number,
  delta: number,
): { year: number; monthIndex: number } {
  const totalMonths = year * 12 + monthIndex + delta;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonthIndex = ((totalMonths % 12) + 12) % 12;
  return { year: nextYear, monthIndex: nextMonthIndex };
}

export function getCalendarDayStatus(
  dateKey: DateKey,
  eatenByDate: Record<DateKey, number>,
  plannedByDate: Record<DateKey, number>,
): CalendarDayDotStatus {
  if (Object.prototype.hasOwnProperty.call(eatenByDate, dateKey)) return "logged";
  if (Object.prototype.hasOwnProperty.call(plannedByDate, dateKey)) return "planned";
  return "none";
}

export function formatMealCalendarDayHint(
  dateKey: DateKey,
  eatenByDate: Record<DateKey, number>,
  plannedByDate: Record<DateKey, number>,
): string {
  const hasEaten = Object.prototype.hasOwnProperty.call(eatenByDate, dateKey);
  const hasPlanned = Object.prototype.hasOwnProperty.call(plannedByDate, dateKey);
  const eaten = eatenByDate[dateKey] ?? 0;
  const planned = plannedByDate[dateKey] ?? 0;

  if (hasEaten && hasPlanned) {
    return `${formatKcal(eaten)} logged · ${formatKcal(planned)} planned`;
  }
  if (hasEaten) {
    return `${formatKcal(eaten)} kcal logged`;
  }
  if (hasPlanned) {
    return `${formatKcal(planned)} kcal planned`;
  }
  return "No entries yet";
}
