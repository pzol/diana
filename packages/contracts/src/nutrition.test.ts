import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  ALCOHOL_KCAL_PER_GRAM,
  DEFAULT_STANDARD_DRINK_GRAMS,
  abvToAlcoholGramsPer100ml,
  alcoholGramsToStandardDrinks,
  calorieAdherence,
  ceilMacro,
  computeEntryNutrition,
  computeTotalGrams,
  formatGrams,
  formatHour,
  formatKcal,
  getMonthGrid,
  getWeekDateKeys,
  getWeekStartDateKey,
  kcalFromMacros,
  pickExtendedNutrients,
  roundSalt,
  scaleExtendedNutrients,
  shiftDateKey,
  sumMacros,
} from "./nutrition";
import { StandardDrinkGramsSchema } from "./schemas";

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

  test("scales optional extended nutrients when defined and omits when undefined", () => {
    const withExtended = computeEntryNutrition(
      {
        kcal: 360,
        protein: 13.5,
        fat: 6.5,
        carbs: 60.0,
        fiber: 10.2,
        sugars: 1.5,
        saturatedFat: 1.2,
        salt: 0.04,
      },
      50,
    );
    assert.deepEqual(withExtended, {
      kcal: 180,
      protein: 6.8,
      fat: 3.3,
      carbs: 30,
      fiber: 5.1,
      sugars: 0.8,
      saturatedFat: 0.6,
      salt: 0.02,
    });

    const partial = computeEntryNutrition({ kcal: 100, protein: 10, fat: 2, carbs: 10, fiber: 3.4 }, 150);
    assert.equal(partial.fiber, 5.1);
    assert.equal("sugars" in partial, false);
    assert.equal("saturatedFat" in partial, false);
    assert.equal("salt" in partial, false);
  });

  test("roundSalt preserves 2 decimal places and guards non-finite or negative values", () => {
    assert.equal(roundSalt(0.04), 0.04);
    assert.equal(roundSalt(0.15), 0.15);
    assert.equal(roundSalt(0.156), 0.16);
    assert.equal(roundSalt(-0.5), 0);
    assert.equal(roundSalt(Number.NaN), 0);
    assert.equal(roundSalt(Number.POSITIVE_INFINITY), 0);
  });

  test("pickExtendedNutrients and scaleExtendedNutrients preserve absent keys and 2-decimal salt", () => {
    const picked = pickExtendedNutrients({
      fiber: 4.5,
      sugars: undefined,
      saturatedFat: -1,
      salt: 0.15,
    });
    assert.deepEqual(picked, { fiber: 4.5, salt: 0.15 });
    assert.equal("sugars" in picked, false);
    assert.equal("saturatedFat" in picked, false);

    const scaled = scaleExtendedNutrients({ fiber: 10.2, sugars: 1.5, saturatedFat: 1.2, salt: 0.15 }, 0.5);
    assert.deepEqual(scaled, { fiber: 5.1, sugars: 0.8, saturatedFat: 0.6, salt: 0.08 });
  });

  test("sums optional extended nutrients across mixed defined/undefined items and preserves 2-decimal salt", () => {
    const mixed = sumMacros([
      { kcal: 200, protein: 10, fat: 5, carbs: 25, fiber: 4.2, sugars: 3.1, salt: 0.04 },
      { kcal: 300, protein: 20, fat: 10, carbs: 30, fiber: 2.3, salt: 0.15 },
    ]);
    assert.deepEqual(mixed, {
      kcal: 500,
      protein: 30,
      fat: 15,
      carbs: 55,
      fiber: 6.5,
      sugars: 3.1,
      salt: 0.19,
    });
    assert.equal("saturatedFat" in mixed, false);

    const noneDefined = sumMacros([
      { kcal: 100, protein: 5, fat: 2, carbs: 15 },
      { kcal: 150, protein: 8, fat: 3, carbs: 20 },
    ]);
    assert.equal("fiber" in noneDefined, false);
    assert.equal("sugars" in noneDefined, false);
    assert.equal("saturatedFat" in noneDefined, false);
    assert.equal("salt" in noneDefined, false);
  });

  test("derives calories from P/F/C with 4/9/4 rule and optional alcohol at 7 kcal/g", () => {
    assert.equal(ALCOHOL_KCAL_PER_GRAM, 7);
    assert.equal(kcalFromMacros(160, 70, 230), 2190);
    assert.equal(kcalFromMacros(0.4, 0, 3.5, 3.4), 39);
    assert.equal(kcalFromMacros(0, 0, 0, 10), 70);
    assert.equal(kcalFromMacros(10, 0, 0, -5), 40);
  });

  test("converts alcohol grams to standard drinks and ABV % to g/100ml", () => {
    assert.equal(DEFAULT_STANDARD_DRINK_GRAMS, 10);
    assert.equal(StandardDrinkGramsSchema.safeParse(8).success, true);
    assert.equal(StandardDrinkGramsSchema.safeParse(10).success, true);
    assert.equal(StandardDrinkGramsSchema.safeParse(14).success, true);
    assert.equal(StandardDrinkGramsSchema.safeParse(12).success, false);

    assert.equal(alcoholGramsToStandardDrinks(14.3), 1.4);
    assert.equal(alcoholGramsToStandardDrinks(15.5), 1.6);
    assert.equal(alcoholGramsToStandardDrinks(14, 14), 1);
    assert.equal(alcoholGramsToStandardDrinks(14, 8), 1.8);
    assert.equal(alcoholGramsToStandardDrinks(0), 0);
    assert.equal(alcoholGramsToStandardDrinks(-5), 0);
    assert.equal(alcoholGramsToStandardDrinks(Number.NaN), 0);
    assert.equal(alcoholGramsToStandardDrinks(10, 0), 0);

    assert.equal(abvToAlcoholGramsPer100ml(4.3), 3.4);
    assert.equal(abvToAlcoholGramsPer100ml(5), 3.9);
    assert.equal(abvToAlcoholGramsPer100ml(40), 31.6);
    assert.equal(abvToAlcoholGramsPer100ml(120), 78.9);
    assert.equal(abvToAlcoholGramsPer100ml(0), 0);
    assert.equal(abvToAlcoholGramsPer100ml(-4), 0);
    assert.equal(abvToAlcoholGramsPer100ml(Number.NaN), 0);
  });

  test("scales, picks, and sums optional alcohol cleanly", () => {
    const paleAle = computeEntryNutrition({ kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 }, 420);
    assert.equal(paleAle.kcal, 176);
    assert.equal(paleAle.alcohol, 14.3);

    const picked = pickExtendedNutrients({ alcohol: 3.4 });
    assert.deepEqual(picked, { alcohol: 3.4 });

    const summed = sumMacros([
      { kcal: 176, protein: 1.7, fat: 0, carbs: 14.7, alcohol: 14.3 },
      { kcal: 300, protein: 25, fat: 10, carbs: 25 },
      { kcal: 128, protein: 0.2, fat: 0, carbs: 3.9, alcohol: 15.5 },
    ]);
    assert.equal(summed.alcohol, 29.8);

    const noAlcohol = sumMacros([{ kcal: 300, protein: 25, fat: 10, carbs: 25 }]);
    assert.equal("alcohol" in noAlcohol, false);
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

  test("Monday-first month grid and shiftDateKey invariants", () => {
    assert.equal(shiftDateKey("2026-12-20", 1), "2026-12-21");

    const dec2026 = getMonthGrid(2026, 11);
    assert.ok(dec2026.length === 5 || dec2026.length === 6);
    for (const row of dec2026) {
      assert.equal(row.length, 7);
    }
    const inMonthDays = dec2026.flat().filter((c) => c.inMonth);
    assert.equal(inMonthDays.length, 31);
  });

  test("getWeekStartDateKey and getWeekDateKeys compute ISO Monday-first weeks", () => {
    assert.equal(getWeekStartDateKey("2026-01-05"), "2026-01-05"); // Mon
    assert.equal(getWeekStartDateKey("2026-01-08"), "2026-01-05"); // Thu
    assert.equal(getWeekStartDateKey("2026-01-11"), "2026-01-05"); // Sun
    assert.equal(getWeekStartDateKey("2026-01-01"), "2025-12-29"); // Thu -> prev year Mon

    assert.deepEqual(getWeekDateKeys("2026-01-08"), [
      "2026-01-05",
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
      "2026-01-10",
      "2026-01-11",
    ]);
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
