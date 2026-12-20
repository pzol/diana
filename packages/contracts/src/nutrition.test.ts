import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  calorieAdherence,
  ceilMacro,
  computeEntryNutrition,
  computeTotalGrams,
  formatGrams,
  formatHour,
  formatKcal,
  getMonthGrid,
  getWeekStrip,
  kcalFromMacros,
  shiftDateKey,
  sumMacros,
} from "./nutrition";

describe("nutrition arithmetic", () => {
  test("computes per-gram nutrition accurately", () => {
    const result = computeEntryNutrition({ kcal: 143, protein: 12.6, fat: 9.5, carbs: 0.7 }, 112);
    assert.equal(result.kcal, 160);
    assert.equal(result.protein, 14.1);
    assert.equal(result.fat, 10.6);
    assert.equal(result.carbs, 0.8);
  });

  test("sums macros across multiple entries", () => {
    const total = sumMacros([
      { kcal: 300, protein: 25.4, fat: 10.2, carbs: 30.1 },
      { kcal: 450, protein: 35.2, fat: 15.5, carbs: 42.3 },
    ]);
    assert.deepEqual(total, { kcal: 750, protein: 60.6, fat: 25.7, carbs: 72.4 });
  });

  test("derives calories from P/F/C with 4/9/4 rule", () => {
    assert.equal(kcalFromMacros(160, 70, 230), 2190);
  });

  test("formats hours and kcal cleanly", () => {
    assert.equal(formatHour(8), "08:00");
    assert.equal(formatHour(23), "23:00");
    assert.equal(formatKcal(2140), "2 140");
  });

  test("rounds displayed macros up to whole numbers without decimals", () => {
    assert.equal(ceilMacro(0), 0);
    assert.equal(ceilMacro(0.1), 1);
    assert.equal(ceilMacro(14.1), 15);
    assert.equal(ceilMacro(162.9), 163);
    assert.equal(ceilMacro(2.0000000000000004), 2);
    assert.equal(formatGrams(0), "0");
    assert.equal(formatGrams(0.2), "1");
    assert.equal(formatGrams(54.2), "55");
    assert.equal(formatGrams(49), "49");
    fc.assert(
      fc.property(fc.double({ min: 0, max: 5000, noNaN: true }), (val) => {
        const formatted = formatGrams(val);
        assert.ok(!formatted.includes("."));
        assert.ok(Number(formatted) >= Math.floor(val));
      }),
    );
  });

  test("Monday-first week strip and month grid invariants", () => {
    // 2026-12-20 is Sunday -> week strip is Mon 2026-12-14 .. Sun 2026-12-20
    const week = getWeekStrip("2026-12-20");
    assert.equal(week.length, 7);
    assert.equal(week[0], "2026-12-14");
    assert.equal(week[6], "2026-12-20");
    assert.equal(shiftDateKey("2026-12-20", 1), "2026-12-21");

    const dec2026 = getMonthGrid(2026, 11);
    assert.ok(dec2026.length === 5 || dec2026.length === 6);
    for (const row of dec2026) {
      assert.equal(row.length, 7);
    }
    const inMonthDays = dec2026.flat().filter((c) => c.inMonth);
    assert.equal(inMonthDays.length, 31);
  });

  test("calorie adherence bands", () => {
    assert.equal(calorieAdherence(0, 2200), "empty");
    assert.equal(calorieAdherence(1500, 2200), "under");
    assert.equal(calorieAdherence(2150, 2200), "on-target");
    assert.equal(calorieAdherence(2400, 2200), "near-over");
    assert.equal(calorieAdherence(2700, 2200), "over");
  });

  test("property: scaling grams never produces negative values", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 900, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.double({ min: 0, max: 2000, noNaN: true }),
        (kcal, protein, fat, carbs, grams) => {
          const out = computeEntryNutrition({ kcal, protein, fat, carbs }, grams);
          assert.ok(out.kcal >= 0 && out.protein >= 0 && out.fat >= 0 && out.carbs >= 0);
        },
      ),
    );
  });

  test("property: computeTotalGrams is monotonic in amount", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.double({ min: 0.1, max: 10, noNaN: true }),
        fc.double({ min: 0.1, max: 10, noNaN: true }),
        (servingGrams, a, delta) => {
          const g1 = computeTotalGrams(servingGrams, a);
          const g2 = computeTotalGrams(servingGrams, a + delta);
          assert.ok(g2 >= g1);
        },
      ),
    );
  });
});
