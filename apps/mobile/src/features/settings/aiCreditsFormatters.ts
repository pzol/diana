import { parseDateKey, toDateKey, type AiCreditsDailyUsagePoint } from "@diana/contracts";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export interface FormattedDailyUsageRow {
  date: string;
  label: string;
  creditsUsed: number;
  barWidthPct: number;
  isToday: boolean;
}

export interface DailyUsageSummary {
  rows: FormattedDailyUsageRow[];
  totalUsedLast7d: number;
}

export function formatUsageDayLabel(dateKey: string): string {
  const parsed = parseDateKey(dateKey);
  if (Number.isNaN(parsed.getTime())) return dateKey;
  const weekday = SHORT_WEEKDAYS[parsed.getDay()] ?? "";
  const day = parsed.getDate();
  const month = SHORT_MONTHS[parsed.getMonth()] ?? "";
  return `${weekday} ${day} ${month}`;
}

export function computeUsageBarWidthPct(creditsUsed: number, maxDailyUsed: number): number {
  if (creditsUsed <= 0 || maxDailyUsed <= 0) return 0;
  return Math.min(100, Math.round((creditsUsed / maxDailyUsed) * 100));
}

export function buildDailyUsageSummary(
  dailyUsageLast7d: readonly AiCreditsDailyUsagePoint[],
  todayKey: string = toDateKey(new Date()),
): DailyUsageSummary {
  let totalUsedLast7d = 0;
  let maxDailyUsed = 0;

  for (const point of dailyUsageLast7d) {
    totalUsedLast7d += point.creditsUsed;
    if (point.creditsUsed > maxDailyUsed) {
      maxDailyUsed = point.creditsUsed;
    }
  }

  const rows: FormattedDailyUsageRow[] = dailyUsageLast7d.map((point) => {
    const isToday = point.date === todayKey;
    return {
      date: point.date,
      label: isToday ? "Today" : formatUsageDayLabel(point.date),
      creditsUsed: point.creditsUsed,
      barWidthPct: computeUsageBarWidthPct(point.creditsUsed, maxDailyUsed),
      isToday,
    };
  });

  return {
    rows,
    totalUsedLast7d,
  };
}
