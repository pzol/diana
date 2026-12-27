import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { shiftDateKey } from "./nutrition";
import type { DailyActivityEntry, DailyTargets, DateKey, FoodEntry, WeightEntry } from "./schemas";
import { buildWeeklyReviewSummary, getCompletedWeekRange } from "./weeklyReview";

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
});
