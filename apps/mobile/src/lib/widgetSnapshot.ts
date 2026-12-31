import {
  ACTIVITY_STEPS_CUTOFFS,
  ceilMacro,
  computeDailySeriesWithEma,
  computeDynamicTdee,
  computeLoggingStreak,
  getTargetsForDate,
  isValidCalendarDateKey,
  parseDateKey,
  roundKcal,
  shiftDateKey,
  sumMacros,
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type LoggingStreakRecentDay,
  type LoggingStreakSummary,
  type LoggingStreakTodayStatus,
  type WeightEntry,
} from "@diana/contracts";
import { formatShortDate } from "../features/dashboard/formatters";
import { computeWeightTrend } from "./weightSync";

export const DEFAULT_WIDGET_STEPS_TARGET = ACTIVITY_STEPS_CUTOFFS.moderate;
export const DEFAULT_WIDGET_ACTIVE_KCAL_TARGET = 400;

export type StreakWidgetProjection = {
  current: number;
  longest: number;
  todayStatus: LoggingStreakTodayStatus;
  recent7Days: LoggingStreakRecentDay[];
  recoverableGapDate: DateKey | null;
  statusLine: string;
};

export type StreakWidgetRollover = {
  plus1Day: StreakWidgetProjection;
  plus2Days: StreakWidgetProjection;
  stale: StreakWidgetProjection;
};

export type WidgetSnapshot = {
  dateKey: DateKey;
  kcal: number;
  kcalTarget: number;
  /** Consumed calories / daily target, clamped to [0, 1] for the progress ring. */
  kcalProgress: number;
  protein: number;
  proteinTarget: number;
  proteinPct: number;
  fat: number;
  fatTarget: number;
  fatPct: number;
  carbs: number;
  carbsTarget: number;
  carbsPct: number;
  /** 7-day average logged calories (null if no days logged). */
  kcalAvg7d: number | null;
  /** Real estimated expenditure from Dynamic TDEE when enough data exists. */
  dynamicTdeeKcal: number | null;
  /** Latest scale weight in kg (1 decimal precision). */
  weightScaleKg: number | null;
  /** Latest 7-day EMA trend weight in kg. */
  weightTrendKg: number | null;
  /** Optional target weight in kg from the user's Goal Plan. */
  weightTargetKg: number | null;
  /** 7-day weight trend delta in kg (null when no 3–10d reference point exists). */
  weightDelta7dKg: number | null;
  /** Up to 30 chronological EMA trend weights for rendering the home-screen sparkline. */
  weightTrendPoints: number[];
  /** Matching up to 30 chronological scale weights for sparkline dots. */
  weightScalePoints: number[];
  /** Active consecutive logged days (with fasting/partial exemptions & today grace rule). */
  streakCurrent: number;
  /** All-time best consecutive logged days. */
  streakLongest: number;
  /** Today's logging streak status ("logged" | "exempt" | "pending"). */
  streakTodayStatus: LoggingStreakTodayStatus;
  /** Chronological 7-day strip ending on `dateKey`. */
  streakRecent7Days: LoggingStreakRecentDay[];
  /** Optional single missed date within the last 7 days that can restore a prior streak. */
  streakRecoverableGapDate: DateKey | null;
  /** Short 1-line status cue displayed in the Home Screen Streak Widget. */
  streakStatusLine: string;
  /** Precomputed rollover streak states for +1 day, +2 days, and >=3 days without app sync. */
  streakRollover: StreakWidgetRollover;
  /** Today's synced step count (rounded non-negative int, or null if unsynced). */
  todaySteps: number | null;
  /** Today's synced active burn in kcal (rounded non-negative int, or null if unsynced). */
  todayActiveKcal: number | null;
  /** Daily step goal used for the widget activity ring. */
  stepsTarget: number;
  /** Daily active-calorie goal used for the widget activity ring. */
  activeKcalTarget: number;
  updatedAt: string;
};

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;

function buildStreakStatusLine(streak: LoggingStreakSummary): string {
  if (streak.recoverableGap) {
    const label = formatShortDate(streak.recoverableGap.gapDate);
    return `Backfill ${label} to restore ${streak.recoverableGap.restoredStreakIfLogged}d`;
  }
  if (streak.todayStatus === "logged") {
    return "Logged today";
  }
  if (streak.todayStatus === "exempt") {
    return "Exempt today · streak safe";
  }
  return streak.currentStreak > 0 ? `Log today to reach ${streak.currentStreak + 1}d` : "Start a streak today";
}

function toStreakProjection(streak: LoggingStreakSummary): StreakWidgetProjection {
  return {
    current: streak.currentStreak,
    longest: streak.longestStreak,
    todayStatus: streak.todayStatus,
    recent7Days: streak.recent7Days,
    recoverableGapDate: streak.recoverableGap?.gapDate ?? null,
    statusLine: buildStreakStatusLine(streak),
  };
}

function buildStaleStreakProjection(longest: number, anchorDateKey: DateKey): StreakWidgetProjection {
  const staleToday = shiftDateKey(anchorDateKey, 3);
  const recent7Days: LoggingStreakRecentDay[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const date = shiftDateKey(staleToday, offset);
    const weekdayLabel = WEEKDAY_LABELS[parseDateKey(date).getDay()] ?? "";
    recent7Days.push({
      date,
      weekdayLabel,
      status: offset === 0 ? "pending" : "missed",
    });
  }
  return {
    current: 0,
    longest,
    todayStatus: "pending",
    recent7Days,
    recoverableGapDate: null,
    statusLine: "Start a streak today",
  };
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * 10000) / 10000;
}

function safeNonNegKcal(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return roundKcal(value);
}

function computePct(consumed: number, target: number): number {
  if (!Number.isFinite(consumed) || !Number.isFinite(target) || target <= 0 || consumed <= 0) {
    return 0;
  }
  return Math.round((consumed / target) * 100);
}

function safeNonNegActivityMetric(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

export function computeWidgetSnapshot(input: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  dateKey: DateKey;
  weightEntries?: readonly WeightEntry[];
  goalPlan?: GoalPlan;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  activityEntries?: readonly DailyActivityEntry[];
  updatedAt?: string;
}): WidgetSnapshot {
  const { entries, targets, dateKey, weightEntries = [], goalPlan, dayFlags, activityEntries = [] } = input;
  const dayTargets = getTargetsForDate(dateKey, targets);
  const eatenToday = entries.filter((entry) => entry.date === dateKey && entry.status !== "planned");
  const totals = sumMacros(eatenToday);

  const kcal = safeNonNegKcal(totals.kcal);
  const kcalTarget = safeNonNegKcal(dayTargets.kcal);
  const kcalProgress = kcalTarget > 0 ? clampUnit(totals.kcal / kcalTarget) : 0;

  const protein = ceilMacro(totals.protein);
  const proteinTarget = ceilMacro(dayTargets.protein);
  const proteinPct = computePct(totals.protein, dayTargets.protein);

  const fat = ceilMacro(totals.fat);
  const fatTarget = ceilMacro(dayTargets.fat);
  const fatPct = computePct(totals.fat, dayTargets.fat);

  const carbs = ceilMacro(totals.carbs);
  const carbsTarget = ceilMacro(dayTargets.carbs);
  const carbsPct = computePct(totals.carbs, dayTargets.carbs);

  const series7 = computeDailySeriesWithEma(entries, dateKey, 7, 7, dayFlags);
  const kcalAvg7d = series7.loggedDays > 0 ? safeNonNegKcal(series7.avgKcal) : null;

  const weightTrend = computeWeightTrend(weightEntries);
  const recentWeightPts = weightTrend.points.slice(-30);
  const weightTrendPoints = recentWeightPts.map((pt) => pt.trendWeightKg);
  const weightScalePoints = recentWeightPts.map((pt) => pt.scaleWeightKg);
  const weightTargetKg =
    goalPlan && Number.isFinite(goalPlan.targetWeightKg) && goalPlan.targetWeightKg > 0
      ? Math.round(goalPlan.targetWeightKg * 10) / 10
      : null;

  const tdee =
    weightEntries.length >= 2
      ? computeDynamicTdee({ entries, weightEntries, todayKey: dateKey, goalPlan, dayFlags })
      : null;
  const dynamicTdeeKcal = tdee && tdee.status === "ready" ? tdee.estimatedTdeeKcal : null;

  const streak = computeLoggingStreak(entries, dayFlags, dateKey);
  const streakPlus1 = computeLoggingStreak(entries, dayFlags, shiftDateKey(dateKey, 1));
  const streakPlus2 = computeLoggingStreak(entries, dayFlags, shiftDateKey(dateKey, 2));
  const primaryStreak = toStreakProjection(streak);

  const todayActivity = activityEntries.find((entry) => entry.date === dateKey);
  const todaySteps = safeNonNegActivityMetric(todayActivity?.steps);
  const todayActiveKcal = safeNonNegActivityMetric(todayActivity?.activeKcal);

  return {
    dateKey,
    kcal,
    kcalTarget,
    kcalProgress,
    protein,
    proteinTarget,
    proteinPct,
    fat,
    fatTarget,
    fatPct,
    carbs,
    carbsTarget,
    carbsPct,
    kcalAvg7d,
    dynamicTdeeKcal,
    weightScaleKg: weightTrend.latestScaleKg,
    weightTrendKg: weightTrend.latestTrendKg,
    weightTargetKg,
    weightDelta7dKg: weightTrend.delta7dKg,
    weightTrendPoints,
    weightScalePoints,
    streakCurrent: primaryStreak.current,
    streakLongest: primaryStreak.longest,
    streakTodayStatus: primaryStreak.todayStatus,
    streakRecent7Days: primaryStreak.recent7Days,
    streakRecoverableGapDate: primaryStreak.recoverableGapDate,
    streakStatusLine: primaryStreak.statusLine,
    streakRollover: {
      plus1Day: toStreakProjection(streakPlus1),
      plus2Days: toStreakProjection(streakPlus2),
      stale: buildStaleStreakProjection(primaryStreak.longest, dateKey),
    },
    todaySteps,
    todayActiveKcal,
    stepsTarget: DEFAULT_WIDGET_STEPS_TARGET,
    activeKcalTarget: DEFAULT_WIDGET_ACTIVE_KCAL_TARGET,
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
}

export function serializeWidgetSnapshot(snapshot: WidgetSnapshot): string {
  return JSON.stringify(snapshot);
}

export type WidgetPayload = {
  /** Full JSON handed to the native bridge. */
  json: string;
  /** The same payload without `updatedAt`, which differs on every build and is not displayed. */
  dedupeKey: string;
};

export function buildWidgetPayload(snapshot: WidgetSnapshot): WidgetPayload {
  return {
    json: serializeWidgetSnapshot(snapshot),
    dedupeKey: JSON.stringify({ ...snapshot, updatedAt: undefined }),
  };
}

/** The home-screen widget and the Live Activity are delivered separately, so each has its own last payload. */
export type WidgetChannel = "widget" | "liveActivity";

const lastDelivered = new Map<WidgetChannel, string>();

export function isWidgetPayloadDelivered(channel: WidgetChannel, payload: WidgetPayload): boolean {
  return lastDelivered.get(channel) === payload.dedupeKey;
}

/** Call only after the native bridge accepted the payload, so failed deliveries are retried. */
export function markWidgetPayloadDelivered(channel: WidgetChannel, payload: WidgetPayload): void {
  lastDelivered.set(channel, payload.dedupeKey);
}

/** Forgets the last delivered payload for one channel, or for all of them (tests). */
export function resetWidgetPayloadCache(channel?: WidgetChannel): void {
  if (channel) lastDelivered.delete(channel);
  else lastDelivered.clear();
}

function parseWidgetBoolParam(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

export function parseWidgetScanParam(scan: string | string[] | undefined): boolean {
  return parseWidgetBoolParam(scan);
}

export function parseWidgetAiSnapParam(aiSnap: string | string[] | undefined): boolean {
  return parseWidgetBoolParam(aiSnap);
}

export function parseWidgetDateParam(date: string | string[] | undefined): DateKey | null {
  const raw = Array.isArray(date) ? date[0] : date;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!isValidCalendarDateKey(trimmed)) return null;
  return trimmed;
}
