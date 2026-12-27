import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { computeBakersDough, computeRecipeNutrition, convertYeastGrams } from "./recipes";
import type { BakersConfig, PrefermentType, StandardRecipe, YeastType } from "./recipes";

const ACTIVE_YEAST_TYPES: ReadonlyArray<Exclude<YeastType, "none">> = ["idy", "ady", "fresh"];
const PREFERMENT_TYPES: ReadonlyArray<PrefermentType> = ["none", "poolish", "biga", "levain"];

const bakersConfigArb: fc.Arbitrary<BakersConfig> = fc
  .record({
    unitCount: fc.integer({ min: 1, max: 12 }),
    unitWeightGrams: fc.double({ min: 80, max: 1200, noNaN: true }),
    flour1Pct: fc.integer({ min: 20, max: 100 }),
    hydrationPct: fc.double({ min: 45, max: 100, noNaN: true }),
    saltPct: fc.double({ min: 0, max: 5, noNaN: true }),
    yeastPct: fc.double({ min: 0, max: 5, noNaN: true }),
    yeastType: fc.constantFrom<YeastType>("idy", "ady", "fresh", "none"),
    oilPct: fc.double({ min: 0, max: 10, noNaN: true }),
    sugarPct: fc.double({ min: 0, max: 10, noNaN: true }),
    prefType: fc.constantFrom(...PREFERMENT_TYPES),
    prefFlourPct: fc.double({ min: 0, max: 80, noNaN: true }),
    prefHydrationPct: fc.double({ min: 40, max: 120, noNaN: true }),
    prefYeastSharePct: fc.double({ min: 0, max: 100, noNaN: true }),
    bakeLossPct: fc.double({ min: 0, max: 30, noNaN: true }),
  })
  .map((cfg) => {
    const flours =
      cfg.flour1Pct === 100
        ? [
            {
              id: "f1",
              foodId: "pl-maka-pszenna-00",
              name: "Flour 00",
              per100g: { kcal: 348, protein: 11.5, fat: 1, carbs: 72 },
              pct: 100,
            },
          ]
        : [
            {
              id: "f1",
              foodId: "pl-maka-pszenna-00",
              name: "Flour 00",
              per100g: { kcal: 348, protein: 11.5, fat: 1, carbs: 72 },
              pct: cfg.flour1Pct,
            },
            {
              id: "f2",
              foodId: "pl-semolina",
              name: "Semolina",
              per100g: { kcal: 356, protein: 12.6, fat: 1.1, carbs: 72.8 },
              pct: 100 - cfg.flour1Pct,
            },
          ];

    return {
      unitCount: cfg.unitCount,
      unitWeightGrams: cfg.unitWeightGrams,
      unitLabel: "pizza",
      flours,
      hydrationPct: cfg.hydrationPct,
      saltPct: cfg.saltPct,
      yeastPct: cfg.yeastPct,
      yeastType: cfg.yeastType,
      oilPct: cfg.oilPct,
      sugarPct: cfg.sugarPct,
      preferment: {
        type: cfg.prefType,
        flourPctOfTotal: cfg.prefFlourPct,
        hydrationPct: cfg.prefHydrationPct,
        yeastSharePct: cfg.prefYeastSharePct,
      },
      bakeLossPct: cfg.bakeLossPct,
    };
  });

describe("recipes property invariants", () => {
  test("conservation of total flour, total water, and total dough weight across preferment splits", () => {
    fc.assert(
      fc.property(bakersConfigArb, (config) => {
        const result = computeBakersDough(config);

        const prefFlourSum = result.prefermentStage.flours.reduce((sum, f) => sum + f.grams, 0);
        const finalFlourSum = result.finalDoughStage.flours.reduce((sum, f) => sum + f.grams, 0);
        assert.ok(
          Math.abs(prefFlourSum + finalFlourSum - result.totalFlourGrams) < 1e-6,
          `Flour conservation failed: ${prefFlourSum} + ${finalFlourSum} !== ${result.totalFlourGrams}`,
        );

        const waterSum = result.prefermentStage.waterGrams + result.finalDoughStage.waterGrams;
        assert.ok(
          Math.abs(waterSum - result.totalWaterGrams) < 1e-6,
          `Water conservation failed: ${waterSum} !== ${result.totalWaterGrams}`,
        );
        assert.ok(result.finalDoughStage.waterGrams >= -1e-9);

        assert.ok(
          Math.abs(result.finalDoughStage.totalGrams - result.totalDoughGrams) < 1e-6,
          `Total dough weight failed: ${result.finalDoughStage.totalGrams} !== ${result.totalDoughGrams}`,
        );
      }),
    );
  });

  test("cookedWeightGrams preserves batchMacros while scaling per100gMacros inversely", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 50, max: 1000, noNaN: true }),
        fc.double({ min: 50, max: 1000, noNaN: true }),
        fc.double({ min: 100, max: 4000, noNaN: true }),
        fc.double({ min: 100, max: 4000, noNaN: true }),
        (g1, g2, cooked1, cooked2) => {
          const base: StandardRecipe = {
            kind: "standard",
            id: "prop-recipe",
            name: "Prop Bowl",
            ingredients: [
              {
                id: "i1",
                foodId: "f1",
                name: "Chicken",
                source: "polish-staples",
                per100g: { kcal: 110, protein: 21.5, fat: 1.3, carbs: 0 },
                grams: g1,
              },
              {
                id: "i2",
                foodId: "f2",
                name: "Rice",
                source: "polish-staples",
                per100g: { kcal: 350, protein: 8, fat: 0.8, carbs: 77.5 },
                grams: g2,
              },
            ],
            servingsCount: 4,
            servingLabel: "serving",
            updatedAt: "2026-12-27T00:00:00.000Z",
          };

          const nRaw = computeRecipeNutrition(base);
          const n1 = computeRecipeNutrition({ ...base, cookedWeightGrams: cooked1 });
          const n2 = computeRecipeNutrition({ ...base, cookedWeightGrams: cooked2 });

          assert.deepEqual(n1.batchMacros, nRaw.batchMacros);
          assert.deepEqual(n2.batchMacros, nRaw.batchMacros);

          if (cooked1 < cooked2 - 1) {
            assert.ok(n1.per100gMacros.kcal >= n2.per100gMacros.kcal);
            assert.ok(n1.per100gMacros.protein >= n2.per100gMacros.protein);
          }
          if (cooked2 < cooked1 - 1) {
            assert.ok(n2.per100gMacros.kcal >= n1.per100gMacros.kcal);
            assert.ok(n2.per100gMacros.protein >= n1.per100gMacros.protein);
          }
        },
      ),
    );
  });

  test("convertYeastGrams round-trips cleanly across all yeast types", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 500, noNaN: true }),
        fc.constantFrom(...ACTIVE_YEAST_TYPES),
        fc.constantFrom(...ACTIVE_YEAST_TYPES),
        (grams, from, to) => {
          const converted = convertYeastGrams(grams, from, to);
          const roundTripped = convertYeastGrams(converted, to, from);
          assert.ok(Math.abs(roundTripped - grams) < 1e-9);
        },
      ),
    );
  });
});
