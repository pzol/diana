import {
  computeActivityWindowSummary,
  formatKcal,
  type ActivityDayPoint,
  type ActivityWindowDays,
  type ActivityWindowSummary,
  type DailyActivityEntry,
  type DateKey,
} from "@diana/contracts";

export const ACTIVITY_WINDOWS: readonly ActivityWindowDays[] = [7, 30, 90];

export type ActivityWindowAverage = {
  summary: ActivityWindowSummary;
  completeDaysCount: number;
};

export function formatStepsOrDash(steps: number | null): string {
  return steps !== null ? formatKcal(steps) : "—";
}

export function formatActiveKcalOrDash(activeKcal: number | null): string {
  return activeKcal !== null ? `${formatKcal(activeKcal)} kcal` : "—";
}

export function buildActivityWindowAverages(
  entries: readonly DailyActivityEntry[],
  todayKey: DateKey,
): ActivityWindowAverage[] {
  return ACTIVITY_WINDOWS.map((windowDays) => {
    const summary = computeActivityWindowSummary(entries, todayKey, windowDays);
    const completeDaysCount = summary.points.filter(
      (pt) => !pt.isToday && (pt.steps !== null || pt.activeKcal !== null),
    ).length;
    return {
      summary,
      completeDaysCount,
    };
  });
}

export function computeTodayVsAvgPct(todayValue: number | null, avgValue: number | null): string | null {
  if (todayValue === null || avgValue === null || avgValue <= 0) {
    return null;
  }

  const pct = Math.round(((todayValue - avgValue) / avgValue) * 100);
  if (pct > 0) return `+${pct}%`;
  if (pct < 0) return `${pct}%`;
  return "0%";
}

export function buildActivityDailyLog(summary: ActivityWindowSummary): ActivityDayPoint[] {
  return summary.points.filter((pt) => pt.isToday || pt.steps !== null || pt.activeKcal !== null).reverse();
}
