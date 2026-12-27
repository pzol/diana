import { z } from "zod";
import {
  allocateMacrosFromPercents,
  allocatePresetMacros,
  MAX_SAFE_KCAL,
  MIN_SAFE_KCAL,
  resolveGoalPlanMacroMode,
} from "./goalPlanner";
import { parseDateKey, roundKcal, shiftDateKey } from "./nutrition";
import {
  DailyTargetsSchema,
  DateKeySchema,
  HourSchema,
  MacroPercentsSchema,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type Hour,
  type WeightEntry,
} from "./schemas";
import { buildDailyEatenKcal, isValidCalendarDateKey, MIN_TRACKED_DAY_KCAL, type DynamicTdeeEstimate } from "./tdee";

export const WEEKLY_CHECK_IN_MAX_HISTORY = 12;
export const WEEKLY_CHECK_IN_MAX_DELTA_KCAL = 150;
export const WEEKLY_CHECK_IN_NO_CHANGE_THRESHOLD_KCAL = 25;
export const WEEKLY_CHECK_IN_MIN_SAFE_KCAL = MIN_SAFE_KCAL;
export const WEEKLY_CHECK_IN_MAX_SAFE_KCAL = MAX_SAFE_KCAL;
export const WEEKLY_CHECK_IN_MIN_FOOD_DAYS_14D = 4;
export const WEEKLY_CHECK_IN_MIN_WEIGH_INS_14D = 2;

const CUSTOM_MIN_CARBS_G = 20;

export const WeeklyCheckInDecisionSchema = z.enum(["accepted", "kept"]);
export type WeeklyCheckInDecision = z.infer<typeof WeeklyCheckInDecisionSchema>;

/** JS weekday index: 0 = Sunday, 1 = Monday, ..., 6 = Saturday. */
export const WeeklyCheckInWeekdaySchema = z.number().int().min(0).max(6);
export type WeeklyCheckInWeekday = z.infer<typeof WeeklyCheckInWeekdaySchema>;

export const IsoWeekKeySchema = z
  .string()
  .regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/, "Expected YYYY-Www ISO week key");
export type IsoWeekKey = z.infer<typeof IsoWeekKeySchema>;

export const WeeklyCheckInRecordSchema = z.object({
  weekKey: IsoWeekKeySchema,
  date: DateKeySchema,
  decision: WeeklyCheckInDecisionSchema,
  previousMaintenanceKcal: z.number().int().min(800).max(6000),
  newMaintenanceKcal: z.number().int().min(800).max(6000),
  previousTargets: DailyTargetsSchema,
  proposedTargets: DailyTargetsSchema,
  appliedTargets: DailyTargetsSchema,
  recordedAt: z.string().min(1),
});
export type WeeklyCheckInRecord = z.infer<typeof WeeklyCheckInRecordSchema>;

export const WeeklyCheckInPreferencesSchema = z.object({
  enabled: z.boolean().default(true),
  weekday: WeeklyCheckInWeekdaySchema.default(1),
  notifyEnabled: z.boolean().default(true),
  notifyHour: HourSchema.default(9),
  lastCheckInWeekKey: IsoWeekKeySchema.optional(),
  snoozedUntilDate: DateKeySchema.optional(),
  history: z.array(WeeklyCheckInRecordSchema).max(WEEKLY_CHECK_IN_MAX_HISTORY).default([]),
});
export type WeeklyCheckInPreferences = z.infer<typeof WeeklyCheckInPreferencesSchema>;

export const DEFAULT_WEEKLY_CHECK_IN_PREFERENCES: WeeklyCheckInPreferences = {
  enabled: true,
  weekday: 1,
  notifyEnabled: true,
  notifyHour: 9,
  history: [],
};

export const WEEKLY_CHECK_IN_WEEKDAYS: readonly { value: WeeklyCheckInWeekday; shortLabel: string; label: string }[] = [
  { value: 1, shortLabel: "Mon", label: "Monday" },
  { value: 2, shortLabel: "Tue", label: "Tuesday" },
  { value: 3, shortLabel: "Wed", label: "Wednesday" },
  { value: 4, shortLabel: "Thu", label: "Thursday" },
  { value: 5, shortLabel: "Fri", label: "Friday" },
  { value: 6, shortLabel: "Sat", label: "Saturday" },
  { value: 0, shortLabel: "Sun", label: "Sunday" },
];

export type WeeklyCheckInIneligibleReason =
  "disabled" | "no-goal-plan" | "before-checkin-day" | "already-completed" | "snoozed" | "insufficient-data";

export type WeeklyCheckInSnapshot = {
  weekKey: IsoWeekKey;
  avgIntake7d: number | null;
  weightTrendDelta7dKg: number | null;
  previousMaintenanceKcal: number;
  newMaintenanceKcal: number;
  maintenanceDeltaKcal: number;
  currentTargets: DailyTargets;
  proposedTargets: DailyTargets;
  noChangeNeeded: boolean;
};

export type WeeklyCheckInEvaluation =
  | {
      status: "due";
      snapshot: WeeklyCheckInSnapshot;
    }
  | {
      status: "not-due";
      reason: WeeklyCheckInIneligibleReason;
      weekKey: IsoWeekKey;
    };

export type EvaluateWeeklyCheckInInput = {
  todayKey: DateKey;
  goalPlan?: GoalPlan;
  currentTargets: DailyTargets;
  dynamicTdee: DynamicTdeeEstimate;
  entries: readonly FoodEntry[];
  weightEntries: readonly WeightEntry[];
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  preferences: WeeklyCheckInPreferences;
};

export type WeeklyCheckInNotificationSummary = {
  shouldNotify: boolean;
  title: string;
  body: string;
  weekKey: IsoWeekKey;
  notifyHour: Hour;
};

/**
 * Returns the ISO-8601 week key (`YYYY-Www`) for a calendar `DateKey` using UTC math
 * so DST transitions never shift the week boundary.
 */
export function getIsoWeekKey(dateKey: DateKey): IsoWeekKey {
  const local = parseDateKey(dateKey);
  const y = local.getFullYear();
  const m = local.getMonth();
  const d = local.getDate();
  const utc = new Date(Date.UTC(y, m, d));
  const isoDay = utc.getUTCDay() || 7; // Mon = 1 .. Sun = 7
  const thursday = new Date(Date.UTC(y, m, d + 4 - isoDay));
  const isoYear = thursday.getUTCFullYear();
  const jan1Ms = Date.UTC(isoYear, 0, 1);
  const weekNo = Math.ceil(((thursday.getTime() - jan1Ms) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
}

function getIsoWeekday(dateKey: DateKey): number {
  const local = parseDateKey(dateKey);
  const utc = new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
  return utc.getUTCDay() || 7;
}

function toIsoWeekday(weekday: WeeklyCheckInWeekday): number {
  return weekday === 0 ? 7 : weekday;
}

/**
 * Appends or replaces a weekly check-in record for its `weekKey`, sorts newest-first,
 * and caps the rolling history to `WEEKLY_CHECK_IN_MAX_HISTORY` (12) entries.
 */
export function appendWeeklyCheckInRecord(
  history: readonly WeeklyCheckInRecord[],
  record: WeeklyCheckInRecord,
): WeeklyCheckInRecord[] {
  const filtered = history.filter((item) => item.weekKey !== record.weekKey);
  const next = [record, ...filtered].sort(
    (a, b) => b.weekKey.localeCompare(a.weekKey) || b.recordedAt.localeCompare(a.recordedAt),
  );
  return next.slice(0, WEEKLY_CHECK_IN_MAX_HISTORY);
}

/**
 * Summarizes complete tracked food days in the trailing `windowDays` ending yesterday
 * (`[todayKey - windowDays, todayKey - 1]`), matching `computeDynamicTdee` so today's
 * in-progress meals never inflate counts or drag down the 7-day average.
 */
function summarizeTrackedFoodWindow(
  dailyKcal: ReadonlyMap<DateKey, number>,
  todayKey: DateKey,
  windowDays: number,
  dayFlags?: Readonly<Record<string, DayLogFlag>>,
): { trackedDays: number; avgIntakeKcal: number | null } {
  let trackedDays = 0;
  let totalKcal = 0;
  for (let offset = -windowDays; offset <= -1; offset += 1) {
    const day = shiftDateKey(todayKey, offset);
    const flag = dayFlags?.[day];
    if (flag === "partial") continue;
    const kcal = dailyKcal.get(day) ?? 0;
    if (flag === "fasting" || kcal >= MIN_TRACKED_DAY_KCAL) {
      trackedDays += 1;
      totalKcal += kcal;
    }
  }
  return {
    trackedDays,
    avgIntakeKcal: trackedDays > 0 ? roundKcal(totalKcal / trackedDays) : null,
  };
}

function countRecentWeighInDays(weightEntries: readonly WeightEntry[], todayKey: DateKey, windowDays: number): number {
  const cutoff = shiftDateKey(todayKey, -(windowDays - 1));
  const dates = new Set<DateKey>();
  for (const entry of weightEntries) {
    if (!isValidCalendarDateKey(entry.date)) continue;
    if (entry.date < cutoff || entry.date > todayKey) continue;
    if (!Number.isFinite(entry.weightKg) || entry.weightKg < 20 || entry.weightKg > 400) continue;
    dates.add(entry.date);
  }
  return dates.size;
}

function recalculateCustomMacros(proposedKcal: number, currentTargets: DailyTargets, goalPlan: GoalPlan): DailyTargets {
  const safeKcal = Math.max(500, Math.min(10_000, Math.round(proposedKcal)));
  const protein = Math.max(0, Math.min(600, Math.round(currentTargets.protein)));
  const fat = Math.max(0, Math.min(400, Math.round(currentTargets.fat)));
  const carbsFromDelta = Math.round(currentTargets.carbs + (safeKcal - currentTargets.kcal) / 4);

  if (carbsFromDelta >= CUSTOM_MIN_CARBS_G && carbsFromDelta <= 1200) {
    return {
      kcal: safeKcal,
      protein,
      fat,
      carbs: carbsFromDelta,
    };
  }

  // Fallback: scale existing P/F/C proportionally when carbs would drop below floor or exceed cap.
  const currentMacroKcal = protein * 4 + fat * 9 + Math.max(0, currentTargets.carbs) * 4;
  if (currentMacroKcal <= 0) {
    const preset = allocatePresetMacros(safeKcal, goalPlan.currentWeightKg, goalPlan.targetWeightKg, goalPlan.priority);
    return { ...preset, kcal: safeKcal };
  }
  const scale = safeKcal / currentMacroKcal;
  const scaledProtein = Math.max(0, Math.min(600, Math.round(protein * scale)));
  const scaledFat = Math.max(0, Math.min(400, Math.round(fat * scale)));
  const scaledCarbs = Math.max(0, Math.min(1200, Math.round((safeKcal - scaledProtein * 4 - scaledFat * 9) / 4)));
  return {
    kcal: safeKcal,
    protein: scaledProtein,
    fat: scaledFat,
    carbs: scaledCarbs,
  };
}

function recalculateProposedTargets(
  proposedKcal: number,
  currentTargets: DailyTargets,
  goalPlan: GoalPlan,
): DailyTargets {
  const withFiber = (targets: DailyTargets): DailyTargets =>
    currentTargets.fiber !== undefined ? { ...targets, fiber: currentTargets.fiber } : targets;
  const macroMode = resolveGoalPlanMacroMode(goalPlan, currentTargets);
  if (macroMode === "custom" || proposedKcal < MIN_SAFE_KCAL || proposedKcal > MAX_SAFE_KCAL) {
    return withFiber(recalculateCustomMacros(proposedKcal, currentTargets, goalPlan));
  }
  if (macroMode === "percent" && goalPlan.macroPercents) {
    const parsed = MacroPercentsSchema.safeParse(goalPlan.macroPercents);
    if (parsed.success) {
      return withFiber(allocateMacrosFromPercents(proposedKcal, parsed.data));
    }
  }
  return withFiber(
    allocatePresetMacros(proposedKcal, goalPlan.currentWeightKg, goalPlan.targetWeightKg, goalPlan.priority),
  );
}

/**
 * Evaluates whether the user is due for a Weekly Check-In and computes the proposed
 * adaptive calorie & macro targets with guardrails.
 */
export function evaluateWeeklyCheckIn(input: EvaluateWeeklyCheckInInput): WeeklyCheckInEvaluation {
  const { todayKey, goalPlan, currentTargets, dynamicTdee, entries, weightEntries, dayFlags, preferences } = input;
  const weekKey = getIsoWeekKey(todayKey);

  if (!preferences.enabled) {
    return { status: "not-due", reason: "disabled", weekKey };
  }
  if (!goalPlan) {
    return { status: "not-due", reason: "no-goal-plan", weekKey };
  }
  if (preferences.lastCheckInWeekKey === weekKey) {
    return { status: "not-due", reason: "already-completed", weekKey };
  }
  if (preferences.snoozedUntilDate && todayKey < preferences.snoozedUntilDate) {
    return { status: "not-due", reason: "snoozed", weekKey };
  }
  const snoozeReady = Boolean(preferences.snoozedUntilDate && todayKey >= preferences.snoozedUntilDate);
  if (!snoozeReady && getIsoWeekday(todayKey) < toIsoWeekday(preferences.weekday)) {
    return { status: "not-due", reason: "before-checkin-day", weekKey };
  }

  if (dynamicTdee.status !== "ready") {
    return { status: "not-due", reason: "insufficient-data", weekKey };
  }

  const dailyKcal = buildDailyEatenKcal(entries);
  const food14d = summarizeTrackedFoodWindow(dailyKcal, todayKey, 14, dayFlags);
  const weighIns14d = countRecentWeighInDays(weightEntries, todayKey, 14);
  if (food14d.trackedDays < WEEKLY_CHECK_IN_MIN_FOOD_DAYS_14D || weighIns14d < WEEKLY_CHECK_IN_MIN_WEIGH_INS_14D) {
    return { status: "not-due", reason: "insufficient-data", weekKey };
  }

  const food7d = summarizeTrackedFoodWindow(dailyKcal, todayKey, 7, dayFlags);
  const previousMaintenanceKcal = goalPlan.estimatedMaintenanceKcal;
  const newMaintenanceKcal = dynamicTdee.estimatedTdeeKcal;
  const maintenanceDeltaKcal = newMaintenanceKcal - previousMaintenanceKcal;

  // Clamp raw target to Goal Plan safety bounds first, then apply ±150 kcal/wk guardrail
  // relative to currentTargets.kcal so out-of-range targets adjust gradually.
  const rawTargetKcal = Math.round(newMaintenanceKcal + goalPlan.dailyDeltaKcal);
  const boundedTargetKcal = Math.max(MIN_SAFE_KCAL, Math.min(MAX_SAFE_KCAL, rawTargetKcal));
  const rawDelta = boundedTargetKcal - currentTargets.kcal;
  const cappedDelta = Math.max(-WEEKLY_CHECK_IN_MAX_DELTA_KCAL, Math.min(WEEKLY_CHECK_IN_MAX_DELTA_KCAL, rawDelta));
  const proposedKcal = Math.round(currentTargets.kcal + cappedDelta);

  const noChangeNeeded = Math.abs(proposedKcal - currentTargets.kcal) < WEEKLY_CHECK_IN_NO_CHANGE_THRESHOLD_KCAL;
  const proposedTargets = noChangeNeeded
    ? { ...currentTargets }
    : recalculateProposedTargets(proposedKcal, currentTargets, goalPlan);

  return {
    status: "due",
    snapshot: {
      weekKey,
      avgIntake7d: food7d.avgIntakeKcal,
      weightTrendDelta7dKg: dynamicTdee.weeklyWeightChangeKg,
      previousMaintenanceKcal,
      newMaintenanceKcal,
      maintenanceDeltaKcal,
      currentTargets: { ...currentTargets },
      proposedTargets,
      noChangeNeeded,
    },
  };
}

/**
 * Produces the updated `GoalPlan` when a user accepts a Weekly Check-In proposal.
 * Persists the resolved `macroMode` so legacy preset plans stay in preset mode even
 * after a capped/clamped check-in adjustment.
 */
export function buildUpdatedGoalPlanFromCheckIn(
  goalPlan: GoalPlan,
  snapshot: WeeklyCheckInSnapshot,
  updatedAt = new Date().toISOString(),
): GoalPlan {
  const macroMode = resolveGoalPlanMacroMode(goalPlan, snapshot.currentTargets);
  return {
    ...goalPlan,
    macroMode,
    estimatedMaintenanceKcal: snapshot.newMaintenanceKcal,
    plannedTargets: { ...snapshot.proposedTargets },
    updatedAt,
  };
}

/**
 * Summarizes whether a Weekly Check-In local notification should be scheduled and its copy,
 * designed for consumption by the local reminder scheduler (`0109`).
 */
export function getWeeklyCheckInNotificationSummary(
  evaluation: WeeklyCheckInEvaluation,
  prefs: WeeklyCheckInPreferences,
): WeeklyCheckInNotificationSummary {
  const title = "Weekly Check-In Ready";
  const weekKey = evaluation.status === "due" ? evaluation.snapshot.weekKey : evaluation.weekKey;
  if (!prefs.enabled || !prefs.notifyEnabled || evaluation.status !== "due") {
    return {
      shouldNotify: false,
      title,
      body: "",
      weekKey,
      notifyHour: prefs.notifyHour,
    };
  }

  const { snapshot } = evaluation;
  let body: string;
  if (snapshot.noChangeNeeded) {
    body = "Your estimated burn & daily targets are right on track — review your weekly check-in.";
  } else if (snapshot.maintenanceDeltaKcal > 0) {
    body = `Your estimated burn rose +${snapshot.maintenanceDeltaKcal} kcal/day — review your updated target.`;
  } else if (snapshot.maintenanceDeltaKcal < 0) {
    body = `Your estimated burn shifted ${snapshot.maintenanceDeltaKcal} kcal/day — review your updated target.`;
  } else {
    body = "Review your updated burn & calorie target for this week.";
  }

  return {
    shouldNotify: true,
    title,
    body,
    weekKey,
    notifyHour: prefs.notifyHour,
  };
}
