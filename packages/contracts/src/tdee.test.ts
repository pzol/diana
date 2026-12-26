import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import { computeGoalPlan, daysBetweenDateKeys } from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import type { DateKey, DayLogFlag, FoodEntry, GoalPlan, WeightEntry } from "./schemas";
import { computeDynamicTdee, computeDynamicTdeeHistory, type DynamicTdeeHistory } from "./tdee";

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
});

type HistoryInput = Parameters<typeof computeDynamicTdeeHistory>[0];

/**
 * Reference history: re-estimates every day from the raw entries, then applies the same dedupe, EMA and
 * summary steps. Days before the first possible window are never "ready", so it can scan all `maxDays`.
 */
function referenceHistory(input: HistoryInput): DynamicTdeeHistory {
  const { todayKey, maxDays = 180 } = input;
  const points: DynamicTdeeHistory["points"] = [];
  let signature = "";
  let ema = 0;
  for (let offset = -(maxDays - 1); offset <= 0; offset += 1) {
    const date = shiftDateKey(todayKey, offset);
    const est = computeDynamicTdee({ ...input, todayKey: date });
    if (est.status !== "ready") continue;
    const next = [est.windowStartDate, est.windowEndDate, est.estimatedTdeeKcal, est.avgIntakeKcal].join("|");
    if (next === signature && date !== todayKey) continue;
    signature = next;
    const prev = points.at(-1);
    if (prev) {
      const alpha = 1 - Math.pow(1 - 2 / 8, daysBetweenDateKeys(prev.date, date));
      ema = alpha * est.estimatedTdeeKcal + (1 - alpha) * ema;
    } else {
      ema = est.estimatedTdeeKcal;
    }
    points.push({
      date,
      estimatedTdeeKcal: est.estimatedTdeeKcal,
      avgIntakeKcal: est.avgIntakeKcal,
      impliedDailyBalanceKcal: est.impliedDailyBalanceKcal,
      confidence: est.confidence,
      trendTdeeKcal: Math.round(ema),
    });
  }

  const latest = points.at(-1);
  if (!latest) {
    return {
      points: [],
      latestTdeeKcal: null,
      latestTrendKcal: null,
      delta7dKcal: null,
      minTdeeKcal: null,
      maxTdeeKcal: null,
      avgTdeeKcal: null,
    };
  }
  // Closest point to 7 days before the latest, within 3-10 days; ties go to the more recent one.
  const [ref] = points
    .map((point) => ({ point, daysAgo: daysBetweenDateKeys(point.date, latest.date) }))
    .filter(({ daysAgo }) => daysAgo >= 3 && daysAgo <= 10)
    .sort((a, b) => Math.abs(a.daysAgo - 7) - Math.abs(b.daysAgo - 7) || a.daysAgo - b.daysAgo);
  const tdees = points.map((point) => point.estimatedTdeeKcal);
  return {
    points,
    latestTdeeKcal: latest.estimatedTdeeKcal,
    latestTrendKcal: latest.trendTdeeKcal,
    delta7dKcal: ref ? latest.trendTdeeKcal - ref.point.trendTdeeKcal : null,
    minTdeeKcal: Math.min(...tdees),
    maxTdeeKcal: Math.max(...tdees),
    avgTdeeKcal: Math.round(tdees.reduce((sum, kcal) => sum + kcal, 0) / tdees.length),
  };
}

function makeGoalPlan(todayKey: DateKey, targetDate: DateKey): GoalPlan {
  const plan = computeGoalPlan({
    currentWeightKg: 82,
    targetWeightKg: 76,
    targetDate: shiftDateKey(todayKey, 60),
    todayKey,
    priority: "high-protein",
    activityLevel: "moderate",
  });
  return { ...plan, targetDate };
}

describe("computeDynamicTdeeHistory matches day-by-day recomputation", () => {
  const start: DateKey = "2026-07-01";

  test("on a five-month log with sparse weigh-ins, a long gap, day flags and a goal plan", () => {
    const todayKey = shiftDateKey(start, 150);
    const entries: FoodEntry[] = [];
    const weightEntries: WeightEntry[] = [];
    const dayFlags: Record<string, DayLogFlag> = {};
    for (let i = 0; i <= 150; i += 1) {
      const date = shiftDateKey(start, i);
      entries.push(makeEntry(date, 900 + (i % 5) * 40), makeEntry(date, 1100 + (i % 7) * 30));
      if (i % 4 === 0 && (i < 60 || i > 100)) weightEntries.push(makeWeight(date, 84 - i * 0.03 + (i % 3) * 0.2));
      if (i % 17 === 0) dayFlags[date] = "partial";
      if (i % 23 === 0) dayFlags[date] = "fasting";
    }
    const input = { entries, weightEntries, todayKey, dayFlags, goalPlan: makeGoalPlan(todayKey, "2027-02-01") };

    const history = computeDynamicTdeeHistory(input);

    assert.ok(history.points.length > 15);
    assert.deepStrictEqual(history, referenceHistory(input));
  });

  test("on generated multi-month logs", () => {
    const dayArb = fc.record({
      meals: fc.array(
        fc.record({
          kcal: fc.integer({ min: 0, max: 1800 }),
          status: fc.constantFrom("eaten" as const, "eaten" as const, "eaten" as const, "planned" as const),
        }),
        { maxLength: 4 },
      ),
      weighsIn: fc.integer({ min: 0, max: 99 }),
      // Values outside 20-400 kg are rejected by the trend series.
      weights: fc.array(
        fc.record({
          kg: fc.oneof(
            { weight: 12, arbitrary: fc.double({ min: 75, max: 85, noNaN: true }) },
            { weight: 1, arbitrary: fc.constantFrom(5, 500) },
          ),
          hour: fc.integer({ min: 10, max: 20 }),
        }),
        { minLength: 1, maxLength: 2 },
      ),
      flag: fc.option(fc.constantFrom<DayLogFlag>("partial", "fasting"), { freq: 6 }),
    });
    let nonEmpty = 0;

    fc.assert(
      fc.property(
        fc.array(dayArb, { minLength: 60, maxLength: 120 }),
        fc.constantFrom(3, 10, 40, 100),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 7, max: 150 }),
        fc.option(fc.integer({ min: -30, max: 120 })),
        (days, weighInPercent, futureDays, maxDays, goalOffset) => {
          // The last `futureDays` days lie after today and must not affect any estimate.
          const todayKey = shiftDateKey(start, days.length - 1 - futureDays);
          const entries: FoodEntry[] = [];
          const weightEntries: WeightEntry[] = [];
          const dayFlags: Record<string, DayLogFlag> = {};
          days.forEach((day, i) => {
            const date = shiftDateKey(start, i);
            for (const meal of day.meals) entries.push(makeEntry(date, meal.kcal, meal.status));
            if (day.weighsIn < weighInPercent) {
              for (const { kg, hour } of day.weights) {
                weightEntries.push({ ...makeWeight(date, kg), recordedAt: `${date}T${hour}:00:00.000Z` });
              }
            }
            if (day.flag) dayFlags[date] = day.flag;
          });
          const goalPlan = goalOffset === null ? undefined : makeGoalPlan(todayKey, shiftDateKey(todayKey, goalOffset));
          // Storage order is not guaranteed to be chronological.
          const input = { entries, weightEntries: weightEntries.reverse(), todayKey, dayFlags, goalPlan, maxDays };

          const history = computeDynamicTdeeHistory(input);

          if (history.points.length > 0) nonEmpty += 1;
          assert.deepStrictEqual(history, referenceHistory(input));
        },
      ),
      { numRuns: 40 },
    );
    assert.ok(nonEmpty > 0);
  });
});
