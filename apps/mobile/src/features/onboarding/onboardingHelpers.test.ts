import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeGoalPlan, MAX_SAFE_KCAL, MIN_SAFE_KCAL, resolveFiberTarget } from "@diana/contracts";
import {
  applyGoalDirectionToDraft,
  buildOnboardingGoalDraft,
  computeOnboardingTargetPreview,
  DEFAULT_ONBOARDING_HORIZON_DAYS,
  DEFAULT_ONBOARDING_WEIGHT_KG,
  validateOnboardingWeights,
} from "./onboardingHelpers";

const TODAY = "2026-12-31";

describe("onboardingHelpers", () => {
  describe("buildOnboardingGoalDraft", () => {
    it("creates sensible defaults when no existing plan or weight is present", () => {
      const draft = buildOnboardingGoalDraft();
      assert.equal(draft.direction, "maintain");
      assert.equal(draft.currentWeightKg, DEFAULT_ONBOARDING_WEIGHT_KG);
      assert.equal(draft.targetWeightKg, DEFAULT_ONBOARDING_WEIGHT_KG);
      assert.equal(draft.horizonDays, DEFAULT_ONBOARDING_HORIZON_DAYS);
      assert.equal(draft.activityLevel, "moderate");
      assert.equal(draft.priority, "high-protein");
    });

    it("uses latestWeightKg when provided without an existing plan", () => {
      const draft = buildOnboardingGoalDraft(undefined, 82.4);
      assert.equal(draft.direction, "maintain");
      assert.equal(draft.currentWeightKg, 82.4);
      assert.equal(draft.targetWeightKg, 82.4);
    });

    it("pre-fills from an existing GoalPlan in replay mode", () => {
      const existingPlan = computeGoalPlan({
        currentWeightKg: 84,
        targetWeightKg: 78,
        startDate: "2026-12-01",
        targetDate: "2027-01-26",
        todayKey: TODAY,
        priority: "low-carb",
        activityLevel: "light",
      });

      const draftWithLatest = buildOnboardingGoalDraft(existingPlan, 81.5);
      assert.equal(draftWithLatest.direction, "lose");
      assert.equal(draftWithLatest.currentWeightKg, 81.5);
      assert.equal(draftWithLatest.targetWeightKg, 78);
      assert.equal(draftWithLatest.horizonDays, 56);
      assert.equal(draftWithLatest.activityLevel, "light");
      assert.equal(draftWithLatest.priority, "low-carb");

      const draftWithoutLatest = buildOnboardingGoalDraft(existingPlan);
      assert.equal(draftWithoutLatest.currentWeightKg, 84);
    });

    it("detects gain and maintain directions from existing GoalPlan", () => {
      const gainPlan = computeGoalPlan({
        currentWeightKg: 70,
        targetWeightKg: 74,
        startDate: TODAY,
        targetDate: "2027-03-25",
        todayKey: TODAY,
        priority: "high-carb",
        activityLevel: "active",
      });
      const gainDraft = buildOnboardingGoalDraft(gainPlan);
      assert.equal(gainDraft.direction, "gain");
      assert.equal(gainDraft.targetWeightKg, 74);

      const maintainPlan = computeGoalPlan({
        currentWeightKg: 70,
        targetWeightKg: 70,
        startDate: TODAY,
        targetDate: "2027-03-25",
        todayKey: TODAY,
        priority: "balanced",
        activityLevel: "moderate",
      });
      const maintainDraft = buildOnboardingGoalDraft(maintainPlan);
      assert.equal(maintainDraft.direction, "maintain");
      assert.equal(maintainDraft.targetWeightKg, 70);
    });
  });

  describe("applyGoalDirectionToDraft", () => {
    it("adjusts targetWeightKg when switching from maintain to lose", () => {
      const base = buildOnboardingGoalDraft(undefined, 80);
      const lose = applyGoalDirectionToDraft(base, "lose");
      assert.equal(lose.direction, "lose");
      assert.equal(lose.currentWeightKg, 80);
      assert.equal(lose.targetWeightKg, 76);
    });

    it("preserves an already lower targetWeightKg when switching to lose", () => {
      const base = {
        ...buildOnboardingGoalDraft(undefined, 80),
        targetWeightKg: 72,
      };
      const lose = applyGoalDirectionToDraft(base, "lose");
      assert.equal(lose.targetWeightKg, 72);
    });

    it("adjusts targetWeightKg when switching from maintain to gain", () => {
      const base = buildOnboardingGoalDraft(undefined, 70);
      const gain = applyGoalDirectionToDraft(base, "gain");
      assert.equal(gain.direction, "gain");
      assert.equal(gain.currentWeightKg, 70);
      assert.equal(gain.targetWeightKg, 73);
    });

    it("preserves an already higher targetWeightKg when switching to gain", () => {
      const base = {
        ...buildOnboardingGoalDraft(undefined, 70),
        targetWeightKg: 78,
      };
      const gain = applyGoalDirectionToDraft(base, "gain");
      assert.equal(gain.targetWeightKg, 78);
    });

    it("resets targetWeightKg to currentWeightKg when switching to maintain", () => {
      const lose = applyGoalDirectionToDraft(buildOnboardingGoalDraft(undefined, 80), "lose");
      const maintain = applyGoalDirectionToDraft(lose, "maintain");
      assert.equal(maintain.direction, "maintain");
      assert.equal(maintain.targetWeightKg, 80);
    });
  });

  describe("computeOnboardingTargetPreview", () => {
    it("computes maintenance preview with zero delta and default fiber target", () => {
      const draft = buildOnboardingGoalDraft(undefined, 75);
      const preview = computeOnboardingTargetPreview(draft, TODAY);

      assert.equal(preview.plan.dailyDeltaKcal, 0);
      assert.equal(preview.weeklyPaceLabel, "Maintenance");
      assert.equal(preview.fiberTarget, resolveFiberTarget(preview.plan.plannedTargets));
      assert.ok(preview.fiberTarget >= 15 && preview.fiberTarget <= 60);
    });

    it("computes deficit preview for lose direction", () => {
      const draft = applyGoalDirectionToDraft(buildOnboardingGoalDraft(undefined, 82), "lose");
      const preview = computeOnboardingTargetPreview(draft, TODAY);

      assert.ok(preview.plan.dailyDeltaKcal < 0);
      assert.ok(preview.plan.plannedTargets.kcal < preview.plan.estimatedMaintenanceKcal);
      assert.ok(preview.weeklyPaceLabel.startsWith("-"));
      assert.ok(preview.weeklyPaceLabel.endsWith("kg/wk"));
    });

    it("computes surplus preview for gain direction", () => {
      const draft = applyGoalDirectionToDraft(buildOnboardingGoalDraft(undefined, 68), "gain");
      const preview = computeOnboardingTargetPreview(draft, TODAY);

      assert.ok(preview.plan.dailyDeltaKcal > 0);
      assert.ok(preview.plan.plannedTargets.kcal > preview.plan.estimatedMaintenanceKcal);
      assert.ok(preview.weeklyPaceLabel.startsWith("+"));
      assert.ok(preview.weeklyPaceLabel.endsWith("kg/wk"));
    });

    it("clamps extreme targets within safe calorie bounds", () => {
      const extremeCut = computeOnboardingTargetPreview(
        {
          direction: "lose",
          currentWeightKg: 60,
          targetWeightKg: 40,
          horizonDays: 28,
          activityLevel: "sedentary",
          priority: "high-protein",
        },
        TODAY,
      );
      assert.equal(extremeCut.plan.plannedTargets.kcal, MIN_SAFE_KCAL);
      assert.ok(extremeCut.plan.safetyNote);

      const extremeBulk = computeOnboardingTargetPreview(
        {
          direction: "gain",
          currentWeightKg: 120,
          targetWeightKg: 160,
          horizonDays: 28,
          activityLevel: "active",
          priority: "high-carb",
        },
        TODAY,
      );
      assert.equal(extremeBulk.plan.plannedTargets.kcal, MAX_SAFE_KCAL);
    });

    it("preserves custom macro mode, custom fiber, schedule, and dates on unedited replay", () => {
      const customPlan = {
        currentWeightKg: 85,
        targetWeightKg: 78,
        startDate: "2026-10-01",
        targetDate: "2027-01-20",
        priority: "high-protein" as const,
        activityLevel: "moderate" as const,
        macroMode: "custom" as const,
        estimatedMaintenanceKcal: 2700,
        dailyDeltaKcal: -400,
        weeklyRateKg: -0.36,
        plannedTargets: {
          kcal: 2300,
          protein: 180,
          fat: 70,
          carbs: 238,
          fiber: 45,
          dayBudgetSchedule: {
            mode: "higher-weekends" as const,
            dayOffsetsKcal: [-100, -100, -100, -100, -100, 250, 250] as [
              number,
              number,
              number,
              number,
              number,
              number,
              number,
            ],
          },
        },
        updatedAt: "2026-12-01T10:00:00.000Z",
      };

      const draft = buildOnboardingGoalDraft(customPlan, 79);
      assert.equal(draft.currentWeightKg, 79);

      const unedited = computeOnboardingTargetPreview(draft, TODAY, customPlan, false);
      assert.deepEqual(unedited.plan, customPlan);
      assert.equal(unedited.fiberTarget, 45);

      const edited = computeOnboardingTargetPreview(draft, TODAY, customPlan, true);
      assert.equal(edited.plan.targetDate, "2027-01-20");
      assert.equal(edited.plan.startDate, TODAY);
      assert.deepEqual(edited.plan.plannedTargets.dayBudgetSchedule, customPlan.plannedTargets.dayBudgetSchedule);
      assert.equal(edited.plan.plannedTargets.fiber, 45);

      // Reopening and changing macro style again keeps targetDate stable (no 3-month drift)
      const secondDraft = buildOnboardingGoalDraft(edited.plan, 79);
      const secondEdit = computeOnboardingTargetPreview(
        { ...secondDraft, priority: "balanced" },
        TODAY,
        edited.plan,
        true,
      );
      assert.equal(secondEdit.plan.targetDate, "2027-01-20");
      assert.equal(secondEdit.plan.startDate, TODAY);

      // Picking a new timeframe preset (+4w) clears preserved targetDate and matches fresh +4w plan kcal
      const presetDraft = { ...draft, horizonDays: 28, targetDate: undefined };
      const presetEdited = computeOnboardingTargetPreview(presetDraft, TODAY, customPlan, true);
      const freshPreset = computeOnboardingTargetPreview(
        {
          direction: "lose",
          currentWeightKg: 79,
          targetWeightKg: 78,
          horizonDays: 28,
          activityLevel: "moderate",
          priority: "high-protein",
        },
        TODAY,
      );
      assert.equal(presetEdited.plan.targetDate, freshPreset.plan.targetDate);
      assert.equal(presetEdited.plan.plannedTargets.kcal, freshPreset.plan.plannedTargets.kcal);
    });
  });

  describe("validateOnboardingWeights", () => {
    it("rejects empty, out-of-range, and contradictory target weights", () => {
      assert.equal(validateOnboardingWeights("maintain", "", "").valid, false);
      assert.equal(validateOnboardingWeights("maintain", "20", "").valid, false);
      assert.equal(validateOnboardingWeights("maintain", "350", "").valid, false);
      assert.equal(validateOnboardingWeights("maintain", "75", "").valid, true);

      const badLose = validateOnboardingWeights("lose", "82", "90");
      assert.equal(badLose.valid, false);
      assert.ok(badLose.targetError);

      const badGain = validateOnboardingWeights("gain", "70", "65");
      assert.equal(badGain.valid, false);
      assert.ok(badGain.targetError);

      assert.equal(validateOnboardingWeights("lose", "82", "76").valid, true);
      assert.equal(validateOnboardingWeights("gain", "68", "72").valid, true);
    });
  });
});
