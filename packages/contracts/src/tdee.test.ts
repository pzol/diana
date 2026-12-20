import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeGoalPlan } from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import type { DateKey, FoodEntry, WeightEntry } from "./schemas";
import { computeDynamicTdee } from "./tdee";

function makeEntry(date: DateKey, kcal: number, status: "eaten" | "planned" = "eaten"): FoodEntry {
  return {
    id: `e-${date}-${kcal}`,
    date,
    hour: 12,
    status,
    foodId: "f-1",
    name: "Meal",
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 100,
    totalGrams: 100,
    kcal,
    protein: 100,
    fat: 50,
    carbs: 150,
    loggedAt: `${date}T12:00:00.000Z`,
  };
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

    // Updating targets to suggestedTargetKcal must NOT shift suggestedTargetKcal (no feedback loop).
    const resAfterTargetUpdate = computeDynamicTdee({
      entries,
      weightEntries: weights,
      todayKey: "2026-12-15",
      goalPlan,
      targets: { kcal: res.suggestedTargetKcal!, protein: 180, fat: 60, carbs: 200 },
    });
    assert.equal(resAfterTargetUpdate.status, "ready");
    assert.equal(resAfterTargetUpdate.suggestedTargetKcal, res.suggestedTargetKcal);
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
});
