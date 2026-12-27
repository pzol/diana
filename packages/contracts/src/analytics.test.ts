import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import {
  computeDailySeriesWithEma,
  computeMacroCompliance,
  computePfcOverallGramCompliancePct,
  evaluateMacroComplianceStatus,
} from "./analytics";
import { shiftDateKey } from "./nutrition";
import type { FoodEntry } from "./schemas";
import { makeFoodEntry } from "./testFixtures";

function makeEntry(
  date: string,
  kcal: number,
  protein = 100,
  fat = 60,
  carbs = 200,
  fiber?: number,
  alcohol?: number,
): FoodEntry {
  return makeFoodEntry({
    date,
    kcal,
    protein,
    fat,
    carbs,
    ...(fiber !== undefined ? { fiber } : {}),
    ...(alcohol !== undefined ? { alcohol } : {}),
  });
}

describe("7d EMA and daily macro series", () => {
  test("computes 7-day EMA (alpha = 0.25) accurately with worked numbers", () => {
    const entries = [makeEntry("2026-12-18", 2000), makeEntry("2026-12-19", 2400), makeEntry("2026-12-20", 2000)];
    // Day 1 (Dec 18): EMA = 2000
    // Day 2 (Dec 19): EMA = 0.25 * 2400 + 0.75 * 2000 = 2100
    // Day 3 (Dec 20): EMA = 0.25 * 2000 + 0.75 * 2100 = 2075
    const res = computeDailySeriesWithEma(entries, "2026-12-20", 7, 7);
    assert.equal(res.points.length, 7);
    const byDate = new Map(res.points.map((p) => [p.dateKey, p]));
    assert.equal(byDate.get("2026-12-17")?.emaKcal, null);
    assert.equal(byDate.get("2026-12-18")?.emaKcal, 2000);
    assert.equal(byDate.get("2026-12-19")?.emaKcal, 2100);
    assert.equal(byDate.get("2026-12-20")?.emaKcal, 2075);
    assert.equal(res.latestEmaKcal, 2075);
    assert.equal(res.loggedDays, 3);
  });

  test("carries forward EMA across unlogged days instead of crashing to zero", () => {
    const entries = [makeEntry("2026-12-18", 2200), makeEntry("2026-12-20", 2200)];
    const res = computeDailySeriesWithEma(entries, "2026-12-20", 7, 7);
    const dec19 = res.points.find((p) => p.dateKey === "2026-12-19");
    assert.equal(dec19?.kcal, 0);
    assert.equal(dec19?.fiber, 0);
    assert.equal(dec19?.emaKcal, 2200);
  });

  test("tracks daily fiber and avgFiber in computeDailySeriesWithEma", () => {
    const entries = [
      makeEntry("2026-12-18", 2000, 150, 60, 200, 30),
      makeEntry("2026-12-19", 2100, 155, 65, 210), // no fiber logged -> 0
      makeEntry("2026-12-20", 1900, 145, 55, 190, 24.6),
    ];
    const res = computeDailySeriesWithEma(entries, "2026-12-20", 7, 7);
    const byDate = new Map(res.points.map((p) => [p.dateKey, p]));
    assert.equal(byDate.get("2026-12-18")?.fiber, 30);
    assert.equal(byDate.get("2026-12-19")?.fiber, 0);
    assert.equal(byDate.get("2026-12-20")?.fiber, 24.6);
    assert.equal(res.avgFiber, 18.2);
  });

  test("tracks daily alcohol, totalAlcohol, avgAlcohol, alcoholDays, and alcoholFreeDays consistently over logged days", () => {
    const entries = [
      makeEntry("2026-12-18", 2000, 150, 60, 200, 25, 14.3),
      makeEntry("2026-12-19", 2100, 155, 65, 210, 20), // logged, no alcohol
      makeEntry("2026-12-20", 2200, 145, 55, 190, 22, 19.7),
    ];
    const res = computeDailySeriesWithEma(entries, "2026-12-20", 7, 7);
    const byDate = new Map(res.points.map((p) => [p.dateKey, p]));
    assert.equal(byDate.get("2026-12-18")?.alcohol, 14.3);
    assert.equal(byDate.get("2026-12-19")?.alcohol, 0);
    assert.equal(byDate.get("2026-12-20")?.alcohol, 19.7);
    assert.equal(res.loggedDays, 3);
    assert.equal(res.totalAlcohol, 34);
    assert.equal(res.alcoholDays, 2);
    // Only the 1 logged day without alcohol counts as alcohol-free (the 4 unlogged days do not).
    assert.equal(res.alcoholFreeDays, 1);
    assert.equal(res.avgAlcohol, 11.3);

    // Partial days are excluded from loggedPoints summary totals while keeping per-day alcohol for chart bars.
    const withPartial = computeDailySeriesWithEma(
      [...entries, makeEntry("2026-12-17", 400, 10, 5, 30, 0, 20)],
      "2026-12-20",
      7,
      7,
      { "2026-12-17": "partial" },
    );
    const partialPoint = withPartial.points.find((p) => p.dateKey === "2026-12-17");
    assert.equal(partialPoint?.hasEntries, false);
    assert.equal(partialPoint?.alcohol, 20);
    assert.equal(withPartial.loggedDays, 3);
    assert.equal(withPartial.totalAlcohol, 34);
    assert.equal(withPartial.alcoholDays, 2);
    assert.equal(withPartial.alcoholFreeDays, 1);
    assert.equal(withPartial.avgAlcohol, 11.3);

    const empty = computeDailySeriesWithEma([], "2026-12-20", 7, 7);
    assert.equal(empty.totalAlcohol, 0);
    assert.equal(empty.avgAlcohol, 0);
    assert.equal(empty.alcoholDays, 0);
    assert.equal(empty.alcoholFreeDays, 0);
    assert.equal(empty.loggedDays, 0);
  });

  test("property: constant daily intake always yields identical EMA", () => {
    fc.assert(
      fc.property(fc.integer({ min: 800, max: 4500 }), (kcal) => {
        const end = "2026-12-20";
        const entries = Array.from({ length: 7 }, (_, i) => makeEntry(shiftDateKey(end, -i), kcal));
        const res = computeDailySeriesWithEma(entries, end, 7, 7);
        for (const pt of res.points) {
          assert.equal(pt.emaKcal, kcal);
        }
        assert.equal(res.avgKcal, kcal);
      }),
    );
  });
});

describe("7d and 30d macro compliance", () => {
  const targets = { kcal: 2000, protein: 160, fat: 60, carbs: 200 };

  test("evaluates hit, under, over, and empty days across 7d and 30d windows", () => {
    const entries: FoodEntry[] = [
      // Day 1: all compliant (protein exceeded -> still hit)
      makeEntry("2026-12-18", 2020, 175, 58, 195),
      // Day 2: kcal under, protein under, fat over, carbs hit
      makeEntry("2026-12-19", 1500, 120, 80, 190),
      // Day 3: all compliant
      makeEntry("2026-12-20", 1950, 150, 52, 210),
      // Planned future entry should be ignored
      { ...makeEntry("2026-12-20", 900, 90, 40, 100), id: "planned-1", status: "planned" },
    ];

    const c7 = computeMacroCompliance(entries, targets, "2026-12-20", 7);
    assert.equal(c7.windowDays, 7);
    assert.equal(c7.loggedDays, 3);
    assert.equal(c7.kcal.compliantDays, 2);
    assert.equal(c7.kcal.compliancePct, 67);
    assert.equal(c7.protein.compliantDays, 2);
    assert.equal(c7.fat.compliantDays, 2);
    assert.equal(c7.carbs.compliantDays, 3);
    assert.equal(c7.carbs.compliancePct, 100);
    assert.equal(c7.kcal.days.length, 7);

    const c30 = computeMacroCompliance(entries, targets, "2026-12-20", 30);
    assert.equal(c30.windowDays, 30);
    assert.equal(c30.loggedDays, 3);
    assert.equal(c30.kcal.days.length, 30);

    const c90Entries = [...entries, makeEntry("2026-10-15", 2050, 160, 62, 205)];
    const c90 = computeMacroCompliance(c90Entries, targets, "2026-12-20", 90);
    assert.equal(c90.windowDays, 90);
    assert.equal(c90.loggedDays, 4);
    assert.equal(c90.kcal.days.length, 90);
  });

  test("dayFlags excludes partial days from EMA & compliance and includes fasting days in EMA only", () => {
    const entries = [
      makeEntry("2026-12-18", 2000, 150, 65, 200),
      makeEntry("2026-12-19", 600, 30, 15, 80), // partial day
      // 2026-12-20 has 0 entries and is flagged fasting
    ];
    const flags = { "2026-12-19": "partial" as const, "2026-12-20": "fasting" as const };

    const ema = computeDailySeriesWithEma(entries, "2026-12-20", 7, 7, flags);
    // 2026-12-18 (2000) + 2026-12-20 fasting (0) -> 2 loggedDays, avgKcal = 1000; partial 600 kcal excluded!
    assert.equal(ema.loggedDays, 2);
    assert.equal(ema.avgKcal, 1000);

    const comp = computeMacroCompliance(entries, targets, "2026-12-20", 7, flags);
    // Both partial and fasting days are excluded from target compliance -> only 2026-12-18 counts.
    assert.equal(comp.loggedDays, 1);
    assert.equal(comp.overallCompliancePct, 100);
  });

  test("computeMacroCompliance accumulates per-day shifted targets when dayBudgetSchedule is active (M1)", () => {
    const shiftedTargets = {
      kcal: 2100,
      protein: 160,
      fat: 70,
      carbs: 208,
      dayBudgetSchedule: { mode: "higher-weekends" as const },
    };
    // 2026-12-18 (Fri), 2026-12-19 (Sat), 2026-12-20 (Sun) -> shifted targets are 2352 kcal, 160P, 82F, 244C
    const entries: FoodEntry[] = [
      makeEntry("2026-12-18", 2352, 160, 82, 244),
      makeEntry("2026-12-19", 2352, 160, 82, 244),
      makeEntry("2026-12-20", 2352, 160, 82, 244),
    ];

    const comp = computeMacroCompliance(entries, shiftedTargets, "2026-12-20", 7);
    assert.equal(comp.loggedDays, 3);
    assert.equal(comp.kcal.target, 2352);
    assert.equal(comp.kcal.avgPctOfTarget, 100);
    assert.equal(comp.kcal.compliancePct, 100);
    assert.equal(comp.protein.avgPctOfTarget, 100);
    assert.equal(comp.fat.target, 82);
    assert.equal(comp.fat.avgPctOfTarget, 100);
    assert.equal(comp.carbs.target, 244);
    assert.equal(comp.carbs.avgPctOfTarget, 100);
    assert.equal(comp.overallCompliancePct, 100);
  });

  test("evaluates fiber compliance as a target-floor band (>= 85% hit, never over) without altering PFC overall score", () => {
    assert.equal(evaluateMacroComplianceStatus("fiber", 23.8, 28, true), "hit"); // 85%
    assert.equal(evaluateMacroComplianceStatus("fiber", 23.7, 28, true), "under"); // < 85%
    assert.equal(evaluateMacroComplianceStatus("fiber", 80, 28, true), "hit"); // far above target is still hit
    assert.equal(evaluateMacroComplianceStatus("fiber", 10, 0, true), "hit"); // 0 target never penalized as over
    assert.equal(evaluateMacroComplianceStatus("fiber", 0, 28, false), "empty");

    // 2000 kcal -> default fiber target = round(2.0 * 14) = 28g; 85% floor = 23.8g
    const entries = [
      makeEntry("2026-12-18", 2000, 160, 60, 200, 35), // hit (above target)
      makeEntry("2026-12-19", 2000, 160, 60, 200, 15), // under
      makeEntry("2026-12-20", 2000, 160, 60, 200, 24), // hit (>= 23.8)
    ];
    const comp = computeMacroCompliance(entries, targets, "2026-12-20", 7);
    assert.equal(comp.fiber.target, 28);
    assert.equal(comp.fiber.compliantDays, 2);
    assert.equal(comp.fiber.compliancePct, 67);
    assert.equal(comp.fiber.days.length, 7);
    // Overall compliance and PFC gram compliance stay strictly P/F/C (100% here)
    assert.equal(comp.overallCompliancePct, 100);
    assert.equal(computePfcOverallGramCompliancePct(comp, comp.loggedDays), 100);

    // Explicit fiber target override is honored
    const customFiberComp = computeMacroCompliance(entries, { ...targets, fiber: 40 }, "2026-12-20", 7);
    assert.equal(customFiberComp.fiber.target, 40);
    assert.equal(customFiberComp.fiber.compliantDays, 1); // only 35g >= 34g (85% of 40)
  });

  test("property: compliance percentages are always integers within [0, 100]", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 500, max: 4000 }),
        fc.integer({ min: 20, max: 300 }),
        fc.integer({ min: 10, max: 150 }),
        fc.integer({ min: 20, max: 450 }),
        (kcal, p, f, c) => {
          const res = computeMacroCompliance([makeEntry("2026-12-20", kcal, p, f, c)], targets, "2026-12-20", 7);
          for (const pct of [
            res.overallCompliancePct,
            res.kcal.compliancePct,
            res.protein.compliancePct,
            res.fat.compliancePct,
            res.carbs.compliancePct,
          ]) {
            assert.ok(Number.isInteger(pct) && pct >= 0 && pct <= 100);
          }
        },
      ),
    );
  });
});
