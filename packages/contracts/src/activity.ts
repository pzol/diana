import { shiftDateKey } from "./nutrition";
import type { ActivityLevel, ActivitySource, DailyActivityEntry, DateKey } from "./schemas";

export const ACTIVITY_STEPS_CUTOFFS = {
  light: 5000,
  moderate: 8000,
  active: 12000,
} as const;

export const ACTIVITY_ACTIVE_KCAL_CUTOFFS = {
  light: 300,
  moderate: 500,
  active: 750,
} as const;

const ACTIVITY_LEVEL_RANK: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 0,
  light: 1,
  moderate: 2,
  active: 3,
};

export function activityLevelFromSteps(avgDailySteps: number): ActivityLevel {
  if (!Number.isFinite(avgDailySteps) || avgDailySteps < ACTIVITY_STEPS_CUTOFFS.light) {
    return "sedentary";
  }
  if (avgDailySteps < ACTIVITY_STEPS_CUTOFFS.moderate) {
    return "light";
  }
  if (avgDailySteps < ACTIVITY_STEPS_CUTOFFS.active) {
    return "moderate";
  }
  return "active";
}

export function activityLevelFromActiveKcal(avgDailyActiveKcal: number): ActivityLevel {
  if (!Number.isFinite(avgDailyActiveKcal) || avgDailyActiveKcal < ACTIVITY_ACTIVE_KCAL_CUTOFFS.light) {
    return "sedentary";
  }
  if (avgDailyActiveKcal < ACTIVITY_ACTIVE_KCAL_CUTOFFS.moderate) {
    return "light";
  }
  if (avgDailyActiveKcal < ACTIVITY_ACTIVE_KCAL_CUTOFFS.active) {
    return "moderate";
  }
  return "active";
}

export function higherActivityLevel(a: ActivityLevel, b: ActivityLevel): ActivityLevel {
  return ACTIVITY_LEVEL_RANK[a] >= ACTIVITY_LEVEL_RANK[b] ? a : b;
}

export type ActivityCalibrationMetric = {
  average: number;
  recordedDays: number;
  level: ActivityLevel;
};

export type ActivityCalibrationResult = {
  suggestedLevel: ActivityLevel;
  windowDays: number;
  steps?: ActivityCalibrationMetric;
  activeKcal?: ActivityCalibrationMetric;
  source?: ActivitySource;
};

export function calibrateActivityLevel(
  entries: readonly DailyActivityEntry[],
  todayKey: DateKey,
  options?: { windowDays?: number; minRecordedDays?: number },
): ActivityCalibrationResult | null {
  const windowDays = Math.max(1, Math.floor(options?.windowDays ?? 14));
  const minRecordedDays = Math.max(1, Math.floor(options?.minRecordedDays ?? 5));

  const startKey = shiftDateKey(todayKey, -windowDays);
  const endKey = shiftDateKey(todayKey, -1);

  const byDate = new Map<DateKey, DailyActivityEntry>();
  for (const entry of entries) {
    if (entry.date >= startKey && entry.date <= endKey) {
      byDate.set(entry.date, entry);
    }
  }

  let stepsSum = 0;
  let stepsDays = 0;
  let activeKcalSum = 0;
  let activeKcalDays = 0;
  let latestDate: DateKey | undefined;
  let latestSource: ActivitySource | undefined;

  for (const entry of byDate.values()) {
    if (latestDate === undefined || entry.date > latestDate) {
      latestDate = entry.date;
      latestSource = entry.source;
    }
    if (entry.steps !== undefined && Number.isFinite(entry.steps) && entry.steps > 0) {
      stepsSum += entry.steps;
      stepsDays += 1;
    }
    if (entry.activeKcal !== undefined && Number.isFinite(entry.activeKcal) && entry.activeKcal > 0) {
      activeKcalSum += entry.activeKcal;
      activeKcalDays += 1;
    }
  }

  let stepsMetric: ActivityCalibrationMetric | undefined;
  if (stepsDays >= minRecordedDays) {
    const average = Math.round(stepsSum / stepsDays);
    stepsMetric = {
      average,
      recordedDays: stepsDays,
      level: activityLevelFromSteps(average),
    };
  }

  let activeKcalMetric: ActivityCalibrationMetric | undefined;
  if (activeKcalDays >= minRecordedDays) {
    const average = Math.round(activeKcalSum / activeKcalDays);
    activeKcalMetric = {
      average,
      recordedDays: activeKcalDays,
      level: activityLevelFromActiveKcal(average),
    };
  }

  if (!stepsMetric && !activeKcalMetric) {
    return null;
  }

  let suggestedLevel: ActivityLevel;
  if (stepsMetric && activeKcalMetric) {
    suggestedLevel = higherActivityLevel(stepsMetric.level, activeKcalMetric.level);
  } else if (stepsMetric) {
    suggestedLevel = stepsMetric.level;
  } else {
    suggestedLevel = activeKcalMetric!.level;
  }

  return {
    suggestedLevel,
    windowDays,
    ...(stepsMetric ? { steps: stepsMetric } : {}),
    ...(activeKcalMetric ? { activeKcal: activeKcalMetric } : {}),
    ...(latestSource ? { source: latestSource } : {}),
  };
}

export type ActivityWindowDays = 7 | 30 | 90;

export type ActivityDayPoint = {
  date: DateKey;
  steps: number | null;
  activeKcal: number | null;
  isToday: boolean;
};

export type ActivityWindowSummary = {
  windowDays: ActivityWindowDays;
  points: ActivityDayPoint[];
  avgSteps: number | null;
  stepsRecordedDays: number;
  avgActiveKcal: number | null;
  activeKcalRecordedDays: number;
  todaySteps: number | null;
  todayActiveKcal: number | null;
  hasAnySteps: boolean;
  hasAnyActiveKcal: boolean;
};

export function computeActivityWindowSummary(
  entries: readonly DailyActivityEntry[],
  todayKey: DateKey,
  windowDays: ActivityWindowDays,
): ActivityWindowSummary {
  const startKey = shiftDateKey(todayKey, -windowDays);
  const byDate = new Map<DateKey, DailyActivityEntry>();
  for (const entry of entries) {
    if (entry.date >= startKey && entry.date <= todayKey) {
      byDate.set(entry.date, entry);
    }
  }

  const points: ActivityDayPoint[] = [];
  let stepsSum = 0;
  let stepsRecordedDays = 0;
  let activeKcalSum = 0;
  let activeKcalRecordedDays = 0;
  let todaySteps: number | null = null;
  let todayActiveKcal: number | null = null;
  let hasAnySteps = false;
  let hasAnyActiveKcal = false;

  for (let offset = -windowDays; offset <= 0; offset += 1) {
    const date = shiftDateKey(todayKey, offset);
    const isToday = offset === 0;
    const entry = byDate.get(date);

    const steps =
      entry?.steps !== undefined && Number.isFinite(entry.steps) && entry.steps > 0 ? Math.round(entry.steps) : null;
    const activeKcal =
      entry?.activeKcal !== undefined && Number.isFinite(entry.activeKcal) && entry.activeKcal > 0
        ? Math.round(entry.activeKcal)
        : null;

    if (steps !== null) {
      hasAnySteps = true;
      if (isToday) {
        todaySteps = steps;
      } else {
        stepsSum += steps;
        stepsRecordedDays += 1;
      }
    }

    if (activeKcal !== null) {
      hasAnyActiveKcal = true;
      if (isToday) {
        todayActiveKcal = activeKcal;
      } else {
        activeKcalSum += activeKcal;
        activeKcalRecordedDays += 1;
      }
    }

    points.push({ date, steps, activeKcal, isToday });
  }

  return {
    windowDays,
    points,
    avgSteps: stepsRecordedDays > 0 ? Math.round(stepsSum / stepsRecordedDays) : null,
    stepsRecordedDays,
    avgActiveKcal: activeKcalRecordedDays > 0 ? Math.round(activeKcalSum / activeKcalRecordedDays) : null,
    activeKcalRecordedDays,
    todaySteps,
    todayActiveKcal,
    hasAnySteps,
    hasAnyActiveKcal,
  };
}
