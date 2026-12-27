import assert from "node:assert/strict";
import { describe, it } from "node:test";
import fc from "fast-check";
import { allocatePresetMacros, computeGoalPlan, resolveGoalPlanMacroMode } from "./goalPlanner";
import { shiftDateKey } from "./nutrition";
import {
  DailyTargetsSchema,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type GoalPlan,
  type WeightEntry,
} from "./schemas";
import { type DynamicTdeeEstimate } from "./tdee";
import {
  appendWeeklyCheckInRecord,
  buildUpdatedGoalPlanFromCheckIn,
  DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
  evaluateWeeklyCheckIn,
  getIsoWeekKey,
  getWeeklyCheckInNotificationSummary,
  IsoWeekKeySchema,
  WEEKLY_CHECK_IN_MAX_DELTA_KCAL,
  WEEKLY_CHECK_IN_MAX_HISTORY,
  WEEKLY_CHECK_IN_MAX_SAFE_KCAL,
  WEEKLY_CHECK_IN_MIN_SAFE_KCAL,
  WeeklyCheckInPreferencesSchema,
  type WeeklyCheckInPreferences,
  type WeeklyCheckInRecord,
} from "./weeklyCheckIn";

function makeFoodEntry(date: DateKey, kcal: number, status: "eaten" | "planned" = "eaten"): FoodEntry {
  return {
    id: `entry-${date}-${kcal}-${status}`,
    date,
    hour: 12,
    foodId: "food-1",
    name: "Meal",
    source: "custom",
    servingId: "srv-1",
    servingLabel: "100 g",
    servingGrams: 100,
    amount: 1,
    totalGrams: 100,
    kcal,
    protein: 30,
    fat: 10,
    carbs: 40,
    loggedAt: `${date}T12:00:00.000Z`,
    status,
  };
}

function makeWeightEntry(date: DateKey, weightKg: number): WeightEntry {
  return {
    id: `wt-${date}`,
    date,
    recordedAt: `${date}T07:00:00.000Z`,
    weightKg,
    source: "manual",
  };
}

function makeReadyTdee(
  overrides: Partial<Extract<DynamicTdeeEstimate, { status: "ready" }>> = {},
): DynamicTdeeEstimate {
  return {
    status: "ready",
    estimatedTdeeKcal: 2640,
    rawTdeeKcal: 2640,
    isClamped: false,
    confidence: "high",
    windowStartDate: "2026-12-07",
    windowEndDate: "2026-12-21",
    spanDays: 14,
    trackedFoodDays: 12,
    excludedPartialDays: 0,
    fastingDays: 0,
    weightPointsInWindow: 10,
    avgIntakeKcal: 2100,
    startTrendKg: 81.0,
    endTrendKg: 80.0,
    trendDeltaKg: -1.0,
    weeklyWeightChangeKg: -0.5,
    impliedDailyBalanceKcal: -550,
    deltaVsFormulaKcal: 90,
    suggestedTargetKcal: 2190,
    goalPaceWeeklyKg: -0.41,
    daysSinceLastWeighIn: 0,
    ...overrides,
  };
}

function makeRecentEntries(todayKey: DateKey, count: number, kcal = 2100): FoodEntry[] {
  const entries: FoodEntry[] = [];
  for (let i = 1; i <= count; i += 1) {
    entries.push(makeFoodEntry(shiftDateKey(todayKey, -i), kcal));
  }
  return entries;
}

function makeRecentWeights(todayKey: DateKey, count: number, startKg = 80): WeightEntry[] {
  const weights: WeightEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    weights.push(makeWeightEntry(shiftDateKey(todayKey, -i * 3), startKg + i * 0.1));
  }
  return weights;
}

function makeBaseGoalPlan(overrides: Partial<GoalPlan> = {}): GoalPlan {
  return {
    currentWeightKg: 80,
    targetWeightKg: 75,
    startDate: "2026-11-01",
    targetDate: "2027-02-01",
    priority: "high-protein",
    macroMode: "preset",
    activityLevel: "moderate",
    estimatedMaintenanceKcal: 2550,
    weeklyRateKg: -0.41,
    dailyDeltaKcal: -450,
    plannedTargets: { kcal: 2100, protein: 171, fat: 58, carbs: 224 },
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("getIsoWeekKey", () => {
  it("computes canonical ISO-8601 week keys including year boundaries", () => {
    assert.equal(getIsoWeekKey("2026-12-21"), "2026-W52"); // Monday
    assert.equal(getIsoWeekKey("2026-12-27"), "2026-W52"); // Sunday
    assert.equal(getIsoWeekKey("2026-12-28"), "2026-W53"); // Monday of W53 in 2026
    assert.equal(getIsoWeekKey("2024-12-30"), "2025-W01"); // Mon Dec 30 belongs to 2025-W01
    assert.equal(getIsoWeekKey("2025-01-01"), "2025-W01");
    assert.equal(getIsoWeekKey("2021-01-01"), "2020-W53"); // Fri Jan 1 belongs to 2020-W53
    assert.equal(getIsoWeekKey("2021-01-04"), "2021-W01");
  });
});

describe("WeeklyCheckInPreferencesSchema & history", () => {
  it("parses empty object with sensible defaults", () => {
    const parsed = WeeklyCheckInPreferencesSchema.parse({});
    assert.deepEqual(parsed, DEFAULT_WEEKLY_CHECK_IN_PREFERENCES);
  });

  it("caps rolling history at 12 weeks and deduplicates by weekKey", () => {
    let history: WeeklyCheckInRecord[] = [];
    for (let w = 1; w <= 15; w += 1) {
      const weekKey = `2026-W${String(w).padStart(2, "0")}`;
      history = appendWeeklyCheckInRecord(history, {
        weekKey,
        date: "2026-06-01",
        decision: "accepted",
        previousMaintenanceKcal: 2500,
        newMaintenanceKcal: 2550,
        previousTargets: { kcal: 2100, protein: 160, fat: 60, carbs: 230 },
        proposedTargets: { kcal: 2150, protein: 160, fat: 60, carbs: 243 },
        appliedTargets: { kcal: 2150, protein: 160, fat: 60, carbs: 243 },
        recordedAt: `2026-06-${String(w).padStart(2, "0")}T09:00:00.000Z`,
      });
    }
    assert.equal(history.length, WEEKLY_CHECK_IN_MAX_HISTORY);
    assert.equal(history[0]?.weekKey, "2026-W15");
    assert.equal(history[history.length - 1]?.weekKey, "2026-W04");

    // Replacing an existing weekKey keeps length at 12 and updates the record.
    history = appendWeeklyCheckInRecord(history, {
      ...history[0]!,
      decision: "kept",
    });
    assert.equal(history.length, WEEKLY_CHECK_IN_MAX_HISTORY);
    assert.equal(history[0]?.decision, "kept");
  });
});

describe("evaluateWeeklyCheckIn", () => {
  const monday: DateKey = "2026-12-21"; // ISO 2026-W52, Monday
  const wednesday: DateKey = "2026-12-23"; // ISO 2026-W52, Wednesday
  const sunday: DateKey = "2026-12-27"; // ISO 2026-W52, Sunday
  const nextMonday: DateKey = "2026-12-28"; // ISO 2026-W53, Monday

  it("matches the spec worked example (+90 kcal TDEE rise)", () => {
    const goalPlan = makeBaseGoalPlan();
    const res = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2640, weeklyWeightChangeKg: -0.45 }),
      entries: makeRecentEntries(monday, 7, 2120),
      weightEntries: makeRecentWeights(monday, 4, 80),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });

    assert.equal(res.status, "due");
    assert.equal(res.snapshot.weekKey, "2026-W52");
    assert.equal(res.snapshot.previousMaintenanceKcal, 2550);
    assert.equal(res.snapshot.newMaintenanceKcal, 2640);
    assert.equal(res.snapshot.maintenanceDeltaKcal, 90);
    assert.equal(res.snapshot.proposedTargets.kcal, 2190);
    assert.equal(res.snapshot.noChangeNeeded, false);
    assert.equal(res.snapshot.avgIntake7d, 2120);
    assert.equal(res.snapshot.weightTrendDelta7dKg, -0.45);
  });

  it("respects eligibility gates: disabled, no-goal-plan, already-completed, snoozed, before-checkin-day", () => {
    const goalPlan = makeBaseGoalPlan();
    const baseInput = {
      todayKey: wednesday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee(),
      entries: makeRecentEntries(wednesday, 6),
      weightEntries: makeRecentWeights(wednesday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    };

    // Disabled
    const disabled = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, enabled: false },
    });
    assert.deepEqual(disabled, { status: "not-due", reason: "disabled", weekKey: "2026-W52" });

    // No goal plan
    const noPlan = evaluateWeeklyCheckIn({ ...baseInput, goalPlan: undefined });
    assert.deepEqual(noPlan, { status: "not-due", reason: "no-goal-plan", weekKey: "2026-W52" });

    // Already completed this week
    const done = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, lastCheckInWeekKey: "2026-W52" },
    });
    assert.deepEqual(done, { status: "not-due", reason: "already-completed", weekKey: "2026-W52" });

    // Snoozed until tomorrow
    const snoozed = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, snoozedUntilDate: "2026-12-24" },
    });
    assert.deepEqual(snoozed, { status: "not-due", reason: "snoozed", weekKey: "2026-W52" });

    // Snooze expired today -> due
    const unsnoozed = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, snoozedUntilDate: wednesday },
    });
    assert.equal(unsnoozed.status, "due");

    // Before check-in day (configured Friday=5, today is Wednesday=3)
    const beforeDay = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, weekday: 5 },
    });
    assert.deepEqual(beforeDay, { status: "not-due", reason: "before-checkin-day", weekKey: "2026-W52" });

    // Configured Sunday=0 (ISO 7): Wednesday is before, Sunday is due
    const beforeSun = evaluateWeeklyCheckIn({
      ...baseInput,
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, weekday: 0 },
    });
    assert.deepEqual(beforeSun, { status: "not-due", reason: "before-checkin-day", weekKey: "2026-W52" });

    const onSun = evaluateWeeklyCheckIn({
      ...baseInput,
      todayKey: sunday,
      entries: makeRecentEntries(sunday, 6),
      weightEntries: makeRecentWeights(sunday, 3),
      preferences: { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, weekday: 0 },
    });
    assert.equal(onSun.status, "due");
  });

  it("honors a Sunday check-in snoozed to Monday across the ISO week boundary (M1)", () => {
    const goalPlan = makeBaseGoalPlan();
    const res = evaluateWeeklyCheckIn({
      todayKey: nextMonday, // ISO 2026-W53, Monday (weekday 1 < Sunday ISO 7)
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee(),
      entries: makeRecentEntries(nextMonday, 6),
      weightEntries: makeRecentWeights(nextMonday, 3),
      preferences: {
        ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
        weekday: 0, // Sunday
        snoozedUntilDate: nextMonday, // Snoozed on Sunday 2026-12-27 -> Monday 2026-12-28
      },
    });
    assert.equal(res.status, "due");
    assert.equal(res.snapshot.weekKey, "2026-W53");
  });

  it("excludes today's partial intake from both the 14d food count and 7d average (M3)", () => {
    const goalPlan = makeBaseGoalPlan();
    // Only 3 complete days before today + 1 partial breakfast today (500 kcal) -> still < 4 days!
    const threePrevPlusToday = [
      makeFoodEntry(monday, 500, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -1), 2100, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -2), 2100, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -3), 2100, "eaten"),
    ];
    const notEnough = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee(),
      entries: threePrevPlusToday,
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.deepEqual(notEnough, { status: "not-due", reason: "insufficient-data", weekKey: "2026-W52" });

    // With 4 complete prior days at 2200 kcal + today's 450 kcal breakfast, avgIntake7d must be 2200 (not dragged down).
    const fourPrevPlusToday = [
      makeFoodEntry(monday, 450, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -1), 2200, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -2), 2200, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -3), 2200, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -4), 2200, "eaten"),
    ];
    const due = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee(),
      entries: fourPrevPlusToday,
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(due.status, "due");
    assert.equal(due.snapshot.avgIntake7d, 2200);
  });

  it("requires data-backed Dynamic TDEE, >= 4 complete food days, and >= 2 weigh-ins in last 14 days", () => {
    const goalPlan = makeBaseGoalPlan();
    const baseInput = {
      todayKey: monday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee(),
      entries: makeRecentEntries(monday, 5),
      weightEntries: makeRecentWeights(monday, 2),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    };

    // Formula fallback / insufficient TDEE
    const notReady = evaluateWeeklyCheckIn({
      ...baseInput,
      dynamicTdee: {
        status: "insufficient-data",
        trackedFoodDays: 2,
        requiredFoodDays: 4,
        weightSpanDays: 3,
        requiredSpanDays: 7,
        weightReadingCount: 2,
        formulaBaselineKcal: 2550,
        reason: "need-food-days",
      },
    });
    assert.deepEqual(notReady, { status: "not-due", reason: "insufficient-data", weekKey: "2026-W52" });

    // Only 3 complete food days (1 is planned, 1 is partial)
    const entries = [
      makeFoodEntry(shiftDateKey(monday, -1), 2000, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -2), 2000, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -3), 2000, "eaten"),
      makeFoodEntry(shiftDateKey(monday, -4), 2000, "planned"),
      makeFoodEntry(shiftDateKey(monday, -5), 2000, "eaten"),
    ];
    const tooFewFood = evaluateWeeklyCheckIn({
      ...baseInput,
      entries,
      dayFlags: { [shiftDateKey(monday, -5)]: "partial" },
    });
    assert.deepEqual(tooFewFood, { status: "not-due", reason: "insufficient-data", weekKey: "2026-W52" });

    // Only 1 weigh-in in last 14 days (other weigh-in is 20 days old)
    const tooFewWeights = evaluateWeeklyCheckIn({
      ...baseInput,
      weightEntries: [makeWeightEntry(monday, 80), makeWeightEntry(shiftDateKey(monday, -20), 81)],
    });
    assert.deepEqual(tooFewWeights, { status: "not-due", reason: "insufficient-data", weekKey: "2026-W52" });
  });

  it("clamps raw target to safety bounds first, then caps weekly delta to ±150 kcal (M7)", () => {
    const goalPlan = makeBaseGoalPlan({ dailyDeltaKcal: -450 });
    const baseInput = {
      todayKey: monday,
      goalPlan,
      currentTargets: { kcal: 2100, protein: 170, fat: 60, carbs: 220 },
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    };

    // Huge upward jump: raw = 3200 - 450 = 2750 (+650) -> capped at +150 = 2250
    const cappedUp = evaluateWeeklyCheckIn({
      ...baseInput,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 3200 }),
    });
    assert.equal(cappedUp.status, "due");
    assert.equal(cappedUp.snapshot.proposedTargets.kcal, 2250);

    // Huge downward drop: raw = 1900 - 450 = 1450 (-650) -> capped at -150 = 1950
    const cappedDown = evaluateWeeklyCheckIn({
      ...baseInput,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 1900 }),
    });
    assert.equal(cappedDown.status, "due");
    assert.equal(cappedDown.snapshot.proposedTargets.kcal, 1950);

    // Near 1200 floor: current 1260, raw 1000 -> clamped to 1200 -> delta -60 (within ±150) -> 1200
    const floored = evaluateWeeklyCheckIn({
      ...baseInput,
      currentTargets: { kcal: 1260, protein: 110, fat: 40, carbs: 115 },
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 1450 }),
    });
    assert.equal(floored.status, "due");
    assert.equal(floored.snapshot.proposedTargets.kcal, WEEKLY_CHECK_IN_MIN_SAFE_KCAL);

    // Out-of-range manual custom target below 1200 (900 kcal): moves gradually by +150 -> 1050, not +300 -> 1200
    const gradualUp = evaluateWeeklyCheckIn({
      ...baseInput,
      goalPlan: makeBaseGoalPlan({ macroMode: "custom", dailyDeltaKcal: -450 }),
      currentTargets: { kcal: 900, protein: 100, fat: 30, carbs: 60 },
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2000 }), // raw = 1550 -> bounded 1550 -> capped +150 = 1050
    });
    assert.equal(gradualUp.status, "due");
    assert.equal(gradualUp.snapshot.proposedTargets.kcal, 1050);
  });

  it("sets noChangeNeeded when |proposedKcal - currentTargets.kcal| < 25", () => {
    const goalPlan = makeBaseGoalPlan({ dailyDeltaKcal: -450 });
    const currentTargets: DailyTargets = { kcal: 2100, protein: 171, fat: 58, carbs: 224 };
    const res = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan,
      currentTargets,
      // rawTarget = 2570 - 450 = 2120 (+20 < 25)
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2570 }),
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });

    assert.equal(res.status, "due");
    assert.equal(res.snapshot.noChangeNeeded, true);
    assert.deepEqual(res.snapshot.proposedTargets, currentTargets);
  });

  it("preserves percent and custom macro modes including mismatched custom macros delta (M2)", () => {
    // Percent mode
    const percentPlan = computeGoalPlan({
      currentWeightKg: 80,
      targetWeightKg: 75,
      targetDate: "2027-02-01",
      todayKey: monday,
      priority: "balanced",
      macroMode: "percent",
      macroPercents: { protein: 30, fat: 30, carbs: 40 },
    });
    const pctRes = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: percentPlan,
      currentTargets: percentPlan.plannedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: percentPlan.estimatedMaintenanceKcal + 100 }),
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(pctRes.status, "due");
    assert.equal(pctRes.snapshot.proposedTargets.kcal, percentPlan.plannedTargets.kcal + 100);
    assert.equal(
      pctRes.snapshot.proposedTargets.protein,
      Math.round((pctRes.snapshot.proposedTargets.kcal * 30) / 100 / 4),
    );

    // Custom mode with mismatched custom macros (2000 kcal, P150/F60/C150 -> macro sum = 1740 kcal)
    // Adjusting by -50 kcal should change carbs by -12.5g (-> 138g), NOT recompute from 1950 kcal!
    const mismatchedTargets: DailyTargets = { kcal: 2000, protein: 150, fat: 60, carbs: 150 };
    const mismatchedPlan = makeBaseGoalPlan({
      macroMode: "custom",
      plannedTargets: mismatchedTargets,
      dailyDeltaKcal: -450,
    });
    const minus50 = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: mismatchedPlan,
      currentTargets: mismatchedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2400 }), // raw = 1950 (-50)
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(minus50.status, "due");
    assert.deepEqual(minus50.snapshot.proposedTargets, { kcal: 1950, protein: 150, fat: 60, carbs: 138 });

    const plus50 = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: mismatchedPlan,
      currentTargets: mismatchedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2500 }), // raw = 2050 (+50)
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(plus50.status, "due");
    assert.deepEqual(plus50.snapshot.proposedTargets, { kcal: 2050, protein: 150, fat: 60, carbs: 163 });

    // Custom mode low-carb floor fallback: carbs would drop below 20g -> proportional scaling
    const lowCarbCustom: DailyTargets = { kcal: 1600, protein: 220, fat: 70, carbs: 23 };
    const lowCarbPlan = makeBaseGoalPlan({
      macroMode: "custom",
      plannedTargets: lowCarbCustom,
      dailyDeltaKcal: -500,
    });
    const lowCarbRes = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: lowCarbPlan,
      currentTargets: lowCarbCustom,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 1950 }), // raw = 1450 (-150)
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(lowCarbRes.status, "due");
    assert.equal(lowCarbRes.snapshot.proposedTargets.kcal, 1450);
    assert.ok(lowCarbRes.snapshot.proposedTargets.protein < lowCarbCustom.protein);
    assert.ok(lowCarbRes.snapshot.proposedTargets.carbs >= 0);
  });

  it("persists resolved macroMode in buildUpdatedGoalPlanFromCheckIn so legacy preset plans never turn into custom (M6)", () => {
    const presetTargets = allocatePresetMacros(2100, 80, 75, "high-protein");
    // Legacy GoalPlan without explicit macroMode field
    const legacyPresetPlan: GoalPlan = {
      currentWeightKg: 80,
      targetWeightKg: 75,
      startDate: "2026-11-01",
      targetDate: "2027-02-01",
      priority: "high-protein",
      activityLevel: "moderate",
      estimatedMaintenanceKcal: 2550,
      weeklyRateKg: -0.41,
      dailyDeltaKcal: -450,
      plannedTargets: presetTargets,
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    assert.equal(resolveGoalPlanMacroMode(legacyPresetPlan, presetTargets), "preset");

    // Large TDEE jump (+400) gets capped to +150 (2250 kcal != 2950 - 450 = 2500)
    const evalRes = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: legacyPresetPlan,
      currentTargets: presetTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2950 }),
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(evalRes.status, "due");
    assert.equal(evalRes.snapshot.proposedTargets.kcal, 2250);

    const updated = buildUpdatedGoalPlanFromCheckIn(legacyPresetPlan, evalRes.snapshot, "2026-12-21T09:00:00.000Z");
    assert.equal(updated.macroMode, "preset");
    assert.equal(resolveGoalPlanMacroMode(updated, updated.plannedTargets), "preset");
  });

  it("builds updated GoalPlan and notification summary cleanly", () => {
    const goalPlan = makeBaseGoalPlan();
    const evalRes = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan,
      currentTargets: goalPlan.plannedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2640 }),
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(evalRes.status, "due");

    const updated = buildUpdatedGoalPlanFromCheckIn(goalPlan, evalRes.snapshot, "2026-12-21T09:00:00.000Z");
    assert.equal(updated.estimatedMaintenanceKcal, 2640);
    assert.deepEqual(updated.plannedTargets, evalRes.snapshot.proposedTargets);
    assert.equal(updated.dailyDeltaKcal, goalPlan.dailyDeltaKcal);
    assert.equal(updated.updatedAt, "2026-12-21T09:00:00.000Z");

    const notif = getWeeklyCheckInNotificationSummary(evalRes, DEFAULT_WEEKLY_CHECK_IN_PREFERENCES);
    assert.equal(notif.shouldNotify, true);
    assert.equal(notif.weekKey, "2026-W52");
    assert.equal(notif.notifyHour, 9);
    assert.match(notif.body, /\+90 kcal\/day/);

    const mutedPrefs: WeeklyCheckInPreferences = { ...DEFAULT_WEEKLY_CHECK_IN_PREFERENCES, notifyEnabled: false };
    assert.equal(getWeeklyCheckInNotificationSummary(evalRes, mutedPrefs).shouldNotify, false);
  });

  it("preserves explicit fiber target on proposedTargets across preset, percent, and custom modes", () => {
    for (const mode of ["preset", "percent", "custom"] as const) {
      const currentTargets: DailyTargets = { kcal: 2100, protein: 171, fat: 58, carbs: 224, fiber: 42 };
      const goalPlan = makeBaseGoalPlan({
        macroMode: mode,
        ...(mode === "percent" ? { macroPercents: { protein: 30, fat: 30, carbs: 40 } } : {}),
        plannedTargets: currentTargets,
      });
      const res = evaluateWeeklyCheckIn({
        todayKey: monday,
        goalPlan,
        currentTargets,
        dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2640 }),
        entries: makeRecentEntries(monday, 6),
        weightEntries: makeRecentWeights(monday, 3),
        preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
      });
      assert.equal(res.status, "due");
      assert.equal(res.snapshot.proposedTargets.kcal, 2190);
      assert.equal(res.snapshot.proposedTargets.fiber, 42);
    }

    // When fiber is not explicitly set, proposedTargets leaves fiber undefined so auto-default applies
    const autoPlan = makeBaseGoalPlan();
    const autoRes = evaluateWeeklyCheckIn({
      todayKey: monday,
      goalPlan: autoPlan,
      currentTargets: autoPlan.plannedTargets,
      dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: 2640 }),
      entries: makeRecentEntries(monday, 6),
      weightEntries: makeRecentWeights(monday, 3),
      preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
    });
    assert.equal(autoRes.status, "due");
    assert.equal(autoRes.snapshot.proposedTargets.fiber, undefined);
  });
});

describe("weeklyCheckIn property invariants", () => {
  it("getIsoWeekKey always produces valid ISO week keys across 10 years of dates", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3650 }), (offset) => {
        const key = shiftDateKey("2020-01-01", offset);
        const weekKey = getIsoWeekKey(key);
        assert.equal(IsoWeekKeySchema.safeParse(weekKey).success, true);
      }),
      { numRuns: 200 },
    );
  });

  it("evaluateWeeklyCheckIn always respects ±150 kcal cap across 800..6000 kcal, 1200..5000 bounds when in-range, and DailyTargetsSchema", () => {
    const monday: DateKey = "2026-12-21";
    const entries = makeRecentEntries(monday, 7, 2000);
    const weights = makeRecentWeights(monday, 4, 80);

    fc.assert(
      fc.property(
        fc.integer({ min: 800, max: 6000 }),
        fc.integer({ min: 1000, max: 6000 }),
        fc.integer({ min: -1000, max: 1000 }),
        fc.constantFrom("preset" as const, "percent" as const, "custom" as const),
        (currentKcal, tdeeKcal, dailyDeltaKcal, macroMode) => {
          const currentTargets: DailyTargets = {
            kcal: currentKcal,
            protein: Math.round((currentKcal * 0.3) / 4),
            fat: Math.round((currentKcal * 0.25) / 9),
            carbs: Math.round((currentKcal * 0.45) / 4),
          };
          const goalPlan = makeBaseGoalPlan({
            macroMode,
            ...(macroMode === "percent" ? { macroPercents: { protein: 30, fat: 25, carbs: 45 } } : {}),
            dailyDeltaKcal,
            plannedTargets: currentTargets,
          });
          const res = evaluateWeeklyCheckIn({
            todayKey: monday,
            goalPlan,
            currentTargets,
            dynamicTdee: makeReadyTdee({ estimatedTdeeKcal: tdeeKcal }),
            entries,
            weightEntries: weights,
            preferences: DEFAULT_WEEKLY_CHECK_IN_PREFERENCES,
          });
          assert.equal(res.status, "due");
          const proposed = res.snapshot.proposedTargets;
          assert.equal(DailyTargetsSchema.safeParse(proposed).success, true);
          assert.ok(Math.abs(proposed.kcal - currentKcal) <= WEEKLY_CHECK_IN_MAX_DELTA_KCAL);
          if (currentKcal >= WEEKLY_CHECK_IN_MIN_SAFE_KCAL && currentKcal <= WEEKLY_CHECK_IN_MAX_SAFE_KCAL) {
            assert.ok(proposed.kcal >= WEEKLY_CHECK_IN_MIN_SAFE_KCAL);
            assert.ok(proposed.kcal <= WEEKLY_CHECK_IN_MAX_SAFE_KCAL);
          }
          if (res.snapshot.noChangeNeeded) {
            assert.deepEqual(proposed, currentTargets);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
