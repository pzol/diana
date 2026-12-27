import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import {
  ACTIVITY_LEVEL_META,
  allocateMacrosFromPercents,
  computeDefaultFiberTarget,
  computeGoalPlan,
  daysBetweenDateKeys,
  goalDirectionLabel,
  resolveFiberTarget,
  resolveGoalPlanMacroMode,
} from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import { DailyTargetsSchema, GoalPlanSchema, MacroPercentsSchema } from "./schemas";

describe("Weight & Calorie Goal Planner", () => {
  it("plans a steady cut with high-protein priority", () => {
    // 84 kg -> 77 kg (-7 kg) over 98 days (14 weeks) = -0.5 kg/wk = -550 kcal/day
    const plan = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      updatedAt: "2026-12-20T12:00:00.000Z",
    });

    assert.equal(daysBetweenDateKeys("2026-12-20", "2027-03-28"), 98);
    assert.equal(plan.estimatedMaintenanceKcal, 2770);
    assert.equal(plan.plannedTargets.kcal, 2220);
    assert.equal(plan.dailyDeltaKcal, -550);
    assert.equal(plan.weeklyRateKg, -0.5);
    assert.ok(plan.plannedTargets.protein >= 170);
    assert.equal(goalDirectionLabel(plan), "Steady Cut");
    assert.equal(plan.safetyNote, undefined);
  });

  it("exposes daily step hints for every activity level", () => {
    for (const meta of Object.values(ACTIVITY_LEVEL_META)) {
      assert.ok(meta.stepsShort.length > 0);
      assert.ok(meta.stepsHint.includes("steps/day"));
    }
  });

  it("applies safe calorie floor and coaching note for unrealistic cut dates", () => {
    const plan = computeGoalPlan({
      currentWeightKg: 70,
      targetWeightKg: 55,
      targetDate: "2027-01-19",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "light",
    });

    assert.equal(plan.plannedTargets.kcal, 1200);
    assert.ok(plan.safetyNote && plan.safetyNote.includes("1200"));
  });

  it("supports low-carb, high-carb, and lean bulk plans", () => {
    const lowCarb = computeGoalPlan({
      currentWeightKg: 80,
      targetWeightKg: 75,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "low-carb",
    });
    const highCarb = computeGoalPlan({
      currentWeightKg: 80,
      targetWeightKg: 75,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-carb",
    });
    assert.ok(lowCarb.plannedTargets.carbs < highCarb.plannedTargets.carbs);
    assert.ok(lowCarb.plannedTargets.fat > highCarb.plannedTargets.fat);

    const bulk = computeGoalPlan({
      currentWeightKg: 72,
      targetWeightKg: 76,
      targetDate: "2027-04-20",
      todayKey: "2026-12-20",
      priority: "balanced",
    });
    assert.ok(bulk.dailyDeltaKcal > 0);
    assert.equal(goalDirectionLabel(bulk), "Lean Bulk");
  });

  it("allocates macros from percentages matching the 2160 kcal 35/25/40% worked example", () => {
    const targets = allocateMacrosFromPercents(2160, { protein: 35, fat: 25, carbs: 40 });
    assert.deepEqual(targets, {
      kcal: 2160,
      protein: 189,
      fat: 60,
      carbs: 216,
    });

    const floored = allocateMacrosFromPercents(900, { protein: 40, fat: 30, carbs: 30 });
    assert.equal(floored.kcal, 1200);
    assert.ok(floored.protein > 0 && floored.fat > 0 && floored.carbs >= 0);

    const capped = allocateMacrosFromPercents(9000, { protein: 30, fat: 30, carbs: 40 });
    assert.equal(capped.kcal, 5000);
  });

  it("computes goal plans in percent and custom macro modes", () => {
    const percentPlan = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      macroMode: "percent",
      macroPercents: { protein: 35, fat: 25, carbs: 40 },
    });
    assert.equal(GoalPlanSchema.safeParse(percentPlan).success, true);
    assert.equal(percentPlan.macroMode, "percent");
    assert.deepEqual(percentPlan.macroPercents, { protein: 35, fat: 25, carbs: 40 });
    assert.deepEqual(
      percentPlan.plannedTargets,
      allocateMacrosFromPercents(percentPlan.plannedTargets.kcal, { protein: 35, fat: 25, carbs: 40 }),
    );

    const customPlan = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "balanced",
      activityLevel: "moderate",
      macroMode: "custom",
      customTargets: { kcal: 2000.4, protein: 185.2, fat: 55.6, carbs: 190.1 },
    });
    assert.equal(GoalPlanSchema.safeParse(customPlan).success, true);
    assert.equal(customPlan.macroMode, "custom");
    assert.equal(customPlan.macroPercents, undefined);
    assert.deepEqual(customPlan.plannedTargets, { kcal: 2000, protein: 185, fat: 56, carbs: 190 });
    assert.equal(customPlan.dailyDeltaKcal, 2000 - customPlan.estimatedMaintenanceKcal);
    assert.equal(customPlan.weeklyRateKg, Math.round(((customPlan.dailyDeltaKcal * 7) / 7700) * 100) / 100);
  });

  it("preserves GoalPlanSchema backward compatibility and validates MacroPercents sum", () => {
    const legacyPlan = {
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      priority: "high-protein",
      activityLevel: "moderate",
      estimatedMaintenanceKcal: 2770,
      weeklyRateKg: -0.5,
      dailyDeltaKcal: -550,
      plannedTargets: { kcal: 2220, protein: 177, fat: 62, carbs: 239 },
      updatedAt: "2026-12-20T12:00:00.000Z",
    };
    assert.equal(GoalPlanSchema.safeParse(legacyPlan).success, true);
    assert.equal(MacroPercentsSchema.safeParse({ protein: 35, fat: 25, carbs: 40 }).success, true);
    assert.equal(MacroPercentsSchema.safeParse({ protein: 35, fat: 25, carbs: 35 }).success, false);
  });

  it("sets startDate from input or todayKey, warns on opposing custom calories, and resolves macroMode", () => {
    const defaultStart = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
    });
    assert.equal(defaultStart.startDate, "2026-12-20");

    const explicitStart = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      startDate: "2026-11-15",
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
    });
    assert.equal(explicitStart.startDate, "2026-11-15");

    const surplusDuringCut = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "balanced",
      activityLevel: "moderate",
      macroMode: "custom",
      customTargets: { kcal: 3100, protein: 180, fat: 80, carbs: 415 },
    });
    assert.ok(surplusDuringCut.safetyNote?.includes("above maintenance"));

    const deficitDuringBulk = computeGoalPlan({
      currentWeightKg: 72,
      targetWeightKg: 78,
      targetDate: "2027-04-20",
      todayKey: "2026-12-20",
      priority: "balanced",
      activityLevel: "moderate",
      macroMode: "custom",
      customTargets: { kcal: 1900, protein: 160, fat: 60, carbs: 180 },
    });
    assert.ok(deficitDuringBulk.safetyNote?.includes("below maintenance"));

    assert.equal(resolveGoalPlanMacroMode(defaultStart), "preset");
    assert.equal(resolveGoalPlanMacroMode(defaultStart, defaultStart.plannedTargets), "preset");
    assert.equal(resolveGoalPlanMacroMode(defaultStart, { ...defaultStart.plannedTargets, kcal: 1950 }), "custom");
    assert.equal(resolveGoalPlanMacroMode(surplusDuringCut), "custom");

    // M1: legacy plan where updateTargets overwrote plannedTargets to match activeTargets
    const legacyEditedTargets = { kcal: 1950, protein: 175, fat: 55, carbs: 189 };
    const legacyEditedPlan = { ...defaultStart, plannedTargets: legacyEditedTargets };
    delete legacyEditedPlan.macroMode;
    assert.equal(resolveGoalPlanMacroMode(legacyEditedPlan, legacyEditedTargets), "custom");
  });

  it("paces from startDate when re-applying macro-only edits mid-plan (M3)", () => {
    const day0 = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      startDate: "2026-12-20",
      targetDate: "2027-03-28",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
    });

    const day49MacroEdit = computeGoalPlan({
      currentWeightKg: 84,
      targetWeightKg: 77,
      startDate: "2026-12-20",
      targetDate: "2027-03-28",
      todayKey: "2027-02-07",
      priority: "high-protein",
      activityLevel: "moderate",
      macroMode: "percent",
      macroPercents: { protein: 35, fat: 25, carbs: 40 },
    });

    assert.equal(day49MacroEdit.plannedTargets.kcal, day0.plannedTargets.kcal);
    assert.equal(day49MacroEdit.weeklyRateKg, day0.weeklyRateKg);
  });

  it("preserves optional dayBudgetSchedule on plannedTargets", () => {
    const plan = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 76,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-protein",
      activityLevel: "moderate",
      dayBudgetSchedule: { mode: "higher-weekends" },
    });
    assert.deepEqual(plan.plannedTargets.dayBudgetSchedule, { mode: "higher-weekends" });
    assert.equal(GoalPlanSchema.safeParse(plan).success, true);
  });

  it("computes default fiber targets, resolves explicit overrides, and validates DailyTargetsSchema.fiber", () => {
    // Worked examples from spec
    assert.equal(computeDefaultFiberTarget(1800), 25);
    assert.equal(computeDefaultFiberTarget(2200), 31);
    assert.equal(computeDefaultFiberTarget(3000), 42);

    // Clamping and edge cases
    assert.equal(computeDefaultFiberTarget(500), 15);
    assert.equal(computeDefaultFiberTarget(5000), 60);
    assert.equal(computeDefaultFiberTarget(0), 15);
    assert.equal(computeDefaultFiberTarget(-500), 15);
    assert.equal(computeDefaultFiberTarget(Number.NaN), 15);
    assert.equal(computeDefaultFiberTarget(Number.POSITIVE_INFINITY), 15);

    // resolveFiberTarget
    assert.equal(resolveFiberTarget({ kcal: 2200 }), 31);
    assert.equal(resolveFiberTarget({ kcal: 2200, fiber: 40 }), 40);
    assert.equal(resolveFiberTarget({ kcal: 2200, fiber: 0 }), 0);

    // DailyTargetsSchema validation
    assert.equal(DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230 }).success, true);
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: 35 }).success,
      true,
    );
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: 0 }).success,
      true,
    );
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: 200 }).success,
      true,
    );
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: -1 }).success,
      false,
    );
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: 201 }).success,
      false,
    );
    assert.equal(
      DailyTargetsSchema.safeParse({ kcal: 2200, protein: 160, fat: 70, carbs: 230, fiber: 30.5 }).success,
      false,
    );

    // computeGoalPlan preserves explicit fiber when provided and omits it otherwise
    const presetWithFiber = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 76,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "high-protein",
      customFiber: 38,
    });
    assert.equal(presetWithFiber.plannedTargets.fiber, 38);
    assert.equal(GoalPlanSchema.safeParse(presetWithFiber).success, true);

    const customWithFiber = computeGoalPlan({
      currentWeightKg: 82,
      targetWeightKg: 76,
      targetDate: "2027-03-20",
      todayKey: "2026-12-20",
      priority: "balanced",
      macroMode: "custom",
      customTargets: { kcal: 2000, protein: 160, fat: 65, carbs: 194, fiber: 42 },
    });
    assert.equal(customWithFiber.plannedTargets.fiber, 42);
    assert.equal(GoalPlanSchema.safeParse(customWithFiber).success, true);
  });

  it("property: always produces a valid schema-compliant plan with bounded kcal and macros", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 40, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 40, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: -10, max: 365 }),
        fc.constantFrom("high-protein" as const, "balanced" as const, "low-carb" as const, "high-carb" as const),
        fc.constantFrom("sedentary" as const, "light" as const, "moderate" as const, "active" as const),
        (curr, tgt, offsetDays, priority, activityLevel) => {
          const plan = computeGoalPlan({
            currentWeightKg: curr,
            targetWeightKg: tgt,
            targetDate: shiftDateKey("2026-12-20", offsetDays),
            todayKey: "2026-12-20",
            priority,
            activityLevel,
          });
          assert.equal(GoalPlanSchema.safeParse(plan).success, true);
          assert.ok(plan.plannedTargets.kcal >= 1200 && plan.plannedTargets.kcal <= 5000);
          assert.ok(plan.plannedTargets.protein >= 0 && plan.plannedTargets.fat >= 0 && plan.plannedTargets.carbs >= 0);
        },
      ),
    );
  });
});
