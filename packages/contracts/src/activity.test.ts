import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as fc from "fast-check";
import {
  ACTIVITY_ACTIVE_KCAL_CUTOFFS,
  ACTIVITY_STEPS_CUTOFFS,
  activityLevelFromActiveKcal,
  activityLevelFromSteps,
  calibrateActivityLevel,
  computeActivityWindowSummary,
  higherActivityLevel,
  type ActivityWindowDays,
} from "./activity";
import { shiftDateKey } from "./nutrition";
import { DailyActivityEntrySchema, type ActivityLevel, type DailyActivityEntry, type DateKey } from "./schemas";

const TODAY: DateKey = "2026-12-27";

const LEVEL_RANK: Readonly<Record<ActivityLevel, number>> = {
  sedentary: 0,
  light: 1,
  moderate: 2,
  active: 3,
};

function makeEntries(
  todayKey: DateKey,
  count: number,
  values: { steps?: number; activeKcal?: number; source?: DailyActivityEntry["source"] },
  startOffset = -1,
): DailyActivityEntry[] {
  const result: DailyActivityEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    result.push({
      date: shiftDateKey(todayKey, startOffset - i),
      ...(values.steps !== undefined ? { steps: values.steps } : {}),
      ...(values.activeKcal !== undefined ? { activeKcal: values.activeKcal } : {}),
      source: values.source ?? "health-connect",
    });
  }
  return result;
}

describe("DailyActivityEntrySchema", () => {
  it("accepts valid Health Connect and Apple Health entries", () => {
    const parsed = DailyActivityEntrySchema.parse({
      date: "2026-12-26",
      steps: 8420,
      activeKcal: 465.5,
      source: "health-connect",
    });
    assert.equal(parsed.steps, 8420);
    assert.equal(parsed.activeKcal, 465.5);

    const stepsOnly = DailyActivityEntrySchema.parse({
      date: "2026-12-26",
      steps: 5000,
      source: "apple-health",
    });
    assert.equal(stepsOnly.activeKcal, undefined);
  });

  it("rejects out-of-range or invalid fields", () => {
    assert.throws(() =>
      DailyActivityEntrySchema.parse({
        date: "2026-12-26",
        steps: -1,
        source: "health-connect",
      }),
    );
    assert.throws(() =>
      DailyActivityEntrySchema.parse({
        date: "2026-12-26",
        steps: 250_001,
        source: "health-connect",
      }),
    );
    assert.throws(() =>
      DailyActivityEntrySchema.parse({
        date: "2026-12-26",
        steps: 1234.5,
        source: "health-connect",
      }),
    );
    assert.throws(() =>
      DailyActivityEntrySchema.parse({
        date: "2026-12-26",
        activeKcal: 15_001,
        source: "apple-health",
      }),
    );
    assert.throws(() =>
      DailyActivityEntrySchema.parse({
        date: "2026-12-26",
        steps: 4000,
        source: "manual",
      }),
    );
  });
});

describe("activity level cutoffs & comparison", () => {
  it("maps step averages at exact cutoff boundaries", () => {
    assert.equal(activityLevelFromSteps(0), "sedentary");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.light - 1), "sedentary");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.light), "light");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.moderate - 1), "light");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.moderate), "moderate");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.active - 1), "moderate");
    assert.equal(activityLevelFromSteps(ACTIVITY_STEPS_CUTOFFS.active), "active");
    assert.equal(activityLevelFromSteps(Number.NaN), "sedentary");
  });

  it("maps active kcal averages at exact cutoff boundaries", () => {
    assert.equal(activityLevelFromActiveKcal(0), "sedentary");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.light - 1), "sedentary");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.light), "light");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.moderate - 1), "light");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.moderate), "moderate");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.active - 1), "moderate");
    assert.equal(activityLevelFromActiveKcal(ACTIVITY_ACTIVE_KCAL_CUTOFFS.active), "active");
    assert.equal(activityLevelFromActiveKcal(Number.NaN), "sedentary");
  });

  it("picks the higher activity level", () => {
    assert.equal(higherActivityLevel("sedentary", "light"), "light");
    assert.equal(higherActivityLevel("moderate", "light"), "moderate");
    assert.equal(higherActivityLevel("light", "active"), "active");
    assert.equal(higherActivityLevel("moderate", "moderate"), "moderate");
  });
});

describe("calibrateActivityLevel", () => {
  it("matches spec 0106 worked example 1 (6920 steps + 410 active kcal -> light)", () => {
    const entries = makeEntries(TODAY, 12, { steps: 6920, activeKcal: 410, source: "health-connect" });
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    assert.equal(result.suggestedLevel, "light");
    assert.equal(result.windowDays, 14);
    assert.deepEqual(result.steps, { average: 6920, recordedDays: 12, level: "light" });
    assert.deepEqual(result.activeKcal, { average: 410, recordedDays: 12, level: "light" });
    assert.equal(result.source, "health-connect");
  });

  it("matches spec 0106 worked example 2 (6100 steps + 580 active kcal -> moderate)", () => {
    const entries = makeEntries(TODAY, 12, { steps: 6100, activeKcal: 580, source: "apple-health" });
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    assert.equal(result.suggestedLevel, "moderate");
    assert.equal(result.windowDays, 14);
    assert.deepEqual(result.steps, { average: 6100, recordedDays: 12, level: "light" });
    assert.deepEqual(result.activeKcal, { average: 580, recordedDays: 12, level: "moderate" });
    assert.equal(result.source, "apple-health");
  });

  it("returns null when fewer than 5 recorded days exist in the 14-day window", () => {
    const fourDaysPlusToday: DailyActivityEntry[] = [
      ...makeEntries(TODAY, 4, { steps: 9500, activeKcal: 600 }),
      { date: TODAY, steps: 15000, activeKcal: 900, source: "health-connect" },
      // Older than 14 days
      { date: shiftDateKey(TODAY, -15), steps: 11000, activeKcal: 700, source: "health-connect" },
    ];
    assert.equal(calibrateActivityLevel(fourDaysPlusToday, TODAY), null);
  });

  it("excludes today's in-progress totals and zero-value days", () => {
    const entries: DailyActivityEntry[] = [
      ...makeEntries(TODAY, 5, { steps: 4000, activeKcal: 200 }),
      { date: shiftDateKey(TODAY, -6), steps: 0, activeKcal: 0, source: "health-connect" },
      { date: TODAY, steps: 25000, activeKcal: 1200, source: "health-connect" },
    ];
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    assert.equal(result.suggestedLevel, "sedentary");
    assert.deepEqual(result.steps, { average: 4000, recordedDays: 5, level: "sedentary" });
    assert.deepEqual(result.activeKcal, { average: 200, recordedDays: 5, level: "sedentary" });
  });

  it("falls back to steps-only when active kcal is missing or below threshold", () => {
    const entries: DailyActivityEntry[] = [
      ...makeEntries(TODAY, 6, { steps: 8500 }),
      { date: shiftDateKey(TODAY, -1), steps: 8500, activeKcal: 900, source: "health-connect" },
    ];
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    assert.equal(result.suggestedLevel, "moderate");
    assert.deepEqual(result.steps, { average: 8500, recordedDays: 6, level: "moderate" });
    assert.equal(result.activeKcal, undefined);
  });

  it("falls back to active-kcal-only when steps are missing or below threshold", () => {
    const entries = makeEntries(TODAY, 5, { activeKcal: 780, source: "apple-health" });
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    assert.equal(result.suggestedLevel, "active");
    assert.equal(result.steps, undefined);
    assert.deepEqual(result.activeKcal, { average: 780, recordedDays: 5, level: "active" });
    assert.equal(result.source, "apple-health");
  });

  it("deduplicates entries by date with latest winning and uses the most recent entry's source", () => {
    const entries: DailyActivityEntry[] = [
      ...makeEntries(TODAY, 5, { steps: 3000, source: "health-connect" }, -2),
      // Duplicate for -2 overrides 3000 with 13000
      { date: shiftDateKey(TODAY, -2), steps: 13000, source: "health-connect" },
      // Most recent day (-1) is from apple-health
      { date: shiftDateKey(TODAY, -1), steps: 10000, source: "apple-health" },
    ];
    const result = calibrateActivityLevel(entries, TODAY);

    assert.ok(result);
    // Days: -6,-5,-4,-3 = 3000*4 = 12000; -2 = 13000; -1 = 10000 => 35000 / 6 = 5833.33 -> 5833
    assert.equal(result.steps?.average, 5833);
    assert.equal(result.steps?.recordedDays, 6);
    assert.equal(result.suggestedLevel, "light");
    assert.equal(result.source, "apple-health");
  });
});

describe("computeActivityWindowSummary", () => {
  it("builds 7D, 30D, and 90D series covering windowDays + today and excludes today from averages", () => {
    const windows: ActivityWindowDays[] = [7, 30, 90];
    const entries: DailyActivityEntry[] = [
      { date: shiftDateKey(TODAY, -1), steps: 10000, activeKcal: 600, source: "health-connect" },
      { date: shiftDateKey(TODAY, -2), steps: 6000, activeKcal: 400, source: "health-connect" },
      { date: shiftDateKey(TODAY, -3), steps: 0, activeKcal: 0, source: "health-connect" },
      { date: TODAY, steps: 2500, activeKcal: 150, source: "health-connect" },
    ];

    for (const windowDays of windows) {
      const summary = computeActivityWindowSummary(entries, TODAY, windowDays);
      assert.equal(summary.windowDays, windowDays);
      assert.equal(summary.points.length, windowDays + 1);
      assert.equal(summary.points[0]?.date, shiftDateKey(TODAY, -windowDays));
      assert.equal(summary.points[windowDays]?.date, TODAY);
      assert.equal(summary.points[windowDays]?.isToday, true);
      assert.equal(summary.points.filter((p) => p.isToday).length, 1);

      assert.equal(summary.avgSteps, 8000);
      assert.equal(summary.stepsRecordedDays, 2);
      assert.equal(summary.avgActiveKcal, 500);
      assert.equal(summary.activeKcalRecordedDays, 2);
      assert.equal(summary.todaySteps, 2500);
      assert.equal(summary.todayActiveKcal, 150);
      assert.equal(summary.hasAnySteps, true);
      assert.equal(summary.hasAnyActiveKcal, true);
    }
  });

  it("handles today-only data with null averages and positive hasAny flags", () => {
    const entries: DailyActivityEntry[] = [{ date: TODAY, steps: 4200, source: "apple-health" }];
    const summary = computeActivityWindowSummary(entries, TODAY, 7);

    assert.equal(summary.avgSteps, null);
    assert.equal(summary.stepsRecordedDays, 0);
    assert.equal(summary.avgActiveKcal, null);
    assert.equal(summary.activeKcalRecordedDays, 0);
    assert.equal(summary.todaySteps, 4200);
    assert.equal(summary.todayActiveKcal, null);
    assert.equal(summary.hasAnySteps, true);
    assert.equal(summary.hasAnyActiveKcal, false);
  });

  it("handles empty entries cleanly", () => {
    const summary = computeActivityWindowSummary([], TODAY, 30);
    assert.equal(summary.points.length, 31);
    assert.equal(summary.avgSteps, null);
    assert.equal(summary.avgActiveKcal, null);
    assert.equal(summary.todaySteps, null);
    assert.equal(summary.todayActiveKcal, null);
    assert.equal(summary.hasAnySteps, false);
    assert.equal(summary.hasAnyActiveKcal, false);
  });
});

describe("activity calibration property invariants", () => {
  const activityLevelArb = fc.constantFrom<ActivityLevel>("sedentary", "light", "moderate", "active");
  const windowDaysArb = fc.constantFrom<ActivityWindowDays>(7, 30, 90);

  it("cutoffs are monotonically non-decreasing", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 100_000 }), (a, b) => {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        assert.ok(LEVEL_RANK[activityLevelFromSteps(lo)] <= LEVEL_RANK[activityLevelFromSteps(hi)]);
        assert.ok(LEVEL_RANK[activityLevelFromActiveKcal(lo)] <= LEVEL_RANK[activityLevelFromActiveKcal(hi)]);
      }),
    );
  });

  it("higherActivityLevel is symmetric, idempotent, and dominates both inputs", () => {
    fc.assert(
      fc.property(activityLevelArb, activityLevelArb, (a, b) => {
        assert.equal(higherActivityLevel(a, b), higherActivityLevel(b, a));
        assert.equal(higherActivityLevel(a, a), a);
        const hi = higherActivityLevel(a, b);
        assert.ok(LEVEL_RANK[hi] >= LEVEL_RANK[a]);
        assert.ok(LEVEL_RANK[hi] >= LEVEL_RANK[b]);
      }),
    );
  });

  it("calibrateActivityLevel outputs are bounded and never lower than any available metric tier", () => {
    const entryArb = fc.record({
      offset: fc.integer({ min: -20, max: 2 }),
      steps: fc.option(fc.integer({ min: 0, max: 40_000 }), { nil: undefined }),
      activeKcal: fc.option(fc.integer({ min: 0, max: 3_000 }), { nil: undefined }),
      source: fc.constantFrom<DailyActivityEntry["source"]>("health-connect", "apple-health"),
    });

    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 30 }), (rawEntries) => {
        const entries: DailyActivityEntry[] = rawEntries.map((r) => ({
          date: shiftDateKey(TODAY, r.offset),
          ...(r.steps !== undefined ? { steps: r.steps } : {}),
          ...(r.activeKcal !== undefined ? { activeKcal: r.activeKcal } : {}),
          source: r.source,
        }));

        const result = calibrateActivityLevel(entries, TODAY);
        if (result === null) return;

        assert.equal(result.windowDays, 14);
        assert.ok(result.steps !== undefined || result.activeKcal !== undefined);
        if (result.steps) {
          assert.ok(result.steps.recordedDays >= 5 && result.steps.recordedDays <= 14);
          assert.ok(result.steps.average > 0);
          assert.ok(LEVEL_RANK[result.suggestedLevel] >= LEVEL_RANK[result.steps.level]);
        }
        if (result.activeKcal) {
          assert.ok(result.activeKcal.recordedDays >= 5 && result.activeKcal.recordedDays <= 14);
          assert.ok(result.activeKcal.average > 0);
          assert.ok(LEVEL_RANK[result.suggestedLevel] >= LEVEL_RANK[result.activeKcal.level]);
        }
      }),
    );
  });

  it("computeActivityWindowSummary preserves window length, today marker, and average nullability", () => {
    const entryArb = fc.record({
      offset: fc.integer({ min: -100, max: 2 }),
      steps: fc.option(fc.integer({ min: 0, max: 30_000 }), { nil: undefined }),
      activeKcal: fc.option(fc.integer({ min: 0, max: 2_500 }), { nil: undefined }),
      source: fc.constantFrom<DailyActivityEntry["source"]>("health-connect", "apple-health"),
    });

    fc.assert(
      fc.property(windowDaysArb, fc.array(entryArb, { maxLength: 40 }), (windowDays, rawEntries) => {
        const entries: DailyActivityEntry[] = rawEntries.map((r) => ({
          date: shiftDateKey(TODAY, r.offset),
          ...(r.steps !== undefined ? { steps: r.steps } : {}),
          ...(r.activeKcal !== undefined ? { activeKcal: r.activeKcal } : {}),
          source: r.source,
        }));

        const summary = computeActivityWindowSummary(entries, TODAY, windowDays);
        assert.equal(summary.points.length, windowDays + 1);
        assert.equal(summary.points[windowDays]?.isToday, true);
        assert.ok(summary.stepsRecordedDays >= 0 && summary.stepsRecordedDays <= windowDays);
        assert.ok(summary.activeKcalRecordedDays >= 0 && summary.activeKcalRecordedDays <= windowDays);
        assert.equal(summary.avgSteps === null, summary.stepsRecordedDays === 0);
        assert.equal(summary.avgActiveKcal === null, summary.activeKcalRecordedDays === 0);
      }),
    );
  });
});
