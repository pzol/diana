import { z } from "zod";
import { WEEKDAY_SHORT_LABELS, weekdayIndexFromDateKey } from "./dayBudgets";
import { formatKcal, parseDateKey, shiftDateKey, toDateKey } from "./nutrition";
import { HourSchema, type DateKey, type DayLogFlag, type FoodEntry, type Hour, type WeightEntry } from "./schemas";
import { getCompletedWeekRange, type WeeklyReviewSummary } from "./weeklyReview";

export const REMINDER_ID_PREFIX = "diana.reminder.";

export const EVENING_CLOSEOUT_KCAL_RATIO = 0.65;
export const MEAL_INFERENCE_LOOKBACK_DAYS = 14;
export const MEAL_INFERENCE_MIN_DAYS = 4;
export const MEAL_INFERENCE_MIN_GAP_HOURS = 3;
export const MEAL_INFERENCE_MAX_HOURS = 3;
export const MEAL_INFERENCE_MIN_SECONDARY_DAY_RATIO = 0.25;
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

export const WeeklyScheduleReminderSchema = z.object({
  enabled: z.boolean(),
  weekday: WeekdaySchema,
  hour: HourSchema,
  minute: MinuteSchema,
});
export type WeeklyScheduleReminder = z.infer<typeof WeeklyScheduleReminderSchema>;

export const WeeklyCheckInReminderSchema = WeeklyScheduleReminderSchema;
export type WeeklyCheckInReminder = WeeklyScheduleReminder;

export const WeeklyReviewReminderSchema = WeeklyScheduleReminderSchema;
export type WeeklyReviewReminder = WeeklyScheduleReminder;

export const DEFAULT_WEEKLY_REVIEW_REMINDER: WeeklyReviewReminder = {
  enabled: true,
  weekday: 1,
  hour: 8,
  minute: 30,
};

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
  weeklyReview: WeeklyReviewReminderSchema.default(DEFAULT_WEEKLY_REVIEW_REMINDER),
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
  weeklyReview: DEFAULT_WEEKLY_REVIEW_REMINDER,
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

export const ReminderKindSchema = z.enum([
  "weekly-checkin",
  "weekly-review",
  "meal-nudge",
  "evening-closeout",
  "morning-weighin",
]);
export type ReminderKind = z.infer<typeof ReminderKindSchema>;

export const ReminderRouteSchema = z.enum(["/", "/food-log", "/?openWeeklyReview=1"]);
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

export type ReminderFoodEntry = Pick<FoodEntry, "date" | "hour" | "kcal" | "status"> &
  Partial<Pick<FoodEntry, "name" | "mealId" | "mealLabel" | "loggedAt">>;

export type LastLoggedMealSummary = {
  title: string;
  kcal: number;
  date: DateKey;
  hour: Hour;
};

export type PlanLocalRemindersInput = {
  now: Date;
  preferences: ReminderPreferences;
  entries: ReadonlyArray<ReminderFoodEntry>;
  dayFlags: Readonly<Record<string, DayLogFlag | undefined>>;
  targetKcal: number;
  weightEntries: ReadonlyArray<Pick<WeightEntry, "date">>;
  horizonDays?: number;
  weeklyCheckInDue?: boolean;
  weeklyCheckInCompletedThisWeek?: boolean;
  weeklyReviewSummary?: WeeklyReviewSummary | null;
  weeklyReviewSummaries?: Readonly<Record<DateKey, WeeklyReviewSummary>>;
  weeklyReviewCompletedWeekKey?: DateKey | null;
};

/**
 * Builds priority-ranked, real-data notification copy for the Monday Weekly Review reminder:
 * 1. Streak milestone crossed
 * 2. Focus won or personal best
 * 3. Perfect 7/7 week (>= 80% macros)
 * 4. Solid week (3–6 days logged)
 * 5. Fallback teaser when `summary` is null or < 3 days logged
 */
export function buildWeeklyReviewNotificationCopy(summary: WeeklyReviewSummary | null): {
  title: string;
  body: string;
} {
  if (!summary || summary.loggedDays < 3) {
    return {
      title: "📊 Your Weekly Recap is ready",
      body: "See your earned stamps, weekly balance, and pick next week's focus.",
    };
  }

  const stampCount = summary.stamps.length;
  const stampLabel = stampCount === 1 ? "stamp" : "stamps";

  // 1. Streak milestone crossed
  if (summary.streakMilestone !== null) {
    const milestoneFormatted = summary.streakMilestone.toLocaleString("en-US");
    const weightNote =
      summary.weightTrendDeltaKg !== null
        ? ` and ${summary.weightTrendDeltaKg > 0 ? "+" : ""}${summary.weightTrendDeltaKg.toFixed(1)} kg on 7d EMA`
        : "";
    return {
      title: `🏆 ${milestoneFormatted}-day streak${stampCount > 0 ? ` + ${stampCount} ${stampLabel} unlocked!` : " unlocked!"}`,
      body: `${summary.countedDays}/7 logged${weightNote}. Tap to claim your milestone stamp.`,
    };
  }

  // 2. Focus won or personal best
  const focusWon = summary.focusResult?.achieved === true;
  const topBest = summary.personalBests[0] ?? null;
  if (focusWon || topBest) {
    const title =
      focusWon && topBest
        ? `✨ Focus won & new ${topBest.label.toLowerCase()}!`
        : focusWon
          ? "✨ Last week's focus won!"
          : `✨ New personal best: ${topBest!.label}!`;
    const macroPart =
      summary.overallMacroCompliancePct !== null ? `hit ${summary.overallMacroCompliancePct}% macros, ` : "";
    const stampPart = stampCount > 0 ? `and earned ${stampCount} ${stampLabel}.` : "and your recap is ready.";
    const lead = focusWon ? "You beat last week's focus, " : "Standout week — ";
    return {
      title,
      body: `${lead}${macroPart}${stampPart}`,
    };
  }

  // 3. Perfect 7/7 week (>= 80% macros)
  if (
    summary.isFullWeekCounted &&
    summary.overallMacroCompliancePct !== null &&
    summary.overallMacroCompliancePct >= 80
  ) {
    return {
      title: `🔥 Perfect 7/7 week · ${summary.overallMacroCompliancePct}% macros`,
      body: `${stampCount > 0 ? `${stampCount} weekly ${stampLabel}` : "Your weekly recap"} ready to claim. See your #1 lever for next week →`,
    };
  }

  // 4. Solid week (3–6 days logged, or 7/7 with < 80% macros)
  const bestDayPart = summary.bestDay
    ? `Best day: ${WEEKDAY_SHORT_LABELS[weekdayIndexFromDateKey(summary.bestDay.dateKey)] ?? summary.bestDay.dateKey} (${summary.bestDay.compliancePct}%). `
    : "";
  return {
    title: `Your Weekly Recap is ready (${summary.loggedDays}/7 days)`,
    body: `${bestDayPart}Claim your stamps & set next week's focus.`,
  };
}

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
 * Infers up to 3 typical meal hours (>= 3h apart from each other) from the 14 complete days preceding `todayKey`.
 * Returns an empty array when fewer than 4 distinct days have eaten entries in that window.
 * Secondary/tertiary meal hours must appear on at least 25% of logged days (min 2 days) so one-off snacks are ignored.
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

  const minSecondaryDays = Math.max(2, Math.ceil(loggedDays.size * MEAL_INFERENCE_MIN_SECONDARY_DAY_RATIO));
  const chosen: Hour[] = [first.hour];
  for (let i = 1; i < ranked.length && chosen.length < MEAL_INFERENCE_MAX_HOURS; i += 1) {
    const candidate = ranked[i];
    if (!candidate) continue;
    if (candidate.dayCount < minSecondaryDays) continue;
    if (chosen.every((picked) => Math.abs(candidate.hour - picked) >= MEAL_INFERENCE_MIN_GAP_HOURS)) {
      chosen.push(candidate.hour);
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

function truncateMealTitle(raw: string, maxLen = 40): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

function summarizeMealGroup(group: ReadonlyArray<ReminderFoodEntry>): LastLoggedMealSummary | null {
  const first = group[0];
  if (!first) return null;

  let totalKcal = 0;
  let explicitLabel: string | undefined;
  const itemNames: string[] = [];

  for (const entry of group) {
    totalKcal += Math.max(0, entry.kcal);
    if (!explicitLabel && entry.mealLabel?.trim()) {
      explicitLabel = entry.mealLabel.trim();
    }
    const name = entry.name?.trim();
    if (name) {
      itemNames.push(name);
    }
  }

  let title: string | undefined = explicitLabel;
  if (!title && itemNames.length > 0) {
    const lead = itemNames[0]!;
    title = itemNames.length > 1 ? `${lead} + ${itemNames.length - 1} more` : lead;
  }
  if (!title) return null;

  return {
    title: truncateMealTitle(title),
    kcal: Math.round(totalKcal),
    date: first.date,
    hour: first.hour,
  };
}

function findLatestMealInEntries(entries: ReadonlyArray<ReminderFoodEntry>): LastLoggedMealSummary | null {
  if (entries.length === 0) return null;

  const groups = new Map<
    string,
    {
      date: DateKey;
      hour: Hour;
      latestLoggedAt: string;
      entries: ReminderFoodEntry[];
    }
  >();

  for (const entry of entries) {
    const key = `${entry.date}|${String(entry.hour).padStart(2, "0")}|${entry.mealId ?? ""}`;
    const existing = groups.get(key);
    const loggedAt = entry.loggedAt ?? "";
    if (existing) {
      existing.entries.push(entry);
      if (loggedAt > existing.latestLoggedAt) {
        existing.latestLoggedAt = loggedAt;
      }
    } else {
      groups.set(key, {
        date: entry.date,
        hour: entry.hour,
        latestLoggedAt: loggedAt,
        entries: [entry],
      });
    }
  }

  const ordered = [...groups.values()].sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a.hour !== b.hour) return b.hour - a.hour;
    if (a.latestLoggedAt !== b.latestLoggedAt) return a.latestLoggedAt > b.latestLoggedAt ? -1 : 1;
    return 0;
  });

  for (const group of ordered) {
    const summary = summarizeMealGroup(group.entries);
    if (summary) return summary;
  }
  return null;
}

/**
 * Finds the most recent eaten meal logged on or before `todayKey`, preferring meals
 * logged within `[mealHour - 1, mealHour + 1]` and falling back to the most recent
 * eaten meal overall when that hour window has no history yet.
 */
export function findLastLoggedMealForWindow(
  entries: ReadonlyArray<ReminderFoodEntry>,
  todayKey: DateKey,
  mealHour: Hour,
): LastLoggedMealSummary | null {
  const windowMatches: ReminderFoodEntry[] = [];
  const allPastEaten: ReminderFoodEntry[] = [];

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    if (entry.date > todayKey) continue;
    allPastEaten.push(entry);
    if (entry.hour >= mealHour - 1 && entry.hour <= mealHour + 1) {
      windowMatches.push(entry);
    }
  }

  return findLatestMealInEntries(windowMatches) ?? findLatestMealInEntries(allPastEaten);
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
    let scheduledCheckInMinutes: number | null = null;
    if (
      preferences.weeklyCheckIn.enabled &&
      input.weeklyCheckInDue === true &&
      !input.weeklyCheckInCompletedThisWeek &&
      dayOfWeek === preferences.weeklyCheckIn.weekday
    ) {
      const beforeCount = planned.length;
      maybePush(dateKey, preferences.weeklyCheckIn.hour, preferences.weeklyCheckIn.minute, {
        id: `${REMINDER_ID_PREFIX}weekly-checkin.${dateKey}`,
        kind: "weekly-checkin",
        title: "Weekly Check-In ready",
        body: "Review your weight trend and update this week's calorie and macro targets.",
        route: "/",
      });
      if (planned.length > beforeCount) {
        scheduledCheckInMinutes = preferences.weeklyCheckIn.hour * 60 + preferences.weeklyCheckIn.minute;
      }
    }

    // 1b. Weekly Review Recap (scheduled on configured weekday, e.g. Monday 08:30)
    const weeklyReviewPref = preferences.weeklyReview;
    if (weeklyReviewPref.enabled && dayOfWeek === weeklyReviewPref.weekday) {
      const targetWeek = getCompletedWeekRange(dateKey, 0);
      const alreadyClaimed = input.weeklyReviewCompletedWeekKey === targetWeek.weekKey;
      const summaryForDate =
        input.weeklyReviewSummaries?.[targetWeek.weekKey] ??
        (input.weeklyReviewSummary?.weekKey === targetWeek.weekKey ? input.weeklyReviewSummary : null);
      const hasTooFewDays = summaryForDate !== null && summaryForDate.loggedDays < 3;
      const missingFromSummariesMap = input.weeklyReviewSummaries !== undefined && summaryForDate === null;

      if (!alreadyClaimed && !hasTooFewDays && !missingFromSummariesMap) {
        const origMinutes = weeklyReviewPref.hour * 60 + weeklyReviewPref.minute;
        let reviewMinutes = origMinutes;
        if (scheduledCheckInMinutes !== null && Math.abs(origMinutes - scheduledCheckInMinutes) < 60) {
          const shiftedMinutes = scheduledCheckInMinutes + 60;
          if (
            shiftedMinutes < 24 * 60 &&
            !isMinuteInQuietHours(Math.floor(shiftedMinutes / 60), shiftedMinutes % 60, preferences.quietHours)
          ) {
            reviewMinutes = shiftedMinutes;
          }
        }
        const reviewHour = Math.floor(reviewMinutes / 60);
        const reviewMinute = reviewMinutes % 60;
        const copy = buildWeeklyReviewNotificationCopy(summaryForDate);
        maybePush(dateKey, reviewHour, reviewMinute, {
          id: `${REMINDER_ID_PREFIX}weekly-review.${dateKey}`,
          kind: "weekly-review",
          title: copy.title,
          body: copy.body,
          route: "/?openWeeklyReview=1",
        });
      }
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
        const lastMeal = findLastLoggedMealForWindow(entries, todayKey, mealHour);
        const body = lastMeal
          ? `Usual ${label} window — log "${lastMeal.title}" (${formatKcal(lastMeal.kcal)} kcal), quick-log, or repeat yesterday?`
          : `Usual ${label} window — quick-log or repeat yesterday?`;
        maybePush(dateKey, mealHour, MEAL_NUDGE_OFFSET_MINUTES, {
          id: `${REMINDER_ID_PREFIX}meal-nudge.${dateKey}.${String(mealHour).padStart(2, "0")}`,
          kind: "meal-nudge",
          title: `Usual ${label} window`,
          body,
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
