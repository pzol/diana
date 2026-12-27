import { z } from "zod";
import { formatKcal, parseDateKey, shiftDateKey, toDateKey } from "./nutrition";
import { HourSchema, type DateKey, type DayLogFlag, type FoodEntry, type Hour, type WeightEntry } from "./schemas";

export const REMINDER_ID_PREFIX = "diana.reminder.";

export const EVENING_CLOSEOUT_KCAL_RATIO = 0.65;
export const MEAL_INFERENCE_LOOKBACK_DAYS = 14;
export const MEAL_INFERENCE_MIN_DAYS = 4;
export const MEAL_INFERENCE_MIN_GAP_HOURS = 3;
export const MEAL_NUDGE_OFFSET_MINUTES = 30;
export const DEFAULT_REMINDER_HORIZON_DAYS = 7;

export const WeekdaySchema = z.number().int().min(0).max(6);
export type Weekday = z.infer<typeof WeekdaySchema>;

export const MinuteSchema = z.number().int().min(0).max(59);
export type Minute = z.infer<typeof MinuteSchema>;

export const ReminderQuietHoursSchema = z.object({
  startHour: HourSchema,
  startMinute: MinuteSchema,
  endHour: HourSchema,
  endMinute: MinuteSchema,
});
export type ReminderQuietHours = z.infer<typeof ReminderQuietHoursSchema>;

export const WeeklyCheckInReminderSchema = z.object({
  enabled: z.boolean(),
  weekday: WeekdaySchema,
  hour: HourSchema,
  minute: MinuteSchema,
});
export type WeeklyCheckInReminder = z.infer<typeof WeeklyCheckInReminderSchema>;

export const MealNudgeModeSchema = z.enum(["auto", "manual"]);
export type MealNudgeMode = z.infer<typeof MealNudgeModeSchema>;

export const MealNudgeReminderSchema = z.object({
  enabled: z.boolean(),
  mode: MealNudgeModeSchema,
  manualHours: z.array(HourSchema).max(2),
});
export type MealNudgeReminder = z.infer<typeof MealNudgeReminderSchema>;

export const EveningCloseOutReminderSchema = z.object({
  enabled: z.boolean(),
  hour: HourSchema,
  minute: MinuteSchema,
});
export type EveningCloseOutReminder = z.infer<typeof EveningCloseOutReminderSchema>;

export const MorningWeighInReminderSchema = z.object({
  enabled: z.boolean(),
  hour: HourSchema,
  minute: MinuteSchema,
});
export type MorningWeighInReminder = z.infer<typeof MorningWeighInReminderSchema>;

export const ReminderPreferencesSchema = z.object({
  enabled: z.boolean(),
  quietHours: ReminderQuietHoursSchema,
  weeklyCheckIn: WeeklyCheckInReminderSchema,
  mealNudge: MealNudgeReminderSchema,
  eveningCloseOut: EveningCloseOutReminderSchema,
  morningWeighIn: MorningWeighInReminderSchema,
});
export type ReminderPreferences = z.infer<typeof ReminderPreferencesSchema>;

export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  enabled: false,
  quietHours: {
    startHour: 22,
    startMinute: 0,
    endHour: 7,
    endMinute: 0,
  },
  weeklyCheckIn: {
    enabled: true,
    weekday: 1,
    hour: 9,
    minute: 0,
  },
  mealNudge: {
    enabled: false,
    mode: "auto",
    manualHours: [12, 19],
  },
  eveningCloseOut: {
    enabled: true,
    hour: 21,
    minute: 0,
  },
  morningWeighIn: {
    enabled: true,
    hour: 8,
    minute: 0,
  },
};

export const ReminderKindSchema = z.enum(["weekly-checkin", "meal-nudge", "evening-closeout", "morning-weighin"]);
export type ReminderKind = z.infer<typeof ReminderKindSchema>;

export const ReminderRouteSchema = z.enum(["/", "/food-log"]);
export type ReminderRoute = z.infer<typeof ReminderRouteSchema>;

export const PlannedReminderSchema = z.object({
  id: z.string().min(1),
  kind: ReminderKindSchema,
  triggerAtIso: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  route: ReminderRouteSchema,
});
export type PlannedReminder = z.infer<typeof PlannedReminderSchema>;

export type PlanLocalRemindersInput = {
  now: Date;
  preferences: ReminderPreferences;
  entries: ReadonlyArray<Pick<FoodEntry, "date" | "hour" | "kcal" | "status">>;
  dayFlags: Readonly<Record<string, DayLogFlag | undefined>>;
  targetKcal: number;
  weightEntries: ReadonlyArray<Pick<WeightEntry, "date">>;
  horizonDays?: number;
  weeklyCheckInDue?: boolean;
  weeklyCheckInCompletedThisWeek?: boolean;
};

export function isMinuteInQuietHours(hour: number, minute: number, quietHours: ReminderQuietHours): boolean {
  const t = hour * 60 + minute;
  const start = quietHours.startHour * 60 + quietHours.startMinute;
  const end = quietHours.endHour * 60 + quietHours.endMinute;
  if (start === end) return false;
  if (start < end) {
    return t >= start && t < end;
  }
  return t >= start || t < end;
}

/**
 * Infers up to 2 typical meal hours (>= 3h apart) from the 14 complete days preceding `todayKey`.
 * Returns an empty array when fewer than 4 distinct days have eaten entries in that window.
 */
export function inferUsualMealHours(
  entries: ReadonlyArray<Pick<FoodEntry, "date" | "hour" | "status">>,
  todayKey: DateKey,
): Hour[] {
  const startKey = shiftDateKey(todayKey, -MEAL_INFERENCE_LOOKBACK_DAYS);
  const endKey = shiftDateKey(todayKey, -1);

  const loggedDays = new Set<DateKey>();
  const daysByHour = new Map<Hour, Set<DateKey>>();
  const countByHour = new Map<Hour, number>();

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date < startKey || entry.date > endKey) continue;
    if (!Number.isInteger(entry.hour) || entry.hour < 0 || entry.hour > 23) continue;

    loggedDays.add(entry.date);
    let hourDays = daysByHour.get(entry.hour);
    if (!hourDays) {
      hourDays = new Set<DateKey>();
      daysByHour.set(entry.hour, hourDays);
    }
    hourDays.add(entry.date);
    countByHour.set(entry.hour, (countByHour.get(entry.hour) ?? 0) + 1);
  }

  if (loggedDays.size < MEAL_INFERENCE_MIN_DAYS) {
    return [];
  }

  const ranked = Array.from(daysByHour.entries())
    .map(([hour, days]) => ({
      hour,
      dayCount: days.size,
      entryCount: countByHour.get(hour) ?? 0,
    }))
    .sort((a, b) => {
      if (b.dayCount !== a.dayCount) return b.dayCount - a.dayCount;
      if (b.entryCount !== a.entryCount) return b.entryCount - a.entryCount;
      return a.hour - b.hour;
    });

  const first = ranked[0];
  if (!first) return [];

  const chosen: Hour[] = [first.hour];
  for (let i = 1; i < ranked.length; i += 1) {
    const candidate = ranked[i];
    if (!candidate) continue;
    if (Math.abs(candidate.hour - first.hour) >= MEAL_INFERENCE_MIN_GAP_HOURS) {
      chosen.push(candidate.hour);
      break;
    }
  }

  return chosen.sort((a, b) => a - b);
}

function buildLocalTriggerDate(dateKey: DateKey, hour: number, minute: number): Date {
  const d = parseDateKey(dateKey);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function mealWindowLabel(hour: Hour): string {
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 18) return "snack";
  return "dinner";
}

function normalizeManualHours(hours: readonly Hour[]): Hour[] {
  const unique = new Set<Hour>();
  for (const h of hours) {
    if (Number.isInteger(h) && h >= 0 && h <= 23) {
      unique.add(h);
    }
  }
  return Array.from(unique)
    .sort((a, b) => a - b)
    .slice(0, 2);
}

export function planLocalReminders(input: PlanLocalRemindersInput): PlannedReminder[] {
  const { now, preferences, entries, dayFlags, targetKcal, weightEntries } = input;
  if (!preferences.enabled) return [];

  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];

  const todayKey = toDateKey(now);
  const horizonDays = Math.max(1, Math.min(14, Math.floor(input.horizonDays ?? DEFAULT_REMINDER_HORIZON_DAYS)));

  const eatenHoursByDate = new Map<DateKey, Set<Hour>>();
  let todayEatenCount = 0;
  let todayEatenKcal = 0;

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    let hours = eatenHoursByDate.get(entry.date);
    if (!hours) {
      hours = new Set<Hour>();
      eatenHoursByDate.set(entry.date, hours);
    }
    hours.add(entry.hour);
    if (entry.date === todayKey) {
      todayEatenCount += 1;
      todayEatenKcal += Math.max(0, entry.kcal);
    }
  }

  const weightDates = new Set<DateKey>();
  for (const w of weightEntries) {
    weightDates.add(w.date);
  }

  const mealHours: Hour[] = preferences.mealNudge.enabled
    ? preferences.mealNudge.mode === "manual"
      ? normalizeManualHours(preferences.mealNudge.manualHours)
      : inferUsualMealHours(entries, todayKey)
    : [];

  const planned: PlannedReminder[] = [];

  const maybePush = (
    dateKey: DateKey,
    hour: number,
    minute: number,
    reminder: Omit<PlannedReminder, "triggerAtIso">,
  ) => {
    if (isMinuteInQuietHours(hour, minute, preferences.quietHours)) return;
    const triggerDate = buildLocalTriggerDate(dateKey, hour, minute);
    if (triggerDate.getTime() <= nowMs) return;
    planned.push({
      ...reminder,
      triggerAtIso: triggerDate.toISOString(),
    });
  };

  for (let dayOffset = 0; dayOffset < horizonDays; dayOffset += 1) {
    const dateKey = shiftDateKey(todayKey, dayOffset);
    const isToday = dayOffset === 0;
    const dayOfWeek = buildLocalTriggerDate(dateKey, 12, 0).getDay();

    // 1. Weekly Check-In (only when explicitly due and not yet completed this week)
    if (
      preferences.weeklyCheckIn.enabled &&
      input.weeklyCheckInDue === true &&
      !input.weeklyCheckInCompletedThisWeek &&
      dayOfWeek === preferences.weeklyCheckIn.weekday
    ) {
      maybePush(dateKey, preferences.weeklyCheckIn.hour, preferences.weeklyCheckIn.minute, {
        id: `${REMINDER_ID_PREFIX}weekly-checkin.${dateKey}`,
        kind: "weekly-checkin",
        title: "Weekly Check-In ready",
        body: "Review your weight trend and update this week's calorie and macro targets.",
        route: "/",
      });
    }

    // 2. Usual-Hour Meal Nudge (suppressed on fasting days or when eaten entry exists in [hour - 1, hour + 1])
    if (preferences.mealNudge.enabled && mealHours.length > 0 && dayFlags[dateKey] !== "fasting") {
      const dayEatenHours = eatenHoursByDate.get(dateKey);
      for (const mealHour of mealHours) {
        let hasEntryInWindow = false;
        if (dayEatenHours) {
          for (let h = mealHour - 1; h <= mealHour + 1; h += 1) {
            if (dayEatenHours.has(h as Hour)) {
              hasEntryInWindow = true;
              break;
            }
          }
        }
        if (hasEntryInWindow) continue;

        const label = mealWindowLabel(mealHour);
        maybePush(dateKey, mealHour, MEAL_NUDGE_OFFSET_MINUTES, {
          id: `${REMINDER_ID_PREFIX}meal-nudge.${dateKey}.${String(mealHour).padStart(2, "0")}`,
          kind: "meal-nudge",
          title: `Usual ${label} window`,
          body: `Usual ${label} window — quick-log or repeat yesterday?`,
          route: "/food-log",
        });
      }
    }

    // 3. Evening Close-Out (today only: >= 1 eaten entry, < 65% of target, and not partial/fasting)
    if (preferences.eveningCloseOut.enabled && isToday) {
      const dayFlag = dayFlags[dateKey];
      const flagged = dayFlag === "partial" || dayFlag === "fasting";
      const isHalfLogged =
        todayEatenCount >= 1 && targetKcal > 0 && todayEatenKcal < targetKcal * EVENING_CLOSEOUT_KCAL_RATIO;
      if (!flagged && isHalfLogged) {
        maybePush(dateKey, preferences.eveningCloseOut.hour, preferences.eveningCloseOut.minute, {
          id: `${REMINDER_ID_PREFIX}evening-closeout.${dateKey}`,
          kind: "evening-closeout",
          title: "Evening check-in",
          body: `Today looks half-logged (${formatKcal(todayEatenKcal)} / ${formatKcal(targetKcal)} kcal). Finish logging or mark Partially Logged to keep your burn estimate accurate.`,
          route: "/food-log",
        });
      }
    }

    // 4. Morning Weigh-In
    if (preferences.morningWeighIn.enabled && !weightDates.has(dateKey)) {
      maybePush(dateKey, preferences.morningWeighIn.hour, preferences.morningWeighIn.minute, {
        id: `${REMINDER_ID_PREFIX}morning-weighin.${dateKey}`,
        kind: "morning-weighin",
        title: "Morning weigh-in",
        body: "Log your morning weight to keep your trend and burn estimate up to date.",
        route: "/",
      });
    }
  }

  return planned.sort((a, b) => {
    if (a.triggerAtIso !== b.triggerAtIso) return a.triggerAtIso < b.triggerAtIso ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
