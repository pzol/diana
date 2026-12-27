import assert from "node:assert/strict";
import test from "node:test";
import type { GoalPlan } from "@diana/contracts";
import { balanceToneFor, buildTdeeEquation, buildTdeeTakeaway, type ReadyTdee } from "./dynamicTdeeCopy";

const cutPlan: GoalPlan = {
  currentWeightKg: 85.7,
  targetWeightKg: 84.0,
  targetDate: "2027-02-20",
  priority: "high-protein",
  activityLevel: "moderate",
  estimatedMaintenanceKcal: 2400,
  weeklyRateKg: -0.21,
  dailyDeltaKcal: -230,
  plannedTargets: {
    kcal: 2170,
    protein: 187,
    fat: 60,
    carbs: 221,
  },
  updatedAt: "2026-12-27T08:00:00.000Z",
};

const bulkPlan: GoalPlan = {
  ...cutPlan,
  currentWeightKg: 75.0,
  targetWeightKg: 80.0,
  weeklyRateKg: 0.25,
  dailyDeltaKcal: 275,
};

const maintainPlan: GoalPlan = {
  ...cutPlan,
  currentWeightKg: 80.0,
  targetWeightKg: 80.0,
  weeklyRateKg: 0,
  dailyDeltaKcal: 0,
};

function makeTdee(overrides: Partial<ReadyTdee> = {}): ReadyTdee {
  return {
    status: "ready",
    estimatedTdeeKcal: 2896,
    rawTdeeKcal: 2896,
    isClamped: false,
    confidence: "high",
    windowStartDate: "2026-12-12",
    windowEndDate: "2026-12-27",
    spanDays: 15,
    trackedFoodDays: 15,
    excludedPartialDays: 0,
    fastingDays: 0,
    weightPointsInWindow: 12,
    avgIntakeKcal: 1868,
    startTrendKg: 87.7,
    endTrendKg: 85.7,
    trendDeltaKg: -2.0,
    weeklyWeightChangeKg: -0.93,
    impliedDailyBalanceKcal: -1028,
    deltaVsFormulaKcal: 496,
    goalPaceWeeklyKg: -0.23,
    suggestedTargetKcal: 2643,
    daysSinceLastWeighIn: 0,
    ...overrides,
  };
}

test("buildTdeeEquation formats deficit as Burned - Avg Ate = Deficit", () => {
  const eq = buildTdeeEquation(makeTdee(), cutPlan);
  assert.deepEqual(eq, {
    leftLabel: "BURNED",
    leftValue: "2 896",
    rightLabel: "AVG ATE",
    rightValue: "1 868",
    resultLabel: "DEFICIT",
    resultValue: "1 028",
    resultSub: "-0.93 kg/wk",
    tone: "good",
    isClamped: false,
  });
});

test("buildTdeeEquation flips to Avg Ate - Burned = Surplus when eating more than burning", () => {
  const eq = buildTdeeEquation(
    makeTdee({
      estimatedTdeeKcal: 2400,
      avgIntakeKcal: 2800,
      impliedDailyBalanceKcal: 400,
      weeklyWeightChangeKg: 0.36,
      goalPaceWeeklyKg: 0.25,
    }),
    bulkPlan,
  );
  assert.equal(eq.leftLabel, "AVG ATE");
  assert.equal(eq.leftValue, "2 800");
  assert.equal(eq.rightLabel, "BURNED");
  assert.equal(eq.rightValue, "2 400");
  assert.equal(eq.resultLabel, "SURPLUS");
  assert.equal(eq.resultValue, "400");
  assert.equal(eq.tone, "good");
});

test("buildTdeeEquation keeps arithmetic consistent when TDEE is clamped", () => {
  const eq = buildTdeeEquation(
    makeTdee({
      estimatedTdeeKcal: 1000,
      rawTdeeKcal: 460,
      isClamped: true,
      avgIntakeKcal: 2000,
      impliedDailyBalanceKcal: 1540,
      weeklyWeightChangeKg: 1.4,
    }),
    cutPlan,
  );
  assert.equal(eq.leftLabel, "AVG ATE");
  assert.equal(eq.leftValue, "2 000");
  assert.equal(eq.rightLabel, "BURNED");
  assert.equal(eq.rightValue, "1 000");
  assert.equal(eq.resultLabel, "SURPLUS");
  assert.equal(eq.resultValue, "1 000");
  assert.equal(eq.resultSub, "clamped");
  assert.equal(eq.isClamped, true);
});

test("buildTdeeEquation respects ±50 kcal boundaries for EVEN / DEFICIT / SURPLUS", () => {
  assert.equal(buildTdeeEquation(makeTdee({ impliedDailyBalanceKcal: -50 }), cutPlan).resultLabel, "DEFICIT");
  assert.equal(buildTdeeEquation(makeTdee({ impliedDailyBalanceKcal: -49 }), cutPlan).resultLabel, "EVEN");
  assert.equal(buildTdeeEquation(makeTdee({ impliedDailyBalanceKcal: 49 }), cutPlan).resultLabel, "EVEN");
  assert.equal(buildTdeeEquation(makeTdee({ impliedDailyBalanceKcal: 50 }), cutPlan).resultLabel, "SURPLUS");
});

test("balanceToneFor and takeaway headline agree for overshot cut, expired goal, and maintenance", () => {
  // Overshot cut: plan started 85.7 -> 84.0, now live goalPaceWeeklyKg is positive (+0.20)
  const overshot = makeTdee({ impliedDailyBalanceKcal: -385, weeklyWeightChangeKg: -0.35, goalPaceWeeklyKg: 0.2 });
  assert.equal(buildTdeeEquation(overshot, cutPlan).tone, "warn");
  assert.equal(buildTdeeTakeaway(overshot, cutPlan)?.headline, "Losing instead of gaining");

  // Expired goal / maintenance pace (goalPaceWeeklyKg = 0): any drift >= 50 kcal is warn
  const expired = makeTdee({ impliedDailyBalanceKcal: -385, weeklyWeightChangeKg: -0.35, goalPaceWeeklyKg: 0 });
  assert.equal(buildTdeeEquation(expired, cutPlan).tone, "warn");
  assert.equal(buildTdeeTakeaway(expired, cutPlan)?.headline, "Drifting below maintenance");

  // Maintenance goal fallback without explicit pace
  assert.equal(balanceToneFor(-385, maintainPlan), "warn");
  assert.equal(balanceToneFor(385, maintainPlan), "warn");
  assert.equal(balanceToneFor(-30, maintainPlan), "neutral");
  assert.equal(balanceToneFor(-385, undefined), "neutral");
});

test("buildTdeeTakeaway covers all cut, bulk, and maintenance headlines", () => {
  // Cut headlines
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: -0.25, weeklyWeightChangeKg: -0.5 }), cutPlan)?.headline,
    "Losing faster than planned",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: -0.25, weeklyWeightChangeKg: -0.22 }), cutPlan)?.headline,
    "Right on pace for your goal",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: -0.3, weeklyWeightChangeKg: -0.1 }), cutPlan)?.headline,
    "Losing slower than planned",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: -0.25, weeklyWeightChangeKg: 0.01 }), cutPlan)?.headline,
    "Holding steady (not losing yet)",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: -0.05, weeklyWeightChangeKg: 0.04 }), cutPlan)?.headline,
    "Gaining instead of losing",
  );

  // Bulk headlines
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0.25, weeklyWeightChangeKg: 0.5 }), bulkPlan)?.headline,
    "Gaining faster than planned",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0.25, weeklyWeightChangeKg: 0.22 }), bulkPlan)?.headline,
    "Right on pace for your goal",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0.3, weeklyWeightChangeKg: 0.1 }), bulkPlan)?.headline,
    "Gaining slower than planned",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0.25, weeklyWeightChangeKg: -0.01 }), bulkPlan)?.headline,
    "Holding steady (not gaining yet)",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0.25, weeklyWeightChangeKg: -0.2 }), bulkPlan)?.headline,
    "Losing instead of gaining",
  );

  // Maintenance headlines
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0, weeklyWeightChangeKg: 0.05 }), maintainPlan)?.headline,
    "Holding steady at maintenance",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0, weeklyWeightChangeKg: -0.2 }), maintainPlan)?.headline,
    "Drifting below maintenance",
  );
  assert.equal(
    buildTdeeTakeaway(makeTdee({ goalPaceWeeklyKg: 0, weeklyWeightChangeKg: 0.2 }), maintainPlan)?.headline,
    "Drifting above maintenance",
  );
});

test("buildTdeeTakeaway handles burn comparison thresholds and 1200 kcal safety floor", () => {
  assert.match(buildTdeeTakeaway(makeTdee({ deltaVsFormulaKcal: 25 }), cutPlan)?.body ?? "", /more than estimated/);
  assert.match(buildTdeeTakeaway(makeTdee({ deltaVsFormulaKcal: 24 }), cutPlan)?.body ?? "", /right around/);
  assert.match(buildTdeeTakeaway(makeTdee({ deltaVsFormulaKcal: -24 }), cutPlan)?.body ?? "", /right around/);
  assert.match(buildTdeeTakeaway(makeTdee({ deltaVsFormulaKcal: -25 }), cutPlan)?.body ?? "", /less than estimated/);

  const floored = buildTdeeTakeaway(
    makeTdee({
      estimatedTdeeKcal: 1300,
      goalPaceWeeklyKg: -0.5,
      suggestedTargetKcal: 1200,
    }),
    cutPlan,
  );
  assert.match(floored?.body ?? "", /floored at 1 200 kcal\/day for safety/);

  assert.equal(buildTdeeTakeaway(makeTdee({ deltaVsFormulaKcal: null }), cutPlan), null);
  assert.equal(buildTdeeTakeaway(makeTdee(), undefined), null);
});
