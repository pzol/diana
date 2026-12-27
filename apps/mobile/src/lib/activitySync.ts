import {
  DateKeySchema,
  isValidCalendarDateKey,
  type ActivitySource,
  type DailyActivityEntry,
  type DateKey,
} from "@diana/contracts";
import type {
  HealthConnectDailyActiveCaloriesRecord,
  HealthConnectDailyStepsRecord,
} from "../../modules/diana-health-connect";

export const DEFAULT_ACTIVITY_SYNC_DAYS = 90;
export const MAX_ACTIVITY_RETENTION_DAYS = 95;

const MAX_DAILY_STEPS = 250_000;
const MAX_DAILY_ACTIVE_KCAL = 15_000;

export type ActivityReplaceWindow = {
  startDate: DateKey;
  endDate: DateKey;
};

export type MergeDailyActivityOptions = {
  replaceWindow?: ActivityReplaceWindow;
  replaceSteps?: boolean;
  replaceActiveKcal?: boolean;
  clearAllSteps?: boolean;
  clearAllActiveKcal?: boolean;
  retentionCutoffDate?: DateKey;
};

function isValidDateKey(date: string): date is DateKey {
  return DateKeySchema.safeParse(date).success && isValidCalendarDateKey(date);
}

function normalizeSteps(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  if (rounded <= 0 || rounded > MAX_DAILY_STEPS) return undefined;
  return rounded;
}

function normalizeActiveKcal(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  if (rounded <= 0 || rounded > MAX_DAILY_ACTIVE_KCAL) return undefined;
  return rounded;
}

export function mapHealthConnectDailyActivity(params: {
  steps?: readonly HealthConnectDailyStepsRecord[];
  activeCalories?: readonly HealthConnectDailyActiveCaloriesRecord[];
  source: ActivitySource;
}): DailyActivityEntry[] {
  const byDate = new Map<DateKey, { steps?: number; activeKcal?: number }>();

  if (params.steps) {
    for (const rec of params.steps) {
      if (!isValidDateKey(rec.date)) continue;
      const steps = normalizeSteps(rec.steps);
      if (steps === undefined) continue;
      const current = byDate.get(rec.date);
      if (current) {
        current.steps = steps;
      } else {
        byDate.set(rec.date, { steps });
      }
    }
  }

  if (params.activeCalories) {
    for (const rec of params.activeCalories) {
      if (!isValidDateKey(rec.date)) continue;
      const activeKcal = normalizeActiveKcal(rec.activeKcal);
      if (activeKcal === undefined) continue;
      const current = byDate.get(rec.date);
      if (current) {
        current.activeKcal = activeKcal;
      } else {
        byDate.set(rec.date, { activeKcal });
      }
    }
  }

  const entries: DailyActivityEntry[] = [];
  for (const [date, metrics] of byDate.entries()) {
    if (metrics.steps === undefined && metrics.activeKcal === undefined) continue;
    entries.push({
      date,
      ...(metrics.steps !== undefined ? { steps: metrics.steps } : {}),
      ...(metrics.activeKcal !== undefined ? { activeKcal: metrics.activeKcal } : {}),
      source: params.source,
    });
  }

  return entries.sort((a, b) => a.date.localeCompare(b.date));
}

export function mergeDailyActivityEntries(
  existing: readonly DailyActivityEntry[],
  incoming: readonly DailyActivityEntry[],
  options?: MergeDailyActivityOptions,
): DailyActivityEntry[] {
  const replaceWindow = options?.replaceWindow;
  const replaceSteps = options?.replaceSteps ?? false;
  const replaceActiveKcal = options?.replaceActiveKcal ?? false;
  const clearAllSteps = options?.clearAllSteps ?? false;
  const clearAllActiveKcal = options?.clearAllActiveKcal ?? false;
  const retentionCutoffDate = options?.retentionCutoffDate;

  const byDate = new Map<DateKey, DailyActivityEntry>();

  for (const entry of existing) {
    if (!isValidDateKey(entry.date)) continue;
    if (retentionCutoffDate && entry.date < retentionCutoffDate) continue;

    const inWindow =
      replaceWindow !== undefined && entry.date >= replaceWindow.startDate && entry.date <= replaceWindow.endDate;

    const steps = clearAllSteps || (inWindow && replaceSteps) ? undefined : normalizeSteps(entry.steps);
    const activeKcal =
      clearAllActiveKcal || (inWindow && replaceActiveKcal) ? undefined : normalizeActiveKcal(entry.activeKcal);

    if (steps === undefined && activeKcal === undefined) continue;

    byDate.set(entry.date, {
      date: entry.date,
      ...(steps !== undefined ? { steps } : {}),
      ...(activeKcal !== undefined ? { activeKcal } : {}),
      source: entry.source,
    });
  }

  for (const entry of incoming) {
    if (!isValidDateKey(entry.date)) continue;
    if (retentionCutoffDate && entry.date < retentionCutoffDate) continue;

    const incomingSteps = clearAllSteps ? undefined : normalizeSteps(entry.steps);
    const incomingActiveKcal = clearAllActiveKcal ? undefined : normalizeActiveKcal(entry.activeKcal);
    if (incomingSteps === undefined && incomingActiveKcal === undefined) continue;

    const current = byDate.get(entry.date);
    const steps = incomingSteps !== undefined ? incomingSteps : current?.steps;
    const activeKcal = incomingActiveKcal !== undefined ? incomingActiveKcal : current?.activeKcal;

    if (steps === undefined && activeKcal === undefined) continue;

    byDate.set(entry.date, {
      date: entry.date,
      ...(steps !== undefined ? { steps } : {}),
      ...(activeKcal !== undefined ? { activeKcal } : {}),
      source: entry.source,
    });
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function areDailyActivityEntriesEqual(
  a: readonly DailyActivityEntry[],
  b: readonly DailyActivityEntry[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.date !== right.date ||
      left.steps !== right.steps ||
      left.activeKcal !== right.activeKcal ||
      left.source !== right.source
    ) {
      return false;
    }
  }
  return true;
}
