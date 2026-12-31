import {
  buildWeeklyReviewSummary,
  getCompletedWeekRange,
  shiftDateKey,
  type DailyActivityEntry,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type GoalPlan,
  type NutriScoreSystem,
  type WeeklyReviewClaimRecord,
  type WeeklyReviewFocusRecord,
  type WeeklyReviewSummary,
  type WeightEntry,
} from "@diana/contracts";

export type BuildWeeklyReviewSummariesForRemindersInput = {
  todayKey: DateKey;
  entries: readonly FoodEntry[];
  baseTargets: DailyTargets;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  weightEntries: readonly WeightEntry[];
  activityEntries: readonly DailyActivityEntry[];
  goalPlan?: GoalPlan | null;
  showAlcohol?: boolean;
  nutriScoreSystem?: NutriScoreSystem;
  weeklyReviewFocuses?: Readonly<Record<DateKey, WeeklyReviewFocusRecord>>;
  weeklyReviewClaims?: Readonly<Record<DateKey, WeeklyReviewClaimRecord>>;
  lastDismissedReviewWeekKey?: DateKey;
};

export type WeeklyReviewReminderContext = {
  weeklyReviewSummaries: Record<DateKey, WeeklyReviewSummary>;
  weeklyReviewCompletedWeekKey: DateKey | null;
};

/**
 * Computes Weekly Review summaries for both:
 * 1. `lastCompletedWeek` (needed when today is Monday before the reminder trigger time)
 * 2. `currentWeekStart` (`lastCompletedWeek + 7d`, needed on Mon–Sun to pre-populate the
 *    upcoming Monday morning reminder with real-data copy for the week finishing on Sunday).
 */
export function buildWeeklyReviewSummariesForReminders(
  input: BuildWeeklyReviewSummariesForRemindersInput,
): WeeklyReviewReminderContext {
  const lastCompletedWeek = getCompletedWeekRange(input.todayKey, 0);
  const currentWeekStart = shiftDateKey(lastCompletedWeek.weekKey, 7);

  const weekStarts: readonly DateKey[] = [lastCompletedWeek.weekKey, currentWeekStart];
  const weeklyReviewSummaries: Record<DateKey, WeeklyReviewSummary> = {};

  for (const weekStartDate of weekStarts) {
    weeklyReviewSummaries[weekStartDate] = buildWeeklyReviewSummary({
      entries: input.entries,
      baseTargets: input.baseTargets,
      weekStartDate,
      dayFlags: input.dayFlags,
      weightEntries: input.weightEntries,
      activityEntries: input.activityEntries,
      goalPlan: input.goalPlan,
      showAlcohol: input.showAlcohol,
      nutriScoreSystem: input.nutriScoreSystem,
      lockedFocus: input.weeklyReviewFocuses?.[weekStartDate] ?? null,
    });
  }

  const weeklyReviewCompletedWeekKey =
    input.weeklyReviewClaims?.[lastCompletedWeek.weekKey] ||
    input.lastDismissedReviewWeekKey === lastCompletedWeek.weekKey
      ? lastCompletedWeek.weekKey
      : null;

  return {
    weeklyReviewSummaries,
    weeklyReviewCompletedWeekKey,
  };
}
