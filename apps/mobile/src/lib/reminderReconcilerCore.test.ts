import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_DAILY_TARGETS,
  DEFAULT_REMINDER_PREFERENCES,
  planLocalReminders,
  shiftDateKey,
  type DateKey,
  type FoodEntry,
  type ReminderPreferences,
} from "@diana/contracts";
import { buildWeeklyReviewSummariesForReminders } from "./reminderReconcilerCore";

function makeEntry(date: DateKey, kcal: number, protein = 150, fat = 60, carbs = 200): FoodEntry {
  return {
    id: `entry-${date}-${kcal}`,
    date,
    hour: 12,
    foodId: "pl-chicken",
    name: "Pierś z kurczaka",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 300,
    totalGrams: 300,
    kcal,
    protein,
    fat,
    carbs,
    loggedAt: `${date}T12:00:00.000Z`,
  };
}

function makeWeeklyReviewEnabledPrefs(): ReminderPreferences {
  return {
    ...DEFAULT_REMINDER_PREFERENCES,
    enabled: true,
    weeklyCheckIn: { ...DEFAULT_REMINDER_PREFERENCES.weeklyCheckIn, enabled: false },
    mealNudge: { ...DEFAULT_REMINDER_PREFERENCES.mealNudge, enabled: false },
    eveningCloseOut: { ...DEFAULT_REMINDER_PREFERENCES.eveningCloseOut, enabled: false },
    morningWeighIn: { ...DEFAULT_REMINDER_PREFERENCES.morningWeighIn, enabled: false },
    weeklyReview: { enabled: true, weekday: 1, hour: 8, minute: 30 },
  };
}

describe("reminderReconcilerCore", () => {
  it("populates Monday 08:30 reminder on Sunday evening with real 2026-12-21 summary copy (not fallback)", () => {
    // Sunday evening, 2026-12-27 20:00 local time
    const now = new Date(2026, 11, 27, 20, 0, 0);
    const todayKey: DateKey = "2026-12-27";

    // Log all 7 days of the week finishing Sunday (2026-12-21 .. 2026-12-27)
    const entries: FoodEntry[] = [];
    for (let i = 0; i < 7; i += 1) {
      const date = shiftDateKey("2026-12-21", i);
      entries.push(
        makeEntry(
          date,
          DEFAULT_DAILY_TARGETS.kcal,
          DEFAULT_DAILY_TARGETS.protein,
          DEFAULT_DAILY_TARGETS.fat,
          DEFAULT_DAILY_TARGETS.carbs,
        ),
      );
    }

    const ctx = buildWeeklyReviewSummariesForReminders({
      todayKey,
      entries,
      baseTargets: DEFAULT_DAILY_TARGETS,
      dayFlags: {},
      weightEntries: [],
      activityEntries: [],
      goalPlan: null,
      showAlcohol: true,
      weeklyReviewFocuses: {
        "2026-12-21": {
          weekKey: "2026-12-21",
          kind: "log-all-days",
          targetValue: 7,
          title: "Log all 7 days",
          lockedAt: "2026-12-21T08:00:00.000Z",
        },
      },
    });

    assert.ok(ctx.weeklyReviewSummaries["2026-12-14"], "includes lastCompletedWeek (2026-12-14)");
    assert.ok(ctx.weeklyReviewSummaries["2026-12-21"], "includes currentWeekStart (2026-12-21)");
    assert.equal(ctx.weeklyReviewSummaries["2026-12-21"]?.loggedDays, 7);
    assert.equal(ctx.weeklyReviewSummaries["2026-12-21"]?.focusResult?.achieved, true);
    assert.equal(ctx.weeklyReviewCompletedWeekKey, null);

    const planned = planLocalReminders({
      now,
      preferences: makeWeeklyReviewEnabledPrefs(),
      entries,
      dayFlags: {},
      targetKcal: DEFAULT_DAILY_TARGETS.kcal,
      weightEntries: [],
      weeklyReviewSummaries: ctx.weeklyReviewSummaries,
      weeklyReviewCompletedWeekKey: ctx.weeklyReviewCompletedWeekKey,
    });

    const reviewReminder = planned.find((r) => r.kind === "weekly-review");
    assert.ok(reviewReminder, "schedules Monday 2026-12-28 08:30 weekly-review reminder");
    assert.equal(reviewReminder.id, "diana.reminder.weekly-review.2026-12-28");
    assert.equal(reviewReminder.route, "/?openWeeklyReview=1");
    assert.notEqual(
      reviewReminder.title,
      "📊 Your Weekly Recap is ready",
      "must use real-data copy rather than fallback teaser",
    );
  });

  it("suppresses the Monday weekly-review notification when 0 days were logged in the finishing week", () => {
    const now = new Date(2026, 11, 27, 20, 0, 0);
    const todayKey: DateKey = "2026-12-27";

    const ctx = buildWeeklyReviewSummariesForReminders({
      todayKey,
      entries: [],
      baseTargets: DEFAULT_DAILY_TARGETS,
      dayFlags: {},
      weightEntries: [],
      activityEntries: [],
      goalPlan: null,
      showAlcohol: true,
    });

    assert.equal(ctx.weeklyReviewSummaries["2026-12-21"]?.loggedDays, 0);

    const planned = planLocalReminders({
      now,
      preferences: makeWeeklyReviewEnabledPrefs(),
      entries: [],
      dayFlags: {},
      targetKcal: DEFAULT_DAILY_TARGETS.kcal,
      weightEntries: [],
      weeklyReviewSummaries: ctx.weeklyReviewSummaries,
      weeklyReviewCompletedWeekKey: ctx.weeklyReviewCompletedWeekKey,
    });

    const reviewReminder = planned.find((r) => r.kind === "weekly-review");
    assert.equal(reviewReminder, undefined, "0 logged days must suppress weekly-review notification");
  });

  it("marks weeklyReviewCompletedWeekKey when last completed week is claimed or dismissed", () => {
    const base = {
      todayKey: "2026-12-28" as DateKey, // Monday -> lastCompletedWeek is 2026-12-21
      entries: [],
      baseTargets: DEFAULT_DAILY_TARGETS,
      dayFlags: {},
      weightEntries: [],
      activityEntries: [],
      goalPlan: null,
      showAlcohol: true,
    };

    const claimed = buildWeeklyReviewSummariesForReminders({
      ...base,
      weeklyReviewClaims: {
        "2026-12-21": {
          weekKey: "2026-12-21",
          claimedAt: "2026-12-28T07:00:00.000Z",
          stampIds: ["perfect-week"],
        },
      },
    });
    assert.equal(claimed.weeklyReviewCompletedWeekKey, "2026-12-21");

    const dismissed = buildWeeklyReviewSummariesForReminders({
      ...base,
      lastDismissedReviewWeekKey: "2026-12-21",
    });
    assert.equal(dismissed.weeklyReviewCompletedWeekKey, "2026-12-21");
  });

  it("forwards nutriScoreSystem so locked nutri-grade-days focuses are graded accurately in reminder summaries", () => {
    const todayKey: DateKey = "2026-12-27"; // Sunday evening of week 2026-12-21 .. 2026-12-27
    // High protein & fiber (satiety grade A/B) but very high saturated fat & salt (nutriscore-2023 grade D/E)
    const entries: FoodEntry[] = Array.from({ length: 5 }, (_, i) => {
      const date = shiftDateKey("2026-12-21", i);
      return {
        ...makeEntry(date, 1200, 140, 45, 70),
        totalGrams: 1000,
        fiber: 35,
        sugars: 5,
        saturatedFat: 40,
        salt: 30,
      };
    });
    const focuses = {
      "2026-12-21": {
        weekKey: "2026-12-21" as DateKey,
        kind: "nutri-grade-days" as const,
        targetValue: 5,
        minGrade: "B" as const,
        title: "Hit Nutri-Score B+ on 5+ days",
        lockedAt: "2026-12-21T08:00:00.000Z",
      },
    };

    const satietyCtx = buildWeeklyReviewSummariesForReminders({
      todayKey,
      entries,
      baseTargets: DEFAULT_DAILY_TARGETS,
      dayFlags: {},
      weightEntries: [],
      activityEntries: [],
      goalPlan: null,
      showAlcohol: true,
      nutriScoreSystem: "satiety",
      weeklyReviewFocuses: focuses,
    });
    assert.equal(satietyCtx.weeklyReviewSummaries["2026-12-21"]?.focusResult?.achieved, true);
    assert.equal(satietyCtx.weeklyReviewSummaries["2026-12-21"]?.focusResult?.actualValue, 5);

    const nutri2023Ctx = buildWeeklyReviewSummariesForReminders({
      todayKey,
      entries,
      baseTargets: DEFAULT_DAILY_TARGETS,
      dayFlags: {},
      weightEntries: [],
      activityEntries: [],
      goalPlan: null,
      showAlcohol: true,
      nutriScoreSystem: "nutriscore-2023",
      weeklyReviewFocuses: focuses,
    });
    assert.equal(nutri2023Ctx.weeklyReviewSummaries["2026-12-21"]?.focusResult?.achieved, false);
    assert.equal(nutri2023Ctx.weeklyReviewSummaries["2026-12-21"]?.focusResult?.actualValue, 0);
  });
});
