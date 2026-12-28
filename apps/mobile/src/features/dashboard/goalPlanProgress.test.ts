import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeGoalPlan, type GoalPlan } from "@diana/contracts";
import { computeGoalPlanProgress } from "./goalPlanProgress";

function makeCutPlan(overrides?: Partial<GoalPlan>): GoalPlan {
  const base = computeGoalPlan({
    currentWeightKg: 84,
    targetWeightKg: 77,
    targetDate: "2027-03-28",
    todayKey: "2026-12-20",
    priority: "high-protein",
    activityLevel: "moderate",
    updatedAt: "2026-12-20T12:00:00.000Z",
  });
  return { ...base, ...overrides };
}

describe("computeGoalPlanProgress", () => {
  it("reports ahead status with early projected finish date on a cut", () => {
    const plan = makeCutPlan({
      currentWeightKg: 86,
      targetWeightKg: 84,
      targetDate: "2027-02-20",
      weeklyRateKg: -0.22,
      updatedAt: "2026-12-20T08:00:00.000Z",
    });

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 85.1,
      actualWeeklyRateKg: -0.26,
      emaLatestKcal: 2150,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-01-20",
    });

    assert.equal(result.status, "ahead");
    assert.equal(result.statusLabel, "Ahead");
    assert.equal(result.statusTone, "success");
    assert.equal(result.progressPct, 45);
    assert.equal(result.expectedProgressPct, 50);
    assert.equal(result.remainingKg, 1.1);
    assert.ok(result.projectedDateKey !== null);
    assert.ok(result.projectedDeltaDays !== null && result.projectedDeltaDays < 0);
    assert.match(result.paceSummary, /Actual -0\.26 kg\/wk vs -0\.22 plan · Est\./);
    assert.match(result.paceSummary, /d early\)$/);
  });

  it("reports on-track status on a cut matching planned rate", () => {
    const plan = makeCutPlan(); // -0.50 kg/wk, 84 -> 77 over 98 days

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 80.5,
      actualWeeklyRateKg: -0.48,
      emaLatestKcal: 2210,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-07", // 49 days elapsed = 50%
    });

    assert.equal(result.status, "on-track");
    assert.equal(result.statusLabel, "On Track");
    assert.equal(result.statusTone, "primary");
    assert.equal(result.progressPct, 50);
    assert.equal(result.expectedProgressPct, 50);
    assert.equal(result.remainingKg, 3.5);
    assert.ok(result.projectedDateKey !== null);
  });

  it("reports behind status on a slow cut with late projected date", () => {
    const plan = makeCutPlan(); // -0.50 kg/wk

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 81.2,
      actualWeeklyRateKg: -0.35,
      emaLatestKcal: 2450,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-07",
    });

    assert.equal(result.status, "behind");
    assert.equal(result.statusLabel, "Slightly Behind");
    assert.equal(result.statusTone, "warning");
    assert.equal(result.remainingKg, 4.2);
    assert.ok(result.projectedDeltaDays !== null && result.projectedDeltaDays > 14 && result.projectedDeltaDays <= 45);
    assert.match(result.paceSummary, /d late\)$/);
  });

  it("reports off-pace when gaining weight during a cut", () => {
    const plan = makeCutPlan();

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 84.5,
      actualWeeklyRateKg: 0.25,
      emaLatestKcal: 2900,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-01-10",
    });

    assert.equal(result.status, "off-pace");
    assert.equal(result.statusLabel, "Off Pace");
    assert.equal(result.statusTone, "danger");
    assert.equal(result.progressPct, 0);
    assert.equal(result.projectedDateKey, null);
    assert.equal(result.projectedDeltaDays, null);
    assert.match(result.paceSummary, /Actual \+0\.25 kg\/wk vs -0\.50 plan/);
  });

  it("reports goal-reached when current weight meets or passes target", () => {
    const plan = makeCutPlan();

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 76.8,
      actualWeeklyRateKg: -0.45,
      emaLatestKcal: 2200,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-03-20",
    });

    assert.equal(result.status, "goal-reached");
    assert.equal(result.statusLabel, "Goal Reached");
    assert.equal(result.statusTone, "success");
    assert.equal(result.progressPct, 100);
    assert.equal(result.remainingKg, 0);
    assert.equal(result.projectedDateKey, null);
    assert.match(result.paceSummary, /Target weight reached/);
  });

  it("handles bulk ahead and behind correctly", () => {
    const bulkPlan = computeGoalPlan({
      currentWeightKg: 72,
      targetWeightKg: 76,
      targetDate: "2027-04-20",
      todayKey: "2026-12-20",
      priority: "balanced",
      updatedAt: "2026-12-20T12:00:00.000Z",
    });

    const ahead = computeGoalPlanProgress({
      goalPlan: bulkPlan,
      latestWeightKg: 74.0,
      actualWeeklyRateKg: 0.4,
      emaLatestKcal: null,
      targetKcal: bulkPlan.plannedTargets.kcal,
      todayKey: "2027-02-01",
    });
    assert.equal(ahead.status, "ahead");
    assert.equal(ahead.progressPct, 50);
    assert.equal(ahead.remainingKg, 2.0);
    assert.ok(ahead.projectedDateKey !== null);

    const behind = computeGoalPlanProgress({
      goalPlan: bulkPlan,
      latestWeightKg: 73.2,
      actualWeeklyRateKg: 0.17,
      emaLatestKcal: null,
      targetKcal: bulkPlan.plannedTargets.kcal,
      todayKey: "2027-02-01",
    });
    assert.equal(behind.status, "behind");
    assert.equal(behind.statusLabel, "Slightly Behind");
    assert.equal(behind.remainingKg, 2.8);
  });

  it("handles maintenance on-track and drifting", () => {
    const maintPlan = computeGoalPlan({
      currentWeightKg: 75,
      targetWeightKg: 75,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "balanced",
      updatedAt: "2026-12-20T12:00:00.000Z",
    });

    const onTrack = computeGoalPlanProgress({
      goalPlan: maintPlan,
      latestWeightKg: 75.2,
      actualWeeklyRateKg: 0.05,
      emaLatestKcal: null,
      targetKcal: maintPlan.plannedTargets.kcal,
      todayKey: "2027-01-20",
    });
    assert.equal(onTrack.status, "on-track");
    assert.equal(onTrack.progressPct, null);
    assert.equal(onTrack.remainingKg, 0.2);
    assert.equal(onTrack.projectedDateKey, null);

    const drifting = computeGoalPlanProgress({
      goalPlan: maintPlan,
      latestWeightKg: 76.0,
      actualWeeklyRateKg: 0.45,
      emaLatestKcal: null,
      targetKcal: maintPlan.plannedTargets.kcal,
      todayKey: "2027-01-20",
    });
    assert.equal(drifting.status, "off-pace");
  });

  it("falls back to calorie EMA when weight rate is null, and need-data when both are null", () => {
    const plan = makeCutPlan();

    const emaFallback = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: null,
      actualWeeklyRateKg: null,
      emaLatestKcal: plan.plannedTargets.kcal - 40,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-01-10",
    });
    assert.equal(emaFallback.status, "on-track");
    assert.equal(emaFallback.progressPct, null);
    assert.match(emaFallback.paceSummary, /7d avg/);

    const needData = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: null,
      actualWeeklyRateKg: null,
      emaLatestKcal: null,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-01-10",
    });
    assert.equal(needData.status, "need-data");
    assert.equal(needData.statusLabel, "Need Weigh-ins");
    assert.equal(needData.statusTone, "neutral");
    assert.equal(needData.paceSummary, "Log weigh-ins to track pace");
  });

  it("formats macroModeBadge for preset, percent, and custom modes", () => {
    const presetPlan = makeCutPlan({ priority: "high-protein" });
    const percentPlan = makeCutPlan({
      macroMode: "percent",
      macroPercents: { protein: 35, fat: 25, carbs: 40 },
    });
    const customPlan = makeCutPlan({
      macroMode: "custom",
    });

    const baseInput = {
      latestWeightKg: null,
      actualWeeklyRateKg: null,
      emaLatestKcal: null,
      targetKcal: 2200,
      todayKey: "2027-01-10",
    };

    assert.equal(computeGoalPlanProgress({ ...baseInput, goalPlan: presetPlan }).macroModeBadge, "High Protein");
    assert.equal(computeGoalPlanProgress({ ...baseInput, goalPlan: percentPlan }).macroModeBadge, "35/25/40%");
    assert.equal(computeGoalPlanProgress({ ...baseInput, goalPlan: customPlan }).macroModeBadge, "Custom");
  });

  it("downgrades status when progress and projected date lag far behind schedule", () => {
    const plan = makeCutPlan(); // 84 -> 77 over 98 days (2026-12-20 -> 2027-03-28), -0.50 kg/wk

    // 70 days elapsed (71% expected), only 1 kg lost (14% progress), current rate -0.50 kg/wk -> 84d to go (56d late)
    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 83.0,
      actualWeeklyRateKg: -0.5,
      emaLatestKcal: plan.plannedTargets.kcal,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-28",
    });

    assert.equal(result.progressPct, 14);
    assert.equal(result.expectedProgressPct, 71);
    assert.equal(result.projectedDeltaDays, 56);
    assert.equal(result.status, "off-pace");
    assert.notEqual(result.statusLabel, "On Track");
  });

  it("does not report goal-reached when 0.04 kg remains unrounded", () => {
    const plan = makeCutPlan(); // target 77.0 kg

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 77.04,
      actualWeeklyRateKg: -0.45,
      emaLatestKcal: plan.plannedTargets.kcal,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-03-25",
    });

    assert.notEqual(result.status, "goal-reached");
    assert.equal(result.remainingKg, 0);
  });

  it("omits projected date and shows >1 yr when projected finish exceeds 365 days", () => {
    const plan = makeCutPlan(); // 84 -> 77 kg

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 83.0,
      actualWeeklyRateKg: -0.05, // 6 kg / 0.05 * 7 = 840 days
      emaLatestKcal: null,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-01-10",
    });

    assert.equal(result.projectedDateKey, null);
    assert.equal(result.projectedDeltaDays, null);
    assert.ok(result.paceSummary.includes(">1 yr"));
  });

  it("does not report on-track when custom surplus opposes a cut goal", () => {
    const customSurplusCut = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "balanced",
      activityLevel: "moderate",
      macroMode: "custom",
      customTargets: { kcal: 3000, protein: 180, fat: 80, carbs: 390 },
    });

    const result = computeGoalPlanProgress({
      goalPlan: customSurplusCut,
      latestWeightKg: 83.5,
      actualWeeklyRateKg: -0.2,
      emaLatestKcal: 3000,
      targetKcal: customSurplusCut.plannedTargets.kcal,
      todayKey: "2027-01-10",
    });

    assert.notEqual(result.status, "on-track");
    assert.equal(result.status, "off-pace");
  });

  it("preserves startDate across macro-only re-apply when updatedAt is newer", () => {
    const plan = makeCutPlan({
      startDate: "2026-12-20",
      updatedAt: "2027-02-07T12:00:00.000Z",
    });

    const result = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 80.5,
      actualWeeklyRateKg: -0.5,
      emaLatestKcal: null,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-07",
    });

    assert.equal(result.expectedProgressPct, 50);
  });

  it("shows Custom macroModeBadge for legacy plans without macroMode when activeTargets differ", () => {
    const legacyPlan = makeCutPlan();
    delete legacyPlan.macroMode;

    const result = computeGoalPlanProgress({
      goalPlan: legacyPlan,
      activeTargets: { ...legacyPlan.plannedTargets, kcal: legacyPlan.plannedTargets.kcal - 200 },
      latestWeightKg: null,
      actualWeeklyRateKg: null,
      emaLatestKcal: null,
      targetKcal: legacyPlan.plannedTargets.kcal - 200,
      todayKey: "2027-01-10",
    });

    assert.equal(result.macroModeBadge, "Custom");
  });

  it("lets calorie EMA decide when weigh-ins are stale instead of triggering Off Pace or Goal Reached (M2)", () => {
    const plan = makeCutPlan(); // 84 -> 77 over 98 days (2026-12-20 -> 2027-03-28)

    // 6 weeks without a weigh-in: old weight 83.8 kg lags expected progress, but 7d calorie EMA is right on target
    const staleLag = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 83.8,
      isWeightStale: true,
      actualWeeklyRateKg: null,
      emaLatestKcal: plan.plannedTargets.kcal,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-28",
    });
    assert.equal(staleLag.status, "on-track");

    // Stale weight at/below target must not claim Goal Reached
    const staleAtTarget = computeGoalPlanProgress({
      goalPlan: plan,
      latestWeightKg: 76.5,
      isWeightStale: true,
      actualWeeklyRateKg: null,
      emaLatestKcal: plan.plannedTargets.kcal,
      targetKcal: plan.plannedTargets.kcal,
      todayKey: "2027-02-28",
    });
    assert.notEqual(staleAtTarget.status, "goal-reached");
    assert.equal(staleAtTarget.status, "on-track");
  });

  it("computes expectedWeightKg linearly between start and target weights, clamped to the plan window", () => {
    const cutPlan = makeCutPlan({
      currentWeightKg: 85.7,
      targetWeightKg: 84.0,
      targetDate: "2027-02-20",
      startDate: "2026-12-26",
      updatedAt: "2026-12-26T08:00:00.000Z",
    });

    // 2 of 56 days elapsed (~3.57% -> 4%), 85.7 - 1.7 * (2/56) = 85.639 -> 85.6
    const earlyCut = computeGoalPlanProgress({
      goalPlan: cutPlan,
      latestWeightKg: 85.6,
      actualWeeklyRateKg: -0.76,
      emaLatestKcal: 1943,
      targetKcal: cutPlan.plannedTargets.kcal,
      todayKey: "2026-12-28",
    });
    assert.equal(earlyCut.expectedProgressPct, 4);
    assert.equal(earlyCut.expectedWeightKg, 85.6);

    // Midpoint on a bulk plan (70 -> 76 over 60 days)
    const bulkPlan = computeGoalPlan({
      currentWeightKg: 70,
      targetWeightKg: 76,
      targetDate: "2027-02-28",
      todayKey: "2026-12-30",
      priority: "balanced",
      activityLevel: "moderate",
      updatedAt: "2026-12-30T08:00:00.000Z",
    });
    const midBulk = computeGoalPlanProgress({
      goalPlan: bulkPlan,
      latestWeightKg: 73.1,
      actualWeeklyRateKg: 0.7,
      emaLatestKcal: bulkPlan.plannedTargets.kcal,
      targetKcal: bulkPlan.plannedTargets.kcal,
      todayKey: "2027-01-29",
    });
    assert.equal(midBulk.expectedProgressPct, 50);
    assert.equal(midBulk.expectedWeightKg, 73);

    // Clamped before start date and after target date
    const beforeStart = computeGoalPlanProgress({
      goalPlan: cutPlan,
      latestWeightKg: 85.7,
      actualWeeklyRateKg: null,
      emaLatestKcal: null,
      targetKcal: cutPlan.plannedTargets.kcal,
      todayKey: "2026-12-20",
    });
    assert.equal(beforeStart.expectedProgressPct, 0);
    assert.equal(beforeStart.expectedWeightKg, 85.7);

    const afterTarget = computeGoalPlanProgress({
      goalPlan: cutPlan,
      latestWeightKg: 84.2,
      actualWeeklyRateKg: -0.2,
      emaLatestKcal: null,
      targetKcal: cutPlan.plannedTargets.kcal,
      todayKey: "2027-03-10",
    });
    assert.equal(afterTarget.expectedProgressPct, 100);
    assert.equal(afterTarget.expectedWeightKg, 84);

    // Zero-day plan yields null
    const zeroDayPlan = makeCutPlan({
      startDate: "2027-02-20",
      targetDate: "2027-02-20",
    });
    const zeroDay = computeGoalPlanProgress({
      goalPlan: zeroDayPlan,
      latestWeightKg: 84,
      actualWeeklyRateKg: null,
      emaLatestKcal: null,
      targetKcal: zeroDayPlan.plannedTargets.kcal,
      todayKey: "2027-02-20",
    });
    assert.equal(zeroDay.expectedProgressPct, null);
    assert.equal(zeroDay.expectedWeightKg, null);
  });
});
