import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import {
  balanceCustomOffsets,
  buildDayBudgetSchedule,
  getTargetsForDate,
  getWeeklyTargetBreakdown,
  weekdayIndexFromDateKey,
} from "./dayBudgets";
import { shiftDateKey } from "./nutrition";
import { WeekdayOffsetsKcalSchema, type DailyTargets, type DateKey } from "./schemas";

// 2026-12-14 is a Monday.
const MONDAY: DateKey = "2026-12-14";

function weekDates(startMonday: DateKey): DateKey[] {
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(startMonday, i));
}

describe("dayBudgets", () => {
  test("weekdayIndexFromDateKey maps Monday=0 through Sunday=6", () => {
    assert.equal(weekdayIndexFromDateKey("2026-12-14"), 0); // Mon
    assert.equal(weekdayIndexFromDateKey("2026-12-15"), 1); // Tue
    assert.equal(weekdayIndexFromDateKey("2026-12-16"), 2); // Wed
    assert.equal(weekdayIndexFromDateKey("2026-12-17"), 3); // Thu
    assert.equal(weekdayIndexFromDateKey("2026-12-18"), 4); // Fri
    assert.equal(weekdayIndexFromDateKey("2026-12-19"), 5); // Sat
    assert.equal(weekdayIndexFromDateKey("2026-12-20"), 6); // Sun
  });

  test("matches spec worked example for higher-weekends (2100 kcal, 160P, 70F, 208C)", () => {
    const base: DailyTargets = { kcal: 2100, protein: 160, fat: 70, carbs: 208 };
    const schedule = buildDayBudgetSchedule("higher-weekends", base);

    assert.equal(schedule.mode, "higher-weekends");
    assert.deepEqual(schedule.dayOffsetsKcal, [-189, -189, -189, -189, 252, 252, 252]);

    const dates = weekDates(MONDAY);
    const resolved = dates.map((d) => getTargetsForDate(d, base, schedule));

    // Mon–Thu
    for (let i = 0; i < 4; i += 1) {
      assert.deepEqual(resolved[i], { kcal: 1911, protein: 160, fat: 61, carbs: 181 });
    }
    // Fri–Sun
    for (let i = 4; i < 7; i += 1) {
      assert.deepEqual(resolved[i], { kcal: 2352, protein: 160, fat: 82, carbs: 244 });
    }

    const weeklySum = resolved.reduce((acc, t) => acc + t.kcal, 0);
    assert.equal(weeklySum, 14700);
  });

  test("even mode and omitted schedule return base targets unchanged", () => {
    const base: DailyTargets = { kcal: 2200, protein: 160, fat: 70, carbs: 230 };
    for (const date of weekDates(MONDAY)) {
      assert.deepEqual(getTargetsForDate(date, base), base);
      assert.deepEqual(getTargetsForDate(date, base, { mode: "even" }), base);
    }
  });

  test("getTargetsForDate reads embedded baseTargets.dayBudgetSchedule when schedule arg omitted", () => {
    const base: DailyTargets = {
      kcal: 2100,
      protein: 160,
      fat: 70,
      carbs: 208,
      dayBudgetSchedule: { mode: "higher-weekends" },
    };
    const mon = getTargetsForDate("2026-12-14", base);
    const sat = getTargetsForDate("2026-12-19", base);
    assert.equal(mon.kcal, 1911);
    assert.equal(sat.kcal, 2352);
    assert.equal(mon.protein, 160);
    assert.equal(sat.protein, 160);
  });

  test("preserves explicit baseTargets.fiber across even, higher-weekends, and custom schedules", () => {
    const baseWithFiber: DailyTargets = {
      kcal: 2100,
      protein: 160,
      fat: 70,
      carbs: 208,
      fiber: 38,
      dayBudgetSchedule: { mode: "higher-weekends" },
    };
    assert.equal(getTargetsForDate("2026-12-14", baseWithFiber).fiber, 38);
    assert.equal(getTargetsForDate("2026-12-19", baseWithFiber).fiber, 38);
    assert.equal(getTargetsForDate("2026-12-14", baseWithFiber, { mode: "even" }).fiber, 38);

    const breakdown = getWeeklyTargetBreakdown(baseWithFiber);
    for (const day of breakdown.days) {
      assert.equal(day.targets.fiber, 38);
    }

    const baseWithoutFiber: DailyTargets = { kcal: 2100, protein: 160, fat: 70, carbs: 208 };
    assert.equal(getTargetsForDate("2026-12-14", baseWithoutFiber, { mode: "higher-weekends" }).fiber, undefined);
  });

  test("balanceCustomOffsets preserves locked weekday and maintains zero sum", () => {
    const offsets = balanceCustomOffsets(2000, [0, 0, 0, 0, 0, 300, 0], 5);
    assert.equal(offsets[5], 300);
    assert.equal(
      offsets.reduce((acc, v) => acc + v, 0),
      0,
    );
    // Other 6 days each absorb -50 kcal
    assert.deepEqual(offsets, [-50, -50, -50, -50, -50, 300, -50]);
  });

  test("getWeeklyTargetBreakdown returns 7 days with exact weeklyKcalTotal", () => {
    const base: DailyTargets = { kcal: 2055, protein: 155, fat: 68, carbs: 205 };
    const breakdown = getWeeklyTargetBreakdown(base, { mode: "higher-weekends" });
    assert.equal(breakdown.days.length, 7);
    assert.equal(breakdown.weeklyKcalTotal, 7 * 2055);
    assert.equal(
      breakdown.days.reduce((acc, d) => acc + d.targets.kcal, 0),
      7 * 2055,
    );
  });

  test("clamps 1200 kcal base higher-weekends at safe 1200 kcal floor with exact weekly sum", () => {
    const base: DailyTargets = { kcal: 1200, protein: 110, fat: 40, carbs: 100 };
    const schedule = buildDayBudgetSchedule("higher-weekends", base);
    const resolved = weekDates(MONDAY).map((d) => getTargetsForDate(d, base, schedule));
    for (const day of resolved) {
      assert.ok(day.kcal >= 1200);
      assert.equal(day.protein, 110);
    }
    assert.equal(
      resolved.reduce((acc, d) => acc + d.kcal, 0),
      7 * 1200,
    );
  });

  test("macro floor clamping spills remaining calorie cut to the other macro", () => {
    // Low fat base (30g) with large negative offset -> fat hits 25g floor and carbs absorbs the remaining cut.
    const lowFatBase: DailyTargets = { kcal: 2000, protein: 160, fat: 30, carbs: 272 };
    const schedule = buildDayBudgetSchedule("custom", lowFatBase, [-500, 0, 0, 0, 0, 0, 500]);
    const mon = getTargetsForDate(MONDAY, lowFatBase, schedule);
    assert.equal(mon.protein, 160);
    assert.equal(mon.fat, 25);
    assert.ok(mon.carbs < 200);

    // Low carbs base (25g) with large negative offset -> carbs hits 20g floor and fat absorbs the remaining cut.
    const lowCarbBase: DailyTargets = { kcal: 2000, protein: 160, fat: 140, carbs: 25 };
    const monLowCarb = getTargetsForDate(MONDAY, lowCarbBase, schedule);
    assert.equal(monLowCarb.protein, 160);
    assert.equal(monLowCarb.carbs, 20);
    assert.ok(monLowCarb.fat < 100);
  });

  test("WeekdayOffsetsKcalSchema rejects offsets outside [-3000, 3000]", () => {
    assert.equal(WeekdayOffsetsKcalSchema.safeParse([0, 0, 0, 0, 0, 0, 0]).success, true);
    assert.equal(WeekdayOffsetsKcalSchema.safeParse([-3000, 500, 500, 500, 500, 500, 500]).success, true);
    assert.equal(WeekdayOffsetsKcalSchema.safeParse([-3001, 0, 0, 0, 0, 0, 3001]).success, false);
  });

  test("property: exact weekly calorie invariance and protein anchoring across all modes", () => {
    const targetsArb = fc.record({
      kcal: fc.integer({ min: 1000, max: 5000 }),
      protein: fc.integer({ min: 40, max: 350 }),
      fat: fc.integer({ min: 25, max: 200 }),
      carbs: fc.integer({ min: 20, max: 600 }),
    });
    const modeArb = fc.constantFrom<"even" | "higher-weekends" | "custom">("even", "higher-weekends", "custom");
    const offsetsArb = fc.tuple(
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
      fc.integer({ min: -600, max: 600 }),
    );

    const dates = weekDates(MONDAY);

    fc.assert(
      fc.property(targetsArb, modeArb, offsetsArb, (base, mode, customOffsets) => {
        const schedule = buildDayBudgetSchedule(mode, base, customOffsets);
        const dayTargets = dates.map((d) => getTargetsForDate(d, base, schedule));
        const weeklySum = dayTargets.reduce((acc, t) => acc + t.kcal, 0);

        assert.equal(weeklySum, 7 * base.kcal);
        for (const t of dayTargets) {
          assert.equal(t.protein, base.protein);
          assert.ok(t.kcal >= 500 && t.kcal <= 10000);
          assert.ok(t.fat >= 0 && t.fat <= 400);
          assert.ok(t.carbs >= 0 && t.carbs <= 1200);
        }
      }),
      { numRuns: 200 },
    );
  });
});
