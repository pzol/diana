import {
  computeDynamicTdee,
  DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
  evaluateWeeklyCheckIn,
  formatSeasonLabel,
  getLeagueForXp,
  getSeasonKey,
  getTargetsForDate,
  getWeeklyCheckInNotificationSummary,
  parseDateKey,
  planLocalReminders,
  toDateKey,
  type FoodEntry,
  type ReminderMealMedalsSummary,
} from "@diana/contracts";
import { reconcileLocalReminders } from "@/lib/localReminders";
import { buildWeeklyReviewSummariesForReminders } from "@/lib/reminderReconcilerCore";
import { activityStoreActions, getActivitySnapshot } from "@/store/activityStore";
import type { FoodLogState } from "@/store/foodLogEngine";
import { getRemindersSnapshot, remindersStoreActions } from "@/store/remindersStore";

const RECONCILE_DEBOUNCE_MS = 250;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let latestState: FoodLogState | null = null;

function resolveLastEatenFoodLogAtIso(entries: readonly FoodEntry[]): string | null {
  let latestMs: number | null = null;
  let latestIso: string | null = null;

  for (const entry of entries) {
    if (entry.status === "planned") continue;
    let ms: number | null = null;
    let iso: string | null = null;

    if (entry.loggedAt) {
      const parsed = Date.parse(entry.loggedAt);
      if (Number.isFinite(parsed)) {
        ms = parsed;
        iso = entry.loggedAt;
      }
    }

    if (ms === null) {
      const synthesized = parseDateKey(entry.date);
      synthesized.setHours(entry.hour, 0, 0, 0);
      const synthesizedMs = synthesized.getTime();
      if (Number.isFinite(synthesizedMs)) {
        ms = synthesizedMs;
        iso = synthesized.toISOString();
      }
    }

    if (ms !== null && iso !== null && (latestMs === null || ms > latestMs)) {
      latestMs = ms;
      latestIso = iso;
    }
  }

  return latestIso;
}

async function runReconciliation(state: FoodLogState): Promise<void> {
  try {
    await Promise.all([remindersStoreActions.hydrate(), activityStoreActions.hydrate()]);
    const { preferences } = getRemindersSnapshot();
    const { entries: activityEntries } = getActivitySnapshot();
    const now = new Date();
    const todayKey = toDateKey(now);
    const todayTargetKcal = getTargetsForDate(todayKey, state.targets).kcal;
    const checkInPrefs = state.weeklyCheckIn ?? DEFAULT_WEEKLY_CHECK_IN_PREFERENCES;
    const dynamicTdee = computeDynamicTdee({
      entries: state.entries,
      weightEntries: state.weightEntries,
      todayKey,
      goalPlan: state.goalPlan,
      dayFlags: state.dayFlags,
    });
    const checkInEval = evaluateWeeklyCheckIn({
      todayKey,
      goalPlan: state.goalPlan,
      currentTargets: state.targets,
      dynamicTdee,
      entries: state.entries,
      weightEntries: state.weightEntries,
      dayFlags: state.dayFlags,
      preferences: checkInPrefs,
    });
    const checkInNotification = getWeeklyCheckInNotificationSummary(checkInEval, checkInPrefs);
    const { weeklyReviewSummaries, weeklyReviewCompletedWeekKey } = buildWeeklyReviewSummariesForReminders({
      todayKey,
      entries: state.entries,
      baseTargets: state.targets,
      dayFlags: state.dayFlags,
      weightEntries: state.weightEntries,
      activityEntries,
      goalPlan: state.goalPlan,
      showAlcohol: state.showAlcohol,
      nutriScoreSystem: state.nutriScoreSystem,
      weeklyReviewFocuses: state.weeklyReviewFocuses,
      weeklyReviewClaims: state.weeklyReviewClaims,
      lastDismissedReviewWeekKey: state.lastDismissedReviewWeekKey,
    });
    const lastFoodLogAtIso = resolveLastEatenFoodLogAtIso(state.entries);
    const mealMedalsSummary: ReminderMealMedalsSummary | null = state.showMealMedals
      ? {
          xpToNextLeague: getLeagueForXp(state.mealMedals.totalXp).xpToNextLeague,
          seasonLabel: formatSeasonLabel(getSeasonKey(todayKey)),
          unseenMedalCount: state.mealMedals.awards.filter((award) => !award.seenAt).length,
        }
      : null;
    const planned = planLocalReminders({
      now,
      preferences,
      entries: state.entries,
      dayFlags: state.dayFlags,
      targetKcal: todayTargetKcal,
      weightEntries: state.weightEntries,
      weeklyCheckInDue: checkInNotification.shouldNotify,
      weeklyCheckInCompletedThisWeek: checkInEval.status === "not-due" && checkInEval.reason === "already-completed",
      weeklyReviewSummaries,
      weeklyReviewCompletedWeekKey,
      lastFoodLogAtIso,
      mealMedalsSummary,
    });
    await reconcileLocalReminders(planned);
  } catch {
    // Non-fatal: reminder reconciliation must never throw or disrupt app state.
  }
}

export function scheduleReminderReconciliation(state: FoodLogState): void {
  latestState = state;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const nextState = latestState;
    if (nextState) {
      void runReconciliation(nextState);
    }
  }, RECONCILE_DEBOUNCE_MS);
}

export function reconcileRemindersNow(state: FoodLogState): Promise<void> {
  latestState = state;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return runReconciliation(state);
}
