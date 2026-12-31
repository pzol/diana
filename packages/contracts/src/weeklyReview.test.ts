import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getTargetsForDate } from "./dayBudgets";
import { aggregateMealNutriScoreInput, computeMealNutriScore } from "./nutriScore";
import { shiftDateKey } from "./nutrition";
import type { DailyActivityEntry, DailyTargets, DateKey, FoodEntry, GoalPlan, WeightEntry } from "./schemas";
import {
  buildWeeklyReviewSummary,
  computeCurrentWeekFocusProgress,
  countConsecutivePerfectWeeks,
  getCompletedWeekRange,
  getStreakMilestoneCrossed,
  type WeeklyFocusNutriDay,
  type WeeklyReviewFocusRecord,
} from "./weeklyReview";

function makeEntry(overrides: Partial<FoodEntry> & Pick<FoodEntry, "id" | "date" | "foodId" | "name">): FoodEntry {
  return {
    hour: 12,
    status: "eaten",
    source: "polish-staples",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal: 500,
    protein: 40,
    fat: 15,
    carbs: 50,
    loggedAt: `${overrides.date}T12:00:00.000Z`,
    ...overrides,
  };
}

describe("weeklyReview", () => {
  test("getCompletedWeekRange returns previous Mon–Sun week for any day of current week", () => {
    // 2026-12-21 is Monday; previous completed week is 2026-12-14 (Mon) .. 2026-12-20 (Sun).
    const fromMon = getCompletedWeekRange("2026-12-21", 0);
    assert.equal(fromMon.weekKey, "2026-12-14");
    assert.equal(fromMon.startDate, "2026-12-14");
    assert.equal(fromMon.endDate, "2026-12-20");
    assert.equal(fromMon.dates.length, 7);

    // 2026-12-27 is Sunday of the same current week; previous completed week is still Dec 14–20.
    const fromSun = getCompletedWeekRange("2026-12-27", 0);
    assert.equal(fromSun.startDate, "2026-12-14");
    assert.equal(fromSun.endDate, "2026-12-20");

    // Offset 1 goes one week earlier: Dec 7–13.
    const prevWeek = getCompletedWeekRange("2026-12-21", 1);
    assert.equal(prevWeek.startDate, "2026-12-07");
    assert.equal(prevWeek.endDate, "2026-12-13");
  });

  test("buildWeeklyReviewSummary computes consistency, weekly calorie balance, macros, top protein, weight & steps", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = {
      kcal: 2100,
      protein: 160,
      fat: 70,
      carbs: 208,
      dayBudgetSchedule: { mode: "higher-weekends" },
    };

    const entries: FoodEntry[] = [];
    // Log Mon–Thu at ~1910 kcal, Fri–Sat at ~2350 kcal, Sun marked partial (should be excluded from loggedDays)
    for (let i = 0; i < 6; i += 1) {
      const date = shiftDateKey(weekStart, i);
      const isWeekend = i >= 4;
      entries.push(
        makeEntry({
          id: `skyr-${i}`,
          date,
          foodId: "skyr",
          name: "Skyr naturalny",
          kcal: isWeekend ? 1000 : 800,
          protein: 90,
          fat: 20,
          carbs: isWeekend ? 110 : 80,
        }),
        makeEntry({
          id: `chicken-${i}`,
          date,
          foodId: "chicken",
          name: "Pierś z kurczaka",
          kcal: isWeekend ? 1350 : 1110,
          protein: 70,
          fat: isWeekend ? 62 : 41,
          carbs: isWeekend ? 134 : 101,
        }),
      );
    }
    // Planned entry should be ignored
    entries.push(
      makeEntry({
        id: "planned-1",
        date: "2026-12-20",
        status: "planned",
        foodId: "oats",
        name: "Płatki owsiane",
        kcal: 400,
        protein: 15,
        fat: 8,
        carbs: 65,
      }),
    );
    // Partial Sunday entry
    entries.push(
      makeEntry({
        id: "partial-sun",
        date: "2026-12-20",
        foodId: "whey",
        name: "Białko serwatkowe",
        kcal: 300,
        protein: 50,
        fat: 3,
        carbs: 15,
      }),
    );

    const weightEntries: WeightEntry[] = [
      { id: "w0", date: "2026-12-13", recordedAt: "2026-12-13T08:00:00.000Z", weightKg: 82.0, source: "manual" },
      { id: "w1", date: "2026-12-16", recordedAt: "2026-12-16T08:00:00.000Z", weightKg: 81.6, source: "manual" },
      { id: "w2", date: "2026-12-20", recordedAt: "2026-12-20T08:00:00.000Z", weightKg: 81.2, source: "manual" },
    ];

    const activityEntries: DailyActivityEntry[] = [
      { date: "2026-12-14", steps: 10000, activeKcal: 500, source: "apple-health" },
      { date: "2026-12-15", steps: 8000, activeKcal: 400, source: "apple-health" },
    ];

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
      dayFlags: { "2026-12-20": "partial" },
      weightEntries,
      activityEntries,
    });

    assert.equal(summary.loggedDays, 6);
    assert.equal(summary.partialDays, 1);
    assert.equal(summary.fastingDays, 0);
    assert.equal(summary.countedDays, 6);
    assert.equal(summary.isFullWeekCounted, false);
    assert.equal(summary.weeklyBudgetKcal, 14700);
    // Partial Sunday is excluded from countedEatenKcal and countedBudgetKcal
    assert.equal(summary.countedEatenKcal, 4 * 1910 + 2 * 2350);
    assert.equal(summary.countedBudgetKcal, 4 * 1911 + 2 * 2352);
    assert.equal(summary.calorieDeltaKcal, summary.countedEatenKcal - summary.countedBudgetKcal);
    assert.equal(summary.proteinHitDays, 6);
    assert.ok(summary.overallMacroCompliancePct !== null && summary.overallMacroCompliancePct >= 95);
    assert.ok(summary.bestDay !== null);
    assert.ok(summary.weightTrendDeltaKg !== null && summary.weightTrendDeltaKg < 0);
    assert.equal(summary.avgSteps, 9000);
    assert.equal(summary.avgActiveKcal, 450);

    // Top 3 protein sources
    assert.equal(summary.topProteinSources.length, 3);
    assert.equal(summary.topProteinSources[0]!.name, "Skyr naturalny");
    assert.equal(summary.topProteinSources[0]!.totalProteinG, 540);
    assert.equal(summary.topProteinSources[1]!.name, "Pierś z kurczaka");
    assert.equal(summary.topProteinSources[1]!.totalProteinG, 420);
    assert.equal(summary.topProteinSources[2]!.name, "Białko serwatkowe");
    assert.equal(summary.topProteinSources[2]!.totalProteinG, 50);

    assert.match(summary.highlight, /across 6 logged days/i);
    assert.doesNotMatch(summary.highlight, /weekly calorie budget/i);
  });

  test("incomplete week overeating reports positive surplus and never praises weekly budget adherence (H1)", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 160, fat: 65, carbs: 195 };
    // 5 days x 2800 kcal + 2 unlogged days -> 14 000 eaten vs 10 000 budget for 5 counted days (+4000 kcal)
    const entries: FoodEntry[] = Array.from({ length: 5 }, (_, i) =>
      makeEntry({
        id: `over-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "meal",
        name: "Big Meal",
        kcal: 2800,
        protein: 160,
        fat: 90,
        carbs: 330,
      }),
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
    });

    assert.equal(summary.loggedDays, 5);
    assert.equal(summary.countedDays, 5);
    assert.equal(summary.isFullWeekCounted, false);
    assert.equal(summary.countedEatenKcal, 14000);
    assert.equal(summary.countedBudgetKcal, 10000);
    assert.equal(summary.calorieDeltaKcal, 4000);
    assert.doesNotMatch(summary.highlight, /weekly calorie budget|within \d+%/i);
  });

  test("3 on-target logged days report 0 kcal delta against 3-day budget (H1)", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 65, carbs: 205 };
    const entries: FoodEntry[] = Array.from({ length: 3 }, (_, i) =>
      makeEntry({
        id: `ok-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "bowl",
        name: "Balanced Bowl",
        kcal: 2000,
        protein: 150,
        fat: 65,
        carbs: 205,
      }),
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
    });

    assert.equal(summary.loggedDays, 3);
    assert.equal(summary.countedDays, 3);
    assert.equal(summary.isFullWeekCounted, false);
    assert.equal(summary.countedEatenKcal, 6000);
    assert.equal(summary.countedBudgetKcal, 6000);
    assert.equal(summary.calorieDeltaKcal, 0);
  });

  test("full 7-day on-target week uses weekly calorie budget highlight phrasing", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 65, carbs: 205 };
    const entries: FoodEntry[] = Array.from({ length: 7 }, (_, i) =>
      makeEntry({
        id: `full-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "bowl",
        name: "Balanced Bowl",
        kcal: 2000,
        protein: 150,
        fat: 65,
        carbs: 205,
      }),
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
    });

    assert.equal(summary.isFullWeekCounted, true);
    assert.equal(summary.calorieDeltaKcal, 0);
    assert.match(summary.highlight, /weekly calorie budget/i);
  });

  test("handles empty week and fasting days cleanly", () => {
    const summary = buildWeeklyReviewSummary({
      entries: [],
      baseTargets: { kcal: 2000, protein: 150, fat: 65, carbs: 200 },
      weekStartDate: "2026-12-14",
      dayFlags: { "2026-12-15": "fasting" },
    });

    assert.equal(summary.loggedDays, 0);
    assert.equal(summary.fastingDays, 1);
    assert.equal(summary.countedDays, 1);
    assert.equal(summary.countedEatenKcal, 0);
    assert.equal(summary.countedBudgetKcal, 2000);
    assert.equal(summary.weeklyBudgetKcal, 14000);
    assert.equal(summary.overallMacroCompliancePct, null);
    assert.equal(summary.bestDay, null);
    assert.equal(summary.weightTrendDeltaKg, null);
    assert.equal(summary.avgSteps, null);
    assert.deepEqual(summary.topProteinSources, []);
    assert.equal(summary.totalAlcohol, 0);
    assert.equal(summary.alcoholDays, 0);
    assert.match(summary.highlight, /fasting/i);
  });

  test("aggregates weekly totalAlcohol and alcoholDays from eaten entries only", () => {
    const weekStart: DateKey = "2026-12-14";
    const entries: FoodEntry[] = [
      makeEntry({
        id: "beer-1",
        date: "2026-12-15",
        foodId: "beer",
        name: "Piwo",
        kcal: 215,
        protein: 2,
        fat: 0,
        carbs: 18,
        alcohol: 19.5,
      }),
      makeEntry({
        id: "wine-1",
        date: "2026-12-18",
        foodId: "wine",
        name: "Wino",
        kcal: 123,
        protein: 0.2,
        fat: 0,
        carbs: 3.9,
        alcohol: 14.9,
      }),
      makeEntry({
        id: "wine-2",
        date: "2026-12-18",
        foodId: "wine",
        name: "Wino",
        kcal: 123,
        protein: 0.2,
        fat: 0,
        carbs: 3.9,
        alcohol: 14.9,
      }),
      makeEntry({
        id: "planned-beer",
        date: "2026-12-19",
        status: "planned",
        foodId: "beer",
        name: "Piwo",
        kcal: 215,
        protein: 2,
        fat: 0,
        carbs: 18,
        alcohol: 19.5,
      }),
    ];

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets: { kcal: 2000, protein: 150, fat: 65, carbs: 200 },
      weekStartDate: weekStart,
    });

    assert.equal(summary.totalAlcohol, 49.3);
    assert.equal(summary.alcoholDays, 2);
  });

  test("getStreakMilestoneCrossed detects fixed thresholds and +100 milestones above 1000", () => {
    assert.equal(getStreakMilestoneCrossed(0, 7), 7);
    assert.equal(getStreakMilestoneCrossed(7, 13), null);
    assert.equal(getStreakMilestoneCrossed(5, 14), 14);
    assert.equal(getStreakMilestoneCrossed(95, 102), 100);
    assert.equal(getStreakMilestoneCrossed(360, 367), 365);
    assert.equal(getStreakMilestoneCrossed(998, 1005), 1000);
    assert.equal(getStreakMilestoneCrossed(1296, 1303), 1300);
    assert.equal(getStreakMilestoneCrossed(1300, 1307), null);
    assert.equal(getStreakMilestoneCrossed(10, 10), null);
    assert.equal(getStreakMilestoneCrossed(10, 5), null);
  });

  test("countConsecutivePerfectWeeks counts consecutive 7/7 logged or fasting weeks", () => {
    const weekStart: DateKey = "2026-12-14";
    const entries: FoodEntry[] = [];
    // 3 full consecutive weeks ending on weekStart (2026-12-14, 2026-12-07, 2026-11-30)
    // with one fasting day in week 1
    for (let offset = -14; offset < 7; offset += 1) {
      const date = shiftDateKey(weekStart, offset);
      if (date === "2026-12-16") continue; // fasting day
      entries.push(
        makeEntry({
          id: `e-${offset}`,
          date,
          foodId: "meal",
          name: "Meal",
          kcal: 1900,
        }),
      );
    }

    const count = countConsecutivePerfectWeeks(entries, { "2026-12-16": "fasting" }, weekStart);
    assert.equal(count, 3);

    // Partial day in the middle week breaks the streak to 1
    const broken = countConsecutivePerfectWeeks(
      entries,
      { "2026-12-16": "fasting", "2026-12-10": "partial" },
      weekStart,
    );
    assert.equal(broken, 1);
  });

  test("Weekly Review v2 computes per-day macros, stamps, WoW deltas, PRs, goal pace, lever, focus grading & suggestions", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 180, fat: 65, carbs: 175 };
    const entries: FoodEntry[] = [];

    // 8 prior weeks (offsets -56..-1) so 8W Best PRs have all 8 prior weeks with data
    // Prior weeks have lower compliance (low protein, high fat)
    for (let d = -56; d < 0; d += 1) {
      const date = shiftDateKey(weekStart, d);
      entries.push(
        makeEntry({
          id: `prev-${d}`,
          date,
          foodId: "pasta",
          name: "Pasta",
          kcal: 2200,
          protein: 110,
          fat: 90,
          carbs: 240,
        }),
      );
    }

    // Current week (Dec 14–20): 7/7 logged, protein ~145g (~81%, dipping lowest on Mon & Sun), fat ~75g (~115%)
    for (let i = 0; i < 7; i += 1) {
      const date = shiftDateKey(weekStart, i);
      const isWeakProtein = i === 0 || i === 6;
      entries.push(
        makeEntry({
          id: `wpc-${i}`,
          date,
          foodId: "wpc",
          name: "WPC 80",
          kcal: 600,
          protein: isWeakProtein ? 55 : 90,
          fat: 12,
          carbs: 60,
        }),
        makeEntry({
          id: `cheese-${i}`,
          date,
          foodId: "cheese",
          name: "Ser żółty",
          kcal: 1350,
          protein: 65,
          fat: 63,
          carbs: 115,
        }),
      );
    }

    const weightEntries: WeightEntry[] = [
      {
        id: "w-60",
        date: shiftDateKey(weekStart, -40),
        recordedAt: "2026-11-04T08:00:00.000Z",
        weightKg: 88.0,
        source: "manual",
      },
      {
        id: "w-30",
        date: shiftDateKey(weekStart, -20),
        recordedAt: "2026-11-24T08:00:00.000Z",
        weightKg: 87.2,
        source: "manual",
      },
      {
        id: "w-1",
        date: shiftDateKey(weekStart, -1),
        recordedAt: "2026-12-13T08:00:00.000Z",
        weightKg: 86.4,
        source: "manual",
      },
      {
        id: "w-end",
        date: shiftDateKey(weekStart, 6),
        recordedAt: "2026-12-20T08:00:00.000Z",
        weightKg: 85.8,
        source: "manual",
      },
    ];

    // 4 step days in each of the 8 prior weeks + 4 step days in the current week
    const activityEntries: DailyActivityEntry[] = [];
    for (let w = 1; w <= 8; w += 1) {
      for (let d = 0; d < 4; d += 1) {
        activityEntries.push({
          date: shiftDateKey(weekStart, -7 * w + d),
          steps: 4500,
          activeKcal: 280,
          source: "apple-health",
        });
      }
    }
    for (let d = 0; d < 4; d += 1) {
      activityEntries.push({
        date: shiftDateKey(weekStart, d),
        steps: 6400,
        activeKcal: 370,
        source: "apple-health",
      });
    }

    const goalPlan: GoalPlan = {
      currentWeightKg: 88.0,
      targetWeightKg: 81.0,
      startDate: "2026-11-01",
      targetDate: "2027-03-01",
      priority: "high-protein",
      activityLevel: "light",
      estimatedMaintenanceKcal: 2500,
      weeklyRateKg: -0.5,
      dailyDeltaKcal: -550,
      plannedTargets: baseTargets,
      updatedAt: "2026-11-01T08:00:00.000Z",
    };

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
      weightEntries,
      activityEntries,
      goalPlan,
      showAlcohol: true,
      lockedFocus: {
        weekKey: weekStart,
        kind: "log-all-days",
        targetValue: 7,
        title: "Log all 7 days",
        lockedAt: "2026-12-14T08:00:00.000Z",
      },
    });

    // Per-day macros & compliance
    assert.equal(summary.days.length, 7);
    assert.equal(summary.days[0]!.protein, 120);
    assert.equal(summary.days[0]!.fat, 75);
    assert.equal(summary.days[0]!.carbs, 175);
    assert.ok(summary.days[0]!.compliancePct !== null);
    assert.equal(summary.stepsDays, 4);

    // Streak & perfect weeks
    assert.equal(summary.streakAtEnd, 63);
    assert.equal(summary.streakDelta, 7);
    assert.equal(summary.streakMilestone, null);
    assert.equal(summary.perfectWeeksStreak, 9);

    // WoW deltas
    assert.ok(summary.wowDeltas.macroComplianceDeltaPct !== null && summary.wowDeltas.macroComplianceDeltaPct > 0);
    assert.ok(summary.wowDeltas.avgProteinDeltaG !== null && summary.wowDeltas.avgProteinDeltaG > 0);
    assert.equal(summary.wowDeltas.avgStepsDelta, 1900);

    // Personal bests (90d low + 8w best macros + 8w best steps)
    assert.ok(summary.personalBests.some((b) => b.kind === "weight-90d-low"));
    assert.ok(summary.personalBests.some((b) => b.kind === "compliance-8w-high"));
    assert.ok(summary.personalBests.some((b) => b.kind === "steps-8w-high"));

    // Goal pace
    assert.ok(summary.goalPace !== null);
    assert.ok(summary.goalPace.etaWeeks !== null && summary.goalPace.etaWeeks > 0);

    // Stamps
    const stampIds = summary.stamps.map((s) => s.id);
    assert.ok(stampIds.includes("perfect-week"));
    assert.ok(stampIds.includes("on-pace"));
    assert.ok(stampIds.includes("clean-week"));
    assert.ok(stampIds.includes("personal-best"));

    // Lever targets protein gap & names Mon and Sun + top protein source WPC 80
    assert.ok(summary.lever !== null);
    assert.equal(summary.lever.macro, "protein");
    assert.deepEqual(summary.lever.weakDayLabels, ["Mon", "Sun"]);
    assert.match(summary.lever.tip, /WPC 80/);

    // L6: topFatDrivers is exposed on summary whenever fatPct > 105 even when protein is primary lever
    assert.ok(summary.topFatDrivers.length >= 1);
    assert.equal(summary.topFatDrivers[0]!.name, "Ser żółty");

    // Focus result graded
    assert.ok(summary.focusResult !== null);
    assert.equal(summary.focusResult.achieved, true);
    assert.equal(summary.focusResult.actualValue, 7);

    // Suggested focuses returns 2 core + nutri-grade-days (3 total) by default with first recommended
    assert.equal(summary.suggestedFocuses.length, 3);
    assert.equal(summary.suggestedFocuses[0]!.recommended, true);
    assert.equal(summary.suggestedFocuses[1]!.recommended, false);
    assert.equal(summary.suggestedFocuses[2]!.kind, "nutri-grade-days");
    assert.equal(summary.suggestedFocuses[2]!.recommended, false);
    assert.equal(summary.suggestedFocuses[2]!.minGrade, "B");
  });

  test("fat overshoot lever surfaces top fat drivers when protein is on target", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 60, carbs: 215 };
    const entries: FoodEntry[] = Array.from({ length: 5 }, (_, i) =>
      makeEntry({
        id: `oil-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "olive-oil",
        name: "Oliwa z oliwek",
        kcal: 2050,
        protein: 155,
        fat: 85,
        carbs: 165,
      }),
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
    });

    assert.ok(summary.lever !== null);
    assert.equal(summary.lever.macro, "fat");
    assert.ok(summary.lever.topDrivers && summary.lever.topDrivers.length >= 1);
    assert.equal(summary.lever.topDrivers[0]!.name, "Oliwa z oliwek");
  });

  test("countConsecutivePerfectWeeks supports streaks longer than 104 weeks (H6)", () => {
    const weekStart: DateKey = "2026-12-14";
    const entries: FoodEntry[] = [];
    // 120 full consecutive weeks = 840 days ending on 2026-12-20
    for (let offset = -(119 * 7); offset < 7; offset += 1) {
      const date = shiftDateKey(weekStart, offset);
      entries.push(makeEntry({ id: `p-${offset}`, date, foodId: "meal", name: "Meal", kcal: 2000 }));
    }
    assert.equal(countConsecutivePerfectWeeks(entries, undefined, weekStart), 120);
  });

  test("unlogged Sunday yields streakAtEnd === 0 and awards no milestone stamp (M1)", () => {
    const weekStart: DateKey = "2026-12-14";
    const entries: FoodEntry[] = [];
    // 10 days before weekStart + Mon–Sat of weekStart, Sunday Dec 20 unlogged
    for (let offset = -10; offset < 6; offset += 1) {
      const date = shiftDateKey(weekStart, offset);
      entries.push(makeEntry({ id: `s-${offset}`, date, foodId: "meal", name: "Meal", kcal: 2000 }));
    }

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets: { kcal: 2000, protein: 150, fat: 65, carbs: 205 },
      weekStartDate: weekStart,
    });

    assert.equal(summary.streakAtEnd, 0);
    assert.equal(summary.streakMilestone, null);
    assert.equal(
      summary.stamps.some((s) => s.id === "streak-milestone"),
      false,
    );
  });

  test("on-pace stamp rejects maintenance +3kg gain and 0-logged-day weeks (M2)", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2200, protein: 150, fat: 70, carbs: 240 };
    const maintainPlan: GoalPlan = {
      currentWeightKg: 80,
      targetWeightKg: 80,
      startDate: "2026-11-01",
      targetDate: "2027-03-01",
      priority: "balanced",
      activityLevel: "moderate",
      estimatedMaintenanceKcal: 2200,
      weeklyRateKg: 0,
      dailyDeltaKcal: 0,
      plannedTargets: baseTargets,
      updatedAt: "2026-11-01T08:00:00.000Z",
    };

    // Maintenance plan with +3 kg gain and big calorie surplus -> behind, no on-pace stamp
    const bigGainEntries: FoodEntry[] = Array.from({ length: 7 }, (_, i) =>
      makeEntry({
        id: `gain-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "feast",
        name: "Feast",
        kcal: 3500,
        protein: 150,
        fat: 120,
        carbs: 450,
      }),
    );
    const bigGainWeights: WeightEntry[] = [
      {
        id: "w1",
        date: shiftDateKey(weekStart, -1),
        recordedAt: "2026-12-13T08:00:00.000Z",
        weightKg: 80.0,
        source: "manual",
      },
      {
        id: "w2",
        date: shiftDateKey(weekStart, 6),
        recordedAt: "2026-12-20T08:00:00.000Z",
        weightKg: 88.0,
        source: "manual",
      },
    ];
    const gainSummary = buildWeeklyReviewSummary({
      entries: bigGainEntries,
      baseTargets,
      weekStartDate: weekStart,
      weightEntries: bigGainWeights,
      goalPlan: maintainPlan,
    });
    assert.equal(gainSummary.goalPace?.status, "behind");
    assert.equal(
      gainSummary.stamps.some((s) => s.id === "on-pace"),
      false,
    );

    // 0 logged days with steady weight on maintenance plan -> never earns on-pace stamp
    const steadyWeights: WeightEntry[] = [
      {
        id: "s1",
        date: shiftDateKey(weekStart, -1),
        recordedAt: "2026-12-13T08:00:00.000Z",
        weightKg: 80.0,
        source: "manual",
      },
      {
        id: "s2",
        date: shiftDateKey(weekStart, 6),
        recordedAt: "2026-12-20T08:00:00.000Z",
        weightKg: 80.0,
        source: "manual",
      },
    ];
    const zeroLogSummary = buildWeeklyReviewSummary({
      entries: [],
      baseTargets,
      weekStartDate: weekStart,
      weightEntries: steadyWeights,
      goalPlan: maintainPlan,
    });
    assert.equal(
      zeroLogSummary.stamps.some((s) => s.id === "on-pace"),
      false,
    );
  });

  test("clean-week stamp requires all 7 counted days (M3)", () => {
    const weekStart: DateKey = "2026-12-14";
    const entries: FoodEntry[] = Array.from({ length: 5 }, (_, i) =>
      makeEntry({
        id: `c-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "bowl",
        name: "Bowl",
        kcal: 2000,
        protein: 150,
        fat: 65,
        carbs: 205,
      }),
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets: { kcal: 2000, protein: 150, fat: 65, carbs: 205 },
      weekStartDate: weekStart,
      showAlcohol: true,
    });

    assert.equal(summary.countedDays, 5);
    assert.equal(summary.totalAlcohol, 0);
    assert.equal(
      summary.stamps.some((s) => s.id === "clean-week"),
      false,
    );
  });

  test("8W High PRs require 8 prior weeks and steps PR/focus require >=4 step days (M4)", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 65, carbs: 205 };
    const entries: FoodEntry[] = [];
    // Only 3 prior weeks -> not enough for truthful 8W High
    for (let d = -21; d < 0; d += 1) {
      entries.push(
        makeEntry({
          id: `p-${d}`,
          date: shiftDateKey(weekStart, d),
          foodId: "meal",
          name: "Meal",
          kcal: 2400,
          protein: 90,
          fat: 100,
          carbs: 280,
        }),
      );
    }
    for (let d = 0; d < 7; d += 1) {
      entries.push(
        makeEntry({
          id: `c-${d}`,
          date: shiftDateKey(weekStart, d),
          foodId: "meal",
          name: "Meal",
          kcal: 2000,
          protein: 150,
          fat: 65,
          carbs: 205,
        }),
      );
    }

    // 8 prior weeks of steps (4 days/week), but current week has only 2 days of 15,000 steps (< 4)
    const activityEntries: DailyActivityEntry[] = [];
    for (let w = 1; w <= 8; w += 1) {
      for (let d = 0; d < 4; d += 1) {
        activityEntries.push({
          date: shiftDateKey(weekStart, -7 * w + d),
          steps: 5000,
          source: "apple-health",
        });
      }
    }
    activityEntries.push(
      { date: weekStart, steps: 15000, source: "apple-health" },
      { date: shiftDateKey(weekStart, 1), steps: 15000, source: "apple-health" },
    );

    const summary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
      activityEntries,
      lockedFocus: {
        weekKey: weekStart,
        kind: "steps-avg",
        targetValue: 8000,
        title: "Average 8,000+ steps / day",
        lockedAt: "2026-12-14T08:00:00.000Z",
      },
    });

    assert.equal(summary.stepsDays, 2);
    assert.equal(
      summary.personalBests.some((b) => b.kind === "compliance-8w-high"),
      false,
    );
    assert.equal(
      summary.personalBests.some((b) => b.kind === "steps-8w-high"),
      false,
    );
    assert.equal(summary.focusResult?.achieved, false);
  });

  test("suggested step focus never asks for fewer steps than avgSteps and skips at >=18,000 (L1)", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 65, carbs: 205 };
    const entries: FoodEntry[] = Array.from({ length: 7 }, (_, i) =>
      makeEntry({
        id: `d-${i}`,
        date: shiftDateKey(weekStart, i),
        foodId: "bowl",
        name: "Bowl",
        kcal: 2000,
        protein: 155,
        fat: 62,
        carbs: 205,
      }),
    );

    const highStepsSummary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
      activityEntries: Array.from({ length: 5 }, (_, i) => ({
        date: shiftDateKey(weekStart, i),
        steps: 14200,
        source: "apple-health" as const,
      })),
    });
    const stepOpt = highStepsSummary.suggestedFocuses.find((f) => f.kind === "steps-avg");
    assert.ok(stepOpt);
    assert.ok(stepOpt.targetValue > 14200);
    assert.equal(stepOpt.targetValue, 15000);

    const ultraStepsSummary = buildWeeklyReviewSummary({
      entries,
      baseTargets,
      weekStartDate: weekStart,
      activityEntries: Array.from({ length: 5 }, (_, i) => ({
        date: shiftDateKey(weekStart, i),
        steps: 18500,
        source: "apple-health" as const,
      })),
    });
    assert.equal(
      ultraStepsSummary.suggestedFocuses.some((f) => f.kind === "steps-avg"),
      false,
    );
  });

  describe("computeCurrentWeekFocusProgress", () => {
    const weekStart: DateKey = "2026-12-28"; // Monday
    const baseTargets: DailyTargets = { kcal: 2000, protein: 160, fat: 65, carbs: 194 };

    function makeFocus(
      kind: WeeklyReviewFocusRecord["kind"],
      targetValue: number,
      title: string,
    ): WeeklyReviewFocusRecord {
      return {
        weekKey: weekStart,
        kind,
        targetValue,
        title,
        lockedAt: "2026-12-28T08:00:00.000Z",
      };
    }

    test("tracks protein-days mid-week, excludes planned/partial/fasting, and marks achieved once target met", () => {
      const focus = makeFocus("protein-days", 5, "Hit ≥90% protein on 5+ days");
      // 90% of 160g = 144g
      const entries: FoodEntry[] = [
        // Mon: 144g (exact 90% hit)
        makeEntry({ id: "p-0", date: "2026-12-28", foodId: "ch", name: "Chicken", kcal: 1900, protein: 144 }),
        // Tue: 120g (miss)
        makeEntry({ id: "p-1", date: "2026-12-29", foodId: "ch", name: "Chicken", kcal: 1900, protein: 120 }),
        // Wed: 170g (hit)
        makeEntry({ id: "p-2", date: "2026-12-30", foodId: "ch", name: "Chicken", kcal: 2000, protein: 170 }),
        // Thu: 160g but partial flag (excluded)
        makeEntry({ id: "p-3", date: "2026-12-31", foodId: "ch", name: "Chicken", kcal: 1800, protein: 160 }),
        // Fri: planned entry only (excluded)
        makeEntry({
          id: "p-4",
          date: "2027-01-01",
          status: "planned",
          foodId: "ch",
          name: "Chicken",
          kcal: 2000,
          protein: 180,
        }),
      ];

      const midWeek = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2026-12-31", // Thu (4 days elapsed, 3 remaining)
        entries,
        baseTargets,
        dayFlags: { "2026-12-31": "partial" },
      });

      assert.equal(midWeek.weekStartDate, "2026-12-28");
      assert.equal(midWeek.weekEndDate, "2027-01-03");
      assert.equal(midWeek.actualValue, 2);
      assert.equal(midWeek.targetValue, 5);
      assert.equal(midWeek.progressPct, 40);
      assert.equal(midWeek.achieved, false);
      assert.equal(midWeek.daysElapsed, 4);
      assert.equal(midWeek.daysRemaining, 3);
      assert.equal(midWeek.badgeLabel, "2 / 5 days");
      assert.equal(midWeek.detailLabel, "2 of 5 days · 3 days left");

      // Add 3 more hit days -> 5/5 achieved on Saturday (1 day left, but achieved -> "Graded Monday")
      const achievedEntries: FoodEntry[] = [
        ...entries,
        makeEntry({ id: "p-5", date: "2027-01-01", foodId: "ch", name: "Chicken", kcal: 2000, protein: 150 }),
        makeEntry({ id: "p-6", date: "2027-01-02", foodId: "ch", name: "Chicken", kcal: 2000, protein: 155 }),
        makeEntry({ id: "p-7", date: "2026-12-29", foodId: "skyr", name: "Skyr", kcal: 200, protein: 30 }),
      ];

      const done = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2027-01-02", // Saturday (6 elapsed, 1 remaining)
        entries: achievedEntries,
        baseTargets,
        dayFlags: { "2026-12-31": "partial" },
      });

      assert.equal(done.actualValue, 5);
      assert.equal(done.progressPct, 100);
      assert.equal(done.achieved, true);
      assert.equal(done.daysElapsed, 6);
      assert.equal(done.daysRemaining, 1);
      assert.equal(done.badgeLabel, "✓ Achieved");
      assert.equal(done.detailLabel, "5 of 5 days · Graded Monday");
    });

    test("tracks steps-avg requiring >= 4 recorded step days for achieved", () => {
      const focus = makeFocus("steps-avg", 6000, "Average 6,000+ steps / day");

      // 3 days averaging 7,000 -> progressPct 100, but NOT achieved because stepsDays < 4
      const threeDays = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2026-12-30", // Wed (3 elapsed, 4 remaining)
        entries: [],
        baseTargets,
        activityEntries: [
          { date: "2026-12-28", steps: 7000, source: "apple-health" },
          { date: "2026-12-29", steps: 7000, source: "apple-health" },
          { date: "2026-12-30", steps: 7000, source: "apple-health" },
          // Future day inside same week should be ignored when todayKey is Wed
          { date: "2026-12-31", steps: 9000, source: "apple-health" },
        ],
      });

      assert.equal(threeDays.actualValue, 7000);
      assert.equal(threeDays.progressPct, 100);
      assert.equal(threeDays.achieved, false);
      assert.equal(threeDays.badgeLabel, "7,000 / 6,000");
      assert.equal(threeDays.detailLabel, "7,000 avg (3d) · 4 days left");

      // 4th day recorded -> achieved
      const fourDays = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2026-12-31", // Thu
        entries: [],
        baseTargets,
        activityEntries: [
          { date: "2026-12-28", steps: 7000, source: "apple-health" },
          { date: "2026-12-29", steps: 6000, source: "apple-health" },
          { date: "2026-12-30", steps: 5000, source: "apple-health" },
          { date: "2026-12-31", steps: 6800, source: "apple-health" },
        ],
      });

      assert.equal(fourDays.actualValue, 6200);
      assert.equal(fourDays.progressPct, 100);
      assert.equal(fourDays.achieved, true);
      assert.equal(fourDays.badgeLabel, "✓ On track");
      assert.equal(fourDays.detailLabel, "6,200 avg (4d) · 3 days left");

      // On Sunday (daysRemaining === 0), badge transitions to "✓ Achieved"
      const sunday = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2027-01-03", // Sun
        entries: [],
        baseTargets,
        activityEntries: [
          { date: "2026-12-28", steps: 7000, source: "apple-health" },
          { date: "2026-12-29", steps: 6000, source: "apple-health" },
          { date: "2026-12-30", steps: 5000, source: "apple-health" },
          { date: "2026-12-31", steps: 6800, source: "apple-health" },
        ],
      });
      assert.equal(sunday.achieved, true);
      assert.equal(sunday.badgeLabel, "✓ Achieved");
      assert.equal(sunday.detailLabel, "6,200 avg (4d) · Graded Monday");
    });

    test("tracks log-all-days counting complete logged + fasting days while excluding partial days", () => {
      const focus = makeFocus("log-all-days", 7, "Log all 7 days");
      const entries: FoodEntry[] = [
        makeEntry({ id: "l-0", date: "2026-12-28", foodId: "m", name: "Meal", kcal: 2000 }),
        makeEntry({ id: "l-2", date: "2026-12-30", foodId: "m", name: "Meal", kcal: 500 }), // partial
        makeEntry({ id: "l-3", date: "2026-12-31", foodId: "m", name: "Meal", kcal: 1900 }),
      ];

      const progress = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2027-01-02", // Saturday (6 elapsed, 1 remaining -> singular "1 day left")
        entries,
        baseTargets,
        dayFlags: {
          "2026-12-29": "fasting",
          "2026-12-30": "partial",
        },
      });

      assert.equal(progress.actualValue, 3); // Mon + Tue(fasting) + Thu
      assert.equal(progress.progressPct, 43);
      assert.equal(progress.achieved, false);
      assert.equal(progress.daysElapsed, 6);
      assert.equal(progress.daysRemaining, 1);
      assert.equal(progress.badgeLabel, "3 / 7 days");
      assert.equal(progress.detailLabel, "3 of 7 days · 1 day left");
    });

    test("tracks fat-cap-days and respects shifted day budgets", () => {
      const focus = makeFocus("fat-cap-days", 4, "Keep fat ≤105% on 4+ days");
      const shiftedTargets: DailyTargets = {
        kcal: 2100,
        protein: 160,
        fat: 70,
        carbs: 208,
        dayBudgetSchedule: { mode: "higher-weekends" },
      };
      const monFat = getTargetsForDate("2026-12-28", shiftedTargets).fat;
      const friFat = getTargetsForDate("2027-01-01", shiftedTargets).fat;
      // Under higher-weekends, Mon–Thu fat target is lower than base 70g, while Fri–Sun is higher than base 70g.
      assert.ok(monFat < shiftedTargets.fat);
      assert.ok(friFat > shiftedTargets.fat);

      const entries: FoodEntry[] = [
        // Mon: at shifted Mon fat target -> hit
        makeEntry({ id: "f-0", date: "2026-12-28", foodId: "m", name: "Meal", kcal: 1900, fat: monFat }),
        // Tue: above shifted Tue 105% cap (even though <= base 70 * 1.05 = 73.5) -> miss
        makeEntry({ id: "f-1", date: "2026-12-29", foodId: "m", name: "Meal", kcal: 1900, fat: 70 }),
        // Fri: above base 70 * 1.05 = 73.5, but <= shifted Fri 105% cap -> hit
        makeEntry({ id: "f-4", date: "2027-01-01", foodId: "m", name: "Meal", kcal: 2300, fat: friFat }),
      ];

      const progress = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2027-01-01", // Fri (5 elapsed, 2 remaining)
        entries,
        baseTargets: shiftedTargets,
      });

      assert.equal(progress.actualValue, 2);
      assert.equal(progress.progressPct, 50);
      assert.equal(progress.achieved, false);
      assert.equal(progress.badgeLabel, "2 / 4 days");
      assert.equal(progress.detailLabel, "2 of 4 days · 2 days left");
    });

    test("handles 0 logged days, todayKey before weekStartDate, and todayKey after weekEndDate cleanly", () => {
      const focus = makeFocus("protein-days", 5, "Hit ≥90% protein on 5+ days");

      // 0 logged days on Monday
      const emptyMon = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2026-12-28",
        entries: [],
        baseTargets,
      });
      assert.equal(emptyMon.actualValue, 0);
      assert.equal(emptyMon.progressPct, 0);
      assert.equal(emptyMon.achieved, false);
      assert.equal(emptyMon.daysElapsed, 1);
      assert.equal(emptyMon.daysRemaining, 6);
      assert.equal(emptyMon.badgeLabel, "0 / 5 days");
      assert.equal(emptyMon.detailLabel, "0 of 5 days · 6 days left");

      // todayKey before weekStartDate -> 0 days evaluated
      const beforeWeek = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2026-12-27",
        entries: [
          makeEntry({ id: "early", date: "2026-12-28", foodId: "ch", name: "Chicken", kcal: 2000, protein: 180 }),
        ],
        baseTargets,
      });
      assert.equal(beforeWeek.actualValue, 0);
      assert.equal(beforeWeek.progressPct, 0);
      assert.equal(beforeWeek.achieved, false);
      assert.equal(beforeWeek.daysElapsed, 0);
      assert.equal(beforeWeek.daysRemaining, 7);
      assert.equal(beforeWeek.badgeLabel, "0 / 5 days");
      assert.equal(beforeWeek.detailLabel, "0 of 5 days · 7 days left");

      // todayKey after weekEndDate -> clamped to 7 elapsed, 0 remaining, Graded Monday
      const afterWeek = computeCurrentWeekFocusProgress({
        focus,
        todayKey: "2027-01-10",
        entries: [
          makeEntry({ id: "in-week", date: "2026-12-28", foodId: "ch", name: "Chicken", kcal: 2000, protein: 170 }),
          makeEntry({ id: "after-week", date: "2027-01-04", foodId: "ch", name: "Chicken", kcal: 2000, protein: 170 }),
        ],
        baseTargets,
      });
      assert.equal(afterWeek.actualValue, 1);
      assert.equal(afterWeek.progressPct, 20);
      assert.equal(afterWeek.achieved, false);
      assert.equal(afterWeek.daysElapsed, 7);
      assert.equal(afterWeek.daysRemaining, 0);
      assert.equal(afterWeek.badgeLabel, "1 / 5 days");
      assert.equal(afterWeek.detailLabel, "1 of 5 days · Graded Monday");
    });

    test("matches buildWeeklyReviewSummary focusResult at week end across all 5 focus kinds including zero fat target", () => {
      const zeroFatTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 0, carbs: 250 };
      const entries: FoodEntry[] = [
        makeEntry({
          id: "p-0",
          date: "2026-12-28",
          foodId: "m",
          name: "Meal",
          totalGrams: 1000,
          kcal: 1000,
          protein: 160,
          fat: 20,
          carbs: 100,
          fiber: 35,
          sugars: 10,
          saturatedFat: 3,
          salt: 1,
        }),
        makeEntry({
          id: "p-1",
          date: "2026-12-29",
          foodId: "m",
          name: "Meal",
          totalGrams: 1000,
          kcal: 1000,
          protein: 150,
          fat: 20,
          carbs: 100,
          fiber: 35,
          sugars: 10,
          saturatedFat: 3,
          salt: 1,
        }),
        makeEntry({
          id: "p-2",
          date: "2026-12-30",
          foodId: "m",
          name: "Meal",
          totalGrams: 400,
          kcal: 1800,
          protein: 140,
          fat: 100,
          carbs: 200,
          fiber: 2,
          sugars: 120,
          saturatedFat: 45,
          salt: 12,
        }),
        makeEntry({
          id: "p-3",
          date: "2026-12-31",
          foodId: "m",
          name: "Meal",
          totalGrams: 1000,
          kcal: 1000,
          protein: 155,
          fat: 20,
          carbs: 100,
          fiber: 35,
          sugars: 10,
          saturatedFat: 3,
          salt: 1,
        }),
      ];
      const activityEntries: DailyActivityEntry[] = [
        { date: "2026-12-28", steps: 6500, source: "apple-health" },
        { date: "2026-12-29", steps: 7200, source: "apple-health" },
        { date: "2026-12-30", steps: 5800, source: "apple-health" },
        { date: "2026-12-31", steps: 6900, source: "apple-health" },
      ];
      const dayFlags = { "2027-01-01": "fasting" as const };

      const focuses: WeeklyReviewFocusRecord[] = [
        makeFocus("protein-days", 4, "Hit ≥90% protein on 4+ days"),
        makeFocus("steps-avg", 6000, "Average 6,000+ steps / day"),
        makeFocus("log-all-days", 5, "Log 5+ days"),
        makeFocus("fat-cap-days", 4, "Keep fat ≤105% on 4+ days"),
        { ...makeFocus("nutri-grade-days", 3, "Hit Nutri-Score B+ on 3+ days"), minGrade: "B" },
      ];

      for (const focus of focuses) {
        const live = computeCurrentWeekFocusProgress({
          focus,
          todayKey: "2027-01-03",
          entries,
          baseTargets: zeroFatTargets,
          dayFlags,
          activityEntries,
        });
        const recap = buildWeeklyReviewSummary({
          entries,
          baseTargets: zeroFatTargets,
          weekStartDate: "2026-12-28",
          dayFlags,
          activityEntries,
          lockedFocus: focus,
        });
        assert.ok(recap.focusResult);
        assert.equal(live.actualValue, recap.focusResult.actualValue, `actualValue mismatch for ${focus.kind}`);
        assert.equal(live.achieved, recap.focusResult.achieved, `achieved mismatch for ${focus.kind}`);
      }
    });
  });

  describe("nutri-grade-days focus", () => {
    const weekStart: DateKey = "2026-12-14";
    const baseTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 65, carbs: 205 };

    function makeGradeAEntry(date: DateKey, id: string): FoodEntry {
      return makeEntry({
        id,
        date,
        foodId: "grade-a-bowl",
        name: "Lean Protein & Fiber Bowl",
        totalGrams: 1000,
        kcal: 1000,
        protein: 100,
        fat: 20,
        carbs: 100,
        fiber: 35,
        sugars: 10,
        saturatedFat: 3,
        salt: 1,
      });
    }

    function makeGradeBEntry(date: DateKey, id: string): FoodEntry {
      return makeEntry({
        id,
        date,
        foodId: "grade-b-bowl",
        name: "Balanced Grain Bowl",
        totalGrams: 700,
        kcal: 1500,
        protein: 85,
        fat: 45,
        carbs: 180,
        fiber: 18,
        sugars: 30,
        saturatedFat: 10,
        salt: 4,
      });
    }

    function makeGradeEEntry(date: DateKey, id: string): FoodEntry {
      return makeEntry({
        id,
        date,
        foodId: "grade-e-snack",
        name: "Ultra-Processed Pastry",
        totalGrams: 400,
        kcal: 1800,
        protein: 20,
        fat: 100,
        carbs: 200,
        fiber: 2,
        sugars: 120,
        saturatedFat: 45,
        salt: 12,
      });
    }

    test("fixtures produce expected Nutri-Score grades under both satiety and nutriscore-2023", () => {
      const a = makeGradeAEntry(weekStart, "a");
      const b = makeGradeBEntry(weekStart, "b");
      const e = makeGradeEEntry(weekStart, "e");

      for (const system of ["satiety", "nutriscore-2023"] as const) {
        assert.equal(computeMealNutriScore(aggregateMealNutriScoreInput([a]), system)?.grade, "A");
        assert.equal(computeMealNutriScore(aggregateMealNutriScoreInput([b]), system)?.grade, "B");
        assert.equal(computeMealNutriScore(aggregateMealNutriScoreInput([e]), system)?.grade, "E");
      }
    });

    test("appends nutri-grade-days as 3rd suggested focus when enabled and omits it when off", () => {
      const entries: FoodEntry[] = [
        makeGradeAEntry(shiftDateKey(weekStart, 0), "d0"),
        makeGradeBEntry(shiftDateKey(weekStart, 1), "d1"),
        makeGradeBEntry(shiftDateKey(weekStart, 2), "d2"),
        makeGradeEEntry(shiftDateKey(weekStart, 3), "d3"),
        makeGradeBEntry(shiftDateKey(weekStart, 4), "d4"),
      ];

      for (const system of ["satiety", "nutriscore-2023"] as const) {
        const summary = buildWeeklyReviewSummary({
          entries,
          baseTargets,
          weekStartDate: weekStart,
          nutriScoreSystem: system,
        });
        assert.equal(summary.suggestedFocuses.length, 3);
        assert.equal(summary.suggestedFocuses[0]!.recommended, true);
        assert.equal(summary.suggestedFocuses[1]!.recommended, false);
        const nutriOpt = summary.suggestedFocuses[2]!;
        assert.equal(nutriOpt.kind, "nutri-grade-days");
        assert.equal(nutriOpt.recommended, false);
        assert.equal(nutriOpt.minGrade, "B");
        assert.equal(nutriOpt.targetValue, 5);
        assert.equal(nutriOpt.title, "Hit Nutri-Score B+ on 5+ days");
        assert.equal(nutriOpt.subtitle, "Up from 4 days this week");
      }

      const offSummary = buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: weekStart,
        nutriScoreSystem: "off",
      });
      assert.equal(offSummary.suggestedFocuses.length, 2);
      assert.equal(
        offSummary.suggestedFocuses.some((opt) => opt.kind === "nutri-grade-days"),
        false,
      );
    });

    test("scales nutri-grade-days target and subtitle across 0, 1, 2, 4, and 6 B+ days", () => {
      const cases: Array<{ bPlusDays: number; expectedTarget: number; expectedSubtitle: string }> = [
        { bPlusDays: 0, expectedTarget: 4, expectedSubtitle: "Aim for daily grade B or better" },
        { bPlusDays: 1, expectedTarget: 4, expectedSubtitle: "Up from 1 day this week" },
        { bPlusDays: 2, expectedTarget: 4, expectedSubtitle: "Up from 2 days this week" },
        { bPlusDays: 4, expectedTarget: 5, expectedSubtitle: "Up from 4 days this week" },
        { bPlusDays: 6, expectedTarget: 6, expectedSubtitle: "Keep your 6/7 B+ streak going" },
      ];

      for (const tc of cases) {
        const entries: FoodEntry[] = [];
        for (let i = 0; i < 7; i += 1) {
          const date = shiftDateKey(weekStart, i);
          entries.push(i < tc.bPlusDays ? makeGradeBEntry(date, `b-${i}`) : makeGradeEEntry(date, `e-${i}`));
        }
        const summary = buildWeeklyReviewSummary({
          entries,
          baseTargets,
          weekStartDate: weekStart,
          nutriScoreSystem: "satiety",
        });
        const nutriOpt = summary.suggestedFocuses.find((opt) => opt.kind === "nutri-grade-days");
        assert.ok(nutriOpt, `expected nutri-grade-days option for ${tc.bPlusDays} days`);
        assert.equal(nutriOpt.targetValue, tc.expectedTarget);
        assert.equal(nutriOpt.title, `Hit Nutri-Score B+ on ${tc.expectedTarget}+ days`);
        assert.equal(nutriOpt.subtitle, tc.expectedSubtitle);
      }
    });

    test("grades locked nutri-grade-days on Monday for achieved, missed, custom minGrade A, and off fallback", () => {
      // 3 Grade A + 2 Grade B + 1 Grade E + 1 partial Grade A (excluded) -> 5 B+ days, 3 A+ days
      const entries: FoodEntry[] = [
        makeGradeAEntry(shiftDateKey(weekStart, 0), "d0"),
        makeGradeAEntry(shiftDateKey(weekStart, 1), "d1"),
        makeGradeAEntry(shiftDateKey(weekStart, 2), "d2"),
        makeGradeBEntry(shiftDateKey(weekStart, 3), "d3"),
        makeGradeBEntry(shiftDateKey(weekStart, 4), "d4"),
        makeGradeEEntry(shiftDateKey(weekStart, 5), "d5"),
        makeGradeAEntry(shiftDateKey(weekStart, 6), "d6-partial"),
      ];
      const dayFlags = { [shiftDateKey(weekStart, 6)]: "partial" as const };

      // Achieved (default minGrade "B" when omitted)
      const achieved = buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: weekStart,
        dayFlags,
        lockedFocus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 5,
          title: "Hit Nutri-Score B+ on 5+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
        },
      });
      assert.equal(achieved.focusResult?.achieved, true);
      assert.equal(achieved.focusResult?.actualValue, 5);
      assert.equal(achieved.focusResult?.summaryText, "Hit Nutri-Score B+ on 5/7 days");

      // Missed
      const missed = buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: weekStart,
        dayFlags,
        lockedFocus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 6,
          title: "Hit Nutri-Score B+ on 6+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "B",
        },
      });
      assert.equal(missed.focusResult?.achieved, false);
      assert.equal(missed.focusResult?.actualValue, 5);
      assert.equal(missed.focusResult?.summaryText, "Focus: 5/6 B+ days");

      // Custom minGrade "A" — only the 3 complete Grade A days count (partial Sunday excluded)
      const customGradeA = buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: weekStart,
        dayFlags,
        lockedFocus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 4,
          title: "Hit Nutri-Score A on 4+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "A",
        },
      });
      assert.equal(customGradeA.focusResult?.achieved, false);
      assert.equal(customGradeA.focusResult?.actualValue, 3);
      assert.equal(customGradeA.focusResult?.summaryText, "Focus: 3/4 A days");

      // Fasting day with entries and 0-gram caloric day both do not count as nutri-grade hits
      const edgeCaseSummary = buildWeeklyReviewSummary({
        entries: [
          makeGradeAEntry(shiftDateKey(weekStart, 0), "ok-day"),
          makeGradeAEntry(shiftDateKey(weekStart, 1), "fasting-with-entry"),
          makeEntry({
            id: "zero-gram-day",
            date: shiftDateKey(weekStart, 2),
            foodId: "quick-add",
            name: "Quick Add",
            totalGrams: 0,
            kcal: 400,
            protein: 40,
            fat: 10,
            carbs: 35,
          }),
        ],
        baseTargets,
        weekStartDate: weekStart,
        dayFlags: { [shiftDateKey(weekStart, 1)]: "fasting" },
        lockedFocus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 2,
          title: "Hit Nutri-Score B+ on 2+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "B",
        },
      });
      assert.equal(edgeCaseSummary.focusResult?.actualValue, 1);
      assert.equal(edgeCaseSummary.focusResult?.achieved, false);

      // nutriScoreSystem === "off" still grades locked focus deterministically via DEFAULT_NUTRI_SCORE_SYSTEM
      const offFallback = buildWeeklyReviewSummary({
        entries,
        baseTargets,
        weekStartDate: weekStart,
        dayFlags,
        nutriScoreSystem: "off",
        lockedFocus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 5,
          title: "Hit Nutri-Score B+ on 5+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "B",
        },
      });
      assert.equal(offFallback.focusResult?.achieved, true);
      assert.equal(offFallback.focusResult?.actualValue, 5);
      assert.equal(offFallback.focusResult?.summaryText, "Hit Nutri-Score B+ on 5/7 days");
      assert.equal(offFallback.suggestedFocuses.length, 2);
    });

    test("computeCurrentWeekFocusProgress shows On track mid-week and Achieved at week end for nutri-grade-days", () => {
      const focus: WeeklyReviewFocusRecord = {
        weekKey: weekStart,
        kind: "nutri-grade-days",
        targetValue: 4,
        title: "Hit Nutri-Score B+ on 4+ days",
        lockedAt: "2026-12-14T08:00:00.000Z",
        minGrade: "B",
      };
      const entries: FoodEntry[] = [
        makeGradeAEntry(shiftDateKey(weekStart, 0), "m0"), // Mon: hit
        makeGradeBEntry(shiftDateKey(weekStart, 1), "m1"), // Tue: hit
        makeGradeEEntry(shiftDateKey(weekStart, 2), "m2"), // Wed: miss
        makeGradeBEntry(shiftDateKey(weekStart, 3), "m3"), // Thu: hit
        makeGradeAEntry(shiftDateKey(weekStart, 4), "m4"), // Fri: hit
      ];

      // Wednesday (3 elapsed, 4 remaining): 2/4
      const wed = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 2),
        entries,
        baseTargets,
        nutriScoreSystem: "satiety",
      });
      assert.equal(wed.actualValue, 2);
      assert.equal(wed.progressPct, 50);
      assert.equal(wed.achieved, false);
      assert.equal(wed.badgeLabel, "2 / 4 days");
      assert.equal(wed.detailLabel, "2 of 4 days · 4 days left");

      // Friday (5 elapsed, 2 remaining): 4/4 -> "✓ On track" because later entries on Friday can lower today's grade
      const fri = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 4),
        entries,
        baseTargets,
        nutriScoreSystem: "satiety",
      });
      assert.equal(fri.actualValue, 4);
      assert.equal(fri.progressPct, 100);
      assert.equal(fri.achieved, true);
      assert.equal(fri.badgeLabel, "✓ On track");
      assert.equal(fri.detailLabel, "4 of 4 days · 2 days left");

      // Sunday (7 elapsed, 0 remaining): transitions to "✓ Achieved" and "Graded Monday"
      const sun = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 6),
        entries,
        baseTargets,
        nutriScoreSystem: "satiety",
      });
      assert.equal(sun.actualValue, 4);
      assert.equal(sun.achieved, true);
      assert.equal(sun.badgeLabel, "✓ Achieved");
      assert.equal(sun.detailLabel, "4 of 4 days · Graded Monday");

      // Fallback when nutriScoreSystem === "off"
      const sunOff = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 6),
        entries,
        baseTargets,
        nutriScoreSystem: "off",
      });
      assert.equal(sunOff.actualValue, 4);
      assert.equal(sunOff.achieved, true);
      assert.equal(sunOff.badgeLabel, "✓ Achieved");
    });

    test("nutriDays is omitted for non-nutri-grade-days focuses", () => {
      const entries: FoodEntry[] = [makeGradeAEntry(weekStart, "m0")];
      const kinds = ["protein-days", "steps-avg", "log-all-days", "fat-cap-days"] as const;

      for (const kind of kinds) {
        const progress = computeCurrentWeekFocusProgress({
          focus: {
            weekKey: weekStart,
            kind,
            targetValue: 5,
            title: `Test ${kind}`,
            lockedAt: "2026-12-14T08:00:00.000Z",
          },
          todayKey: shiftDateKey(weekStart, 2),
          entries,
          baseTargets,
          nutriScoreSystem: "satiety",
        });
        assert.equal(progress.nutriDays, undefined);
      }
    });

    test("nutriDays populates all 6 day statuses in a single week with accurate metadata", () => {
      const focus: WeeklyReviewFocusRecord = {
        weekKey: weekStart,
        kind: "nutri-grade-days",
        targetValue: 5,
        title: "Hit Nutri-Score B+ on 5+ days",
        lockedAt: "2026-12-14T08:00:00.000Z",
        minGrade: "B",
      };
      const entries: FoodEntry[] = [
        makeGradeAEntry(shiftDateKey(weekStart, 0), "mon-a"),
        // Tue (index 1): no entries -> unlogged
        makeGradeAEntry(shiftDateKey(weekStart, 2), "wed-partial"),
        makeGradeAEntry(shiftDateKey(weekStart, 3), "thu-fasting"),
        // Fri (index 4, today): planned entry only -> today-empty
        { ...makeGradeAEntry(shiftDateKey(weekStart, 4), "fri-planned"), status: "planned" },
        // Sat/Sun: future (entries on future days must be ignored)
        makeGradeAEntry(shiftDateKey(weekStart, 5), "sat-future"),
      ];
      const dayFlags = {
        [shiftDateKey(weekStart, 2)]: "partial" as const,
        [shiftDateKey(weekStart, 3)]: "fasting" as const,
      };

      const progress = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 4),
        entries,
        baseTargets,
        dayFlags,
        nutriScoreSystem: "satiety",
      });

      const nutriDays = progress.nutriDays;
      assert.ok(nutriDays);
      assert.equal(nutriDays.length, 7);
      assert.deepEqual(
        nutriDays.map((d) => d.weekdayIndex),
        [0, 1, 2, 3, 4, 5, 6],
      );
      assert.deepEqual(
        nutriDays.map((d) => d.weekdayLetter),
        ["M", "T", "W", "T", "F", "S", "S"],
      );
      assert.deepEqual(
        nutriDays.map((d) => d.status),
        ["logged", "unlogged", "partial", "fasting", "today-empty", "future", "future"],
      );
      assert.deepEqual(
        nutriDays.map((d) => d.isToday),
        [false, false, false, false, true, false, false],
      );

      // Mon: logged & hit
      const mon = nutriDays[0]!;
      assert.equal(mon.dateKey, weekStart);
      assert.equal(mon.isHit, true);
      assert.equal(mon.dailyNutriScore?.grade, "A");
      assert.ok(mon.dailyMacros);
      assert.equal(mon.dailyMacros.kcal, 1000);
      assert.equal(mon.dailyMacros.protein, 100);
      assert.equal(mon.dailyMacros.fat, 20);
      assert.equal(mon.dailyMacros.carbs, 100);
      assert.equal(mon.dailyMacros.fiber, 35);
      assert.equal(mon.meals.length, 1);

      // Non-logged days all have null score/macros, isHit=false, meals=[]
      for (const idx of [1, 2, 3, 4, 5, 6]) {
        const day: WeeklyFocusNutriDay = nutriDays[idx]!;
        assert.equal(day.dailyNutriScore, null);
        assert.equal(day.dailyMacros, null);
        assert.equal(day.isHit, false);
        assert.deepEqual(day.meals, []);
      }

      assert.equal(nutriDays.filter((d) => d.isHit).length, progress.actualValue);
    });

    test("nutriDays hit count matches actualValue for both minGrade B and minGrade A", () => {
      const entries: FoodEntry[] = [
        makeGradeAEntry(shiftDateKey(weekStart, 0), "m0"), // A
        makeGradeBEntry(shiftDateKey(weekStart, 1), "m1"), // B
        makeGradeEEntry(shiftDateKey(weekStart, 2), "m2"), // E
        makeGradeAEntry(shiftDateKey(weekStart, 3), "m3"), // A
        makeGradeBEntry(shiftDateKey(weekStart, 4), "m4"), // B
      ];

      const progressB = computeCurrentWeekFocusProgress({
        focus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 5,
          title: "Hit Nutri-Score B+ on 5+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "B",
        },
        todayKey: shiftDateKey(weekStart, 6),
        entries,
        baseTargets,
        nutriScoreSystem: "satiety",
      });
      assert.ok(progressB.nutriDays);
      assert.equal(progressB.actualValue, 4);
      assert.equal(progressB.nutriDays.filter((d) => d.isHit).length, progressB.actualValue);
      assert.deepEqual(
        progressB.nutriDays.slice(0, 5).map((d) => d.isHit),
        [true, true, false, true, true],
      );

      const progressA = computeCurrentWeekFocusProgress({
        focus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 4,
          title: "Hit Nutri-Score A on 4+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "A",
        },
        todayKey: shiftDateKey(weekStart, 6),
        entries,
        baseTargets,
        nutriScoreSystem: "satiety",
      });
      assert.ok(progressA.nutriDays);
      assert.equal(progressA.actualValue, 2);
      assert.equal(progressA.nutriDays.filter((d) => d.isHit).length, progressA.actualValue);
      assert.deepEqual(
        progressA.nutriDays.slice(0, 5).map((d) => d.isHit),
        [true, false, false, true, false],
      );
    });

    test("nutriDays groups eaten meals by ascending hour, ignores planned entries, and computes meal macros & scores", () => {
      const monKey = weekStart;
      const dinnerEntry: FoodEntry = { ...makeGradeEEntry(monKey, "dinner-19"), hour: 19 };
      const breakfast1: FoodEntry = { ...makeGradeAEntry(monKey, "bfast-8a"), hour: 8 };
      const breakfast2: FoodEntry = {
        ...makeEntry({
          id: "bfast-8b",
          date: monKey,
          hour: 8,
          foodId: "berries",
          name: "Berries",
          totalGrams: 150,
          kcal: 80,
          protein: 1.5,
          fat: 0.5,
          carbs: 18,
          fiber: 5,
        }),
      };
      const lunchEntry: FoodEntry = { ...makeGradeBEntry(monKey, "lunch-13"), hour: 13 };
      const plannedSnack: FoodEntry = { ...makeGradeEEntry(monKey, "planned-16"), hour: 16, status: "planned" };

      const progress = computeCurrentWeekFocusProgress({
        focus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 4,
          title: "Hit Nutri-Score B+ on 4+ days",
          lockedAt: "2026-12-14T08:00:00.000Z",
          minGrade: "B",
        },
        todayKey: monKey,
        // Intentionally out of chronological order
        entries: [dinnerEntry, breakfast1, plannedSnack, lunchEntry, breakfast2],
        baseTargets,
        nutriScoreSystem: "satiety",
      });

      const mon = progress.nutriDays?.[0];
      assert.ok(mon);
      assert.equal(mon.status, "logged");
      assert.deepEqual(
        mon.meals.map((m) => m.hour),
        [8, 13, 19],
      );

      // 08:00 combines breakfast1 + breakfast2
      const meal8 = mon.meals[0]!;
      assert.equal(meal8.entryCount, 2);
      assert.equal(meal8.macros.kcal, 1080);
      assert.equal(meal8.macros.protein, 101.5);
      assert.equal(meal8.macros.fiber, 40);
      assert.equal(meal8.nutriScore.grade, "A");

      // 13:00 lunch
      const meal13 = mon.meals[1]!;
      assert.equal(meal13.entryCount, 1);
      assert.equal(meal13.macros.kcal, 1500);
      assert.equal(meal13.macros.fiber, 18);
      assert.equal(meal13.nutriScore.grade, "B");

      // 19:00 dinner
      const meal19 = mon.meals[2]!;
      assert.equal(meal19.entryCount, 1);
      assert.equal(meal19.macros.kcal, 1800);
      assert.equal(meal19.macros.fiber, 2);
      assert.equal(meal19.nutriScore.grade, "E");
    });

    test("nutriDays falls back to DEFAULT_NUTRI_SCORE_SYSTEM when nutriScoreSystem is off", () => {
      const entries: FoodEntry[] = [
        { ...makeGradeAEntry(shiftDateKey(weekStart, 0), "m0"), hour: 9 },
        { ...makeGradeEEntry(shiftDateKey(weekStart, 1), "m1"), hour: 18 },
      ];
      const focus: WeeklyReviewFocusRecord = {
        weekKey: weekStart,
        kind: "nutri-grade-days",
        targetValue: 4,
        title: "Hit Nutri-Score B+ on 4+ days",
        lockedAt: "2026-12-14T08:00:00.000Z",
        minGrade: "B",
      };

      const offProgress = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 1),
        entries,
        baseTargets,
        nutriScoreSystem: "off",
      });
      const defaultProgress = computeCurrentWeekFocusProgress({
        focus,
        todayKey: shiftDateKey(weekStart, 1),
        entries,
        baseTargets,
      });

      assert.deepEqual(offProgress.nutriDays, defaultProgress.nutriDays);
      assert.equal(offProgress.nutriDays?.[0]?.dailyNutriScore?.grade, "A");
      assert.equal(offProgress.nutriDays?.[0]?.meals[0]?.nutriScore.grade, "A");
      assert.equal(offProgress.nutriDays?.[1]?.dailyNutriScore?.grade, "E");
      assert.equal(offProgress.nutriDays?.[1]?.isHit, false);
    });

    test("nutriDays produces 7 future days when todayKey is before weekStartDate", () => {
      const progress = computeCurrentWeekFocusProgress({
        focus: {
          weekKey: weekStart,
          kind: "nutri-grade-days",
          targetValue: 5,
          title: "Hit Nutri-Score B+ on 5+ days",
          lockedAt: "2026-12-13T20:00:00.000Z",
          minGrade: "B",
        },
        todayKey: shiftDateKey(weekStart, -1),
        entries: [makeGradeAEntry(weekStart, "future-entry")],
        baseTargets,
        nutriScoreSystem: "satiety",
      });

      assert.equal(progress.daysElapsed, 0);
      assert.equal(progress.daysRemaining, 7);
      assert.equal(progress.actualValue, 0);
      const nutriDays = progress.nutriDays;
      assert.ok(nutriDays);
      assert.equal(nutriDays.length, 7);
      for (let i = 0; i < 7; i += 1) {
        const day: WeeklyFocusNutriDay = nutriDays[i]!;
        assert.equal(day.dateKey, shiftDateKey(weekStart, i));
        assert.equal(day.weekdayIndex, i);
        assert.equal(day.isToday, false);
        assert.equal(day.status, "future");
        assert.equal(day.dailyNutriScore, null);
        assert.equal(day.dailyMacros, null);
        assert.equal(day.isHit, false);
        assert.deepEqual(day.meals, []);
      }
    });
  });
});
