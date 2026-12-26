import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeGoalPlan } from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import type { DateKey, FoodEntry, WeightEntry } from "./schemas";
import {
  computeDynamicTdee,
  computeDynamicTdeeHistory,
  findSevenDayReferencePoint,
  isValidCalendarDateKey,
} from "./tdee";
import { makeFoodEntry } from "./testFixtures";

function makeEntry(date: DateKey, kcal: number, status: "eaten" | "planned" = "eaten"): FoodEntry {
  return makeFoodEntry({ date, kcal, status });
}

function makeWeight(date: DateKey, weightKg: number): WeightEntry {
  return {
    id: `w-${date}`,
    date,
    recordedAt: `${date}T07:00:00.000Z`,
    weightKg,
    source: "health-connect",
  };
}

describe("computeDynamicTdee", () => {
  test("estimates higher real TDEE than intake during a steady weight loss cut", () => {
    // 15 days of steady ~0.065 kg/day loss (~500 kcal/day deficit) at 1900 kcal/day intake -> ~2400 kcal TDEE
    const start: DateKey = "2026-12-01";
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const date = shiftDateKey(start, i);
      entries.push(makeEntry(date, 1900));
      weights.push(makeWeight(date, 85.0 - i * 0.065));
    }

    const res = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
    });

    assert.equal(res.status, "ready");
    assert.equal(res.avgIntakeKcal, 1900);
    assert.equal(res.spanDays, 14);
    assert.equal(res.trackedFoodDays, 14);
    assert.equal(res.confidence, "high");
    assert.ok(res.trendDeltaKg < 0);
    assert.ok(res.impliedDailyBalanceKcal < 0);
    // Unbiased OLS slope gives ~2400 kcal/day right from the first 14-day window (no EMA lag).
    assert.ok(res.estimatedTdeeKcal >= 2390 && res.estimatedTdeeKcal <= 2410);
  });

  test("downgrades confidence when latest weigh-in is stale (> 7d or > 14d ago)", () => {
    const start: DateKey = "2026-10-01";
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const date = shiftDateKey(start, i);
      entries.push(makeEntry(date, 2200));
      weights.push(makeWeight(date, 80.0));
    }

    const stale = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
    });

    assert.equal(stale.status, "ready");
    assert.equal(stale.confidence, "low");
    assert.ok(stale.daysSinceLastWeighIn > 14);
  });

  test("ignores planned entries and partial unlogged days (< 400 kcal)", () => {
    const start: DateKey = "2026-12-01";
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const date = shiftDateKey(start, i);
      weights.push(makeWeight(date, 80.0));
      if (i % 3 === 0) {
        // Forgot to log full day: only 150 kcal coffee
        entries.push(makeEntry(date, 150));
      } else {
        entries.push(makeEntry(date, 2300));
      }
      // Planned entries must never inflate intake
      entries.push(makeEntry(date, 1500, "planned"));
    }

    const res = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
    });

    assert.equal(res.status, "ready");
    assert.equal(res.avgIntakeKcal, 2300);
    assert.equal(res.estimatedTdeeKcal, 2300);
    assert.equal(res.trendDeltaKg, 0);
  });

  test("compares against static GoalPlan maintenance and computes suggested daily target", () => {
    const start: DateKey = "2026-12-01";
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    for (let i = 0; i <= 14; i += 1) {
      const date = shiftDateKey(start, i);
      entries.push(makeEntry(date, 2500));
      weights.push(makeWeight(date, 82.0));
    }
    const goalPlan = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 78,
      targetDate: "2027-02-15",
      todayKey: "2026-12-15",
      priority: "high-protein",
      activityLevel: "moderate",
    });

    const res = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
      goalPlan,
    });

    assert.equal(res.status, "ready");
    assert.equal(res.estimatedTdeeKcal, 2500);
    assert.equal(res.deltaVsFormulaKcal, 2500 - goalPlan.estimatedMaintenanceKcal);
    assert.ok(res.suggestedTargetKcal !== null && res.suggestedTargetKcal < 2500);

    // Suggested target depends only on real TDEE + goal weight/date trajectory (no static-target feedback loop).
    const resWithDifferentFormula = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
      goalPlan: { ...goalPlan, estimatedMaintenanceKcal: goalPlan.estimatedMaintenanceKcal - 300 },
    });
    assert.equal(resWithDifferentFormula.status, "ready");
    assert.equal(resWithDifferentFormula.suggestedTargetKcal, res.suggestedTargetKcal);
  });

  test("returns insufficient-data when weight span < 7 days or fewer than 4 logged food days", () => {
    const res = computeDynamicTdee({
      entries: [makeEntry("2026-12-14", 2000), makeEntry("2026-12-15", 2000)],
      weightEntries: [makeWeight("2026-12-14", 82), makeWeight("2026-12-15", 81.9)],
      todayKey: "2026-12-15",
    });

    assert.equal(res.status, "insufficient-data");
    assert.equal(res.trackedFoodDays, 2);
    assert.equal(res.weightSpanDays, 1);
  });

  test("computeDynamicTdeeHistory builds time-series points, EMA trend, and 7d delta", () => {
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    for (let i = 0; i <= 20; i += 1) {
      const date = shiftDateKey("2026-12-01", i);
      // Gradually increasing intake while weight stays flat -> TDEE rises over time.
      entries.push(makeEntry(date, 2200 + i * 25));
      weights.push(makeWeight(date, 80.0));
    }

    const history = computeDynamicTdeeHistory({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-21",
    });

    assert.ok(history.points.length >= 10);
    assert.ok(history.latestTdeeKcal !== null && history.latestTdeeKcal > 2400);
    assert.ok(history.latestTrendKcal !== null);
    assert.ok(history.delta7dKcal !== null && history.delta7dKcal > 0);
    assert.ok(
      history.minTdeeKcal !== null && history.maxTdeeKcal !== null && history.maxTdeeKcal > history.minTdeeKcal,
    );
  });

  test("dayFlags excludes partial days even above 400 kcal and includes fasting days as 0 kcal", () => {
    const entries: FoodEntry[] = [];
    const weights: WeightEntry[] = [];
    // 14-day window 2026-12-01..2026-12-15 with stable weight (80 kg).
    // 12 normal days at 2400 kcal, 1 partial day at 600 kcal (2026-12-05), 1 fasting day with 0 entries (2026-12-10).
    for (let i = 0; i <= 14; i += 1) {
      const date = shiftDateKey("2026-12-01", i);
      weights.push(makeWeight(date, 80.0));
      if (i < 14) {
        if (date === "2026-12-05") {
          entries.push(makeEntry(date, 600));
        } else if (date !== "2026-12-10") {
          entries.push(makeEntry(date, 2400));
        }
      }
    }

    const withoutFlags = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
    });
    assert.equal(withoutFlags.status, "ready");
    // Without flags: 13 tracked days (12*2400 + 600) / 13 = 2262 kcal; fasting day ignored.
    assert.equal(withoutFlags.trackedFoodDays, 13);
    assert.equal(withoutFlags.excludedPartialDays, 0);
    assert.equal(withoutFlags.fastingDays, 0);

    const withFlags = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
      dayFlags: {
        "2026-12-05": "partial",
        "2026-12-10": "fasting",
      },
    });
    assert.equal(withFlags.status, "ready");
    // With flags: 12 normal days (2400) + 1 fasting day (0) = 13 tracked days; partial 600 kcal day excluded!
    assert.equal(withFlags.trackedFoodDays, 13);
    assert.equal(withFlags.excludedPartialDays, 1);
    assert.equal(withFlags.fastingDays, 1);
    assert.equal(withFlags.avgIntakeKcal, Math.round((12 * 2400) / 13));
  });

  test("isValidCalendarDateKey validates real calendar dates including leap years", () => {
    assert.equal(isValidCalendarDateKey("2024-02-29"), true);
    assert.equal(isValidCalendarDateKey("2026-02-29"), false);
    assert.equal(isValidCalendarDateKey("2026-02-31"), false);
    assert.equal(isValidCalendarDateKey("not-a-date"), false);
  });

  test("findSevenDayReferencePoint respects [3, 10] bounds and prefers the more recent date on ties", () => {
    const pts = [
      { date: "2026-12-01" as DateKey, v: 1 }, // 14d ago (too old)
      { date: "2026-12-06" as DateKey, v: 2 }, // 9d ago (dist 2)
      { date: "2026-12-10" as DateKey, v: 3 }, // 5d ago (dist 2 — tie, more recent wins)
      { date: "2026-12-13" as DateKey, v: 4 }, // 2d ago (too recent)
      { date: "2026-12-15" as DateKey, v: 5 }, // latestDate (0d ago)
    ];
    assert.equal(findSevenDayReferencePoint(pts, "2026-12-15")?.date, "2026-12-10");
    assert.equal(findSevenDayReferencePoint([{ date: "2026-12-15" as DateKey }], "2026-12-15"), null);
  });
});
