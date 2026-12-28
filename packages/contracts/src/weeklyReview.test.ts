import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { shiftDateKey } from "./nutrition";
import type { DailyActivityEntry, DailyTargets, DateKey, FoodEntry, GoalPlan, WeightEntry } from "./schemas";
import {
  buildWeeklyReviewSummary,
  countConsecutivePerfectWeeks,
  getCompletedWeekRange,
  getStreakMilestoneCrossed,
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

    // Suggested focuses always returns 2 with first recommended
    assert.equal(summary.suggestedFocuses.length, 2);
    assert.equal(summary.suggestedFocuses[0]!.recommended, true);
    assert.equal(summary.suggestedFocuses[1]!.recommended, false);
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
});
