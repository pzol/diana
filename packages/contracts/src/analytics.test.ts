import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import { computeDailySeriesWithEma } from "./analytics";
import { shiftDateKey } from "./nutrition";
import type { FoodEntry } from "./schemas";

function makeEntry(date: string, kcal: number, protein = 100, fat = 60, carbs = 200): FoodEntry {
  return {
    id: `e-${date}-${kcal}`,
    date,
    hour: 12,
    foodId: "quick",
    name: "Meal",
    source: "quick-add",
    servingId: "porcja",
    servingLabel: "porcja",
    servingGrams: 100,
    amount: 1,
    totalGrams: 100,
    kcal,
    protein,
    fat,
    carbs,
    loggedAt: `${date}T12:00:00.000Z`,
  };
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
    assert.equal(dec19?.emaKcal, 2200);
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
