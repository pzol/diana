import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import { computeGoalPlan, daysBetweenDateKeys, goalDirectionLabel } from "./goalPlanner";
import { GoalPlanSchema } from "./schemas";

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
    assert.equal(GoalPlanSchema.safeParse(plan).success, true);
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
    assert.equal(GoalPlanSchema.safeParse(plan).success, true);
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

  it("property: always produces a valid schema-compliant plan with bounded kcal and macros", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 40, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 40, max: 180, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: -10, max: 365 }),
        fc.constantFrom("high-protein" as const, "balanced" as const, "low-carb" as const, "high-carb" as const),
        fc.constantFrom("sedentary" as const, "light" as const, "moderate" as const, "active" as const),
        (curr, tgt, offsetDays, priority, activityLevel) => {
          const base = new Date(2026, 11, 20 + offsetDays);
          const y = base.getFullYear();
          const m = String(base.getMonth() + 1).padStart(2, "0");
          const d = String(base.getDate()).padStart(2, "0");
          const plan = computeGoalPlan({
            currentWeightKg: curr,
            targetWeightKg: tgt,
            targetDate: `${y}-${m}-${d}`,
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
