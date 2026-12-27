import {
  ceilMacro,
  computeDailySeriesWithEma,
  computeDynamicTdee,
  getTargetsForDate,
  roundKcal,
  sumMacros,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "@diana/contracts";
import { computeWeightTrend } from "./weightSync";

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
  updatedAt: string;
};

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

export function computeWidgetSnapshot(input: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  dateKey: DateKey;
  weightEntries?: readonly WeightEntry[];
  goalPlan?: GoalPlan;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  updatedAt?: string;
}): WidgetSnapshot {
  const { entries, targets, dateKey, weightEntries = [], goalPlan, dayFlags } = input;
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

export function parseWidgetScanParam(scan: string | string[] | undefined): boolean {
  const raw = Array.isArray(scan) ? scan[0] : scan;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}
