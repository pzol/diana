import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  classifyDailyGlBand,
  classifyFoodGlBand,
  classifyGiBand,
  computeAvailableCarbs,
  computeFoodGlycemicLoad,
  computeMealGlycemicSummary,
  estimateFoodGlycemicIndex,
  type GlycemicMealItemInput,
} from "./glycemicIndex";
import type { FoodSource } from "./schemas";

const VALID_BANDS = new Set(["low", "medium", "high"]);

const foodSourceArb: fc.Arbitrary<FoodSource> = fc.constantFrom(
  "polish-staples",
  "openfoodfacts-pl",
  "openfoodfacts-us",
  "fatsecret",
  "custom",
  "quick-add",
);

const explicitMealItemArb: fc.Arbitrary<GlycemicMealItemInput> = fc.record({
  name: fc.constant("Food"),
  totalGrams: fc.double({ min: 1, max: 1000, noNaN: true }),
  carbs: fc.double({ min: 1, max: 200, noNaN: true }),
  fiber: fc.option(fc.double({ min: 0, max: 30, noNaN: true }), { nil: undefined }),
  source: fc.constant("polish-staples" as const),
  glycemicIndex: fc.integer({ min: 0, max: 100 }),
});

describe("glycemicIndex properties", () => {
  test("computeFoodGlycemicLoad is non-negative, finite, and monotonic in available carbs", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100 }),
        fc.double({ min: 0, max: 300, noNaN: true }),
        fc.double({ min: 0, max: 300, noNaN: true }),
        (gi, carbsA, extraCarbs) => {
          const glA = computeFoodGlycemicLoad(gi, carbsA);
          const glB = computeFoodGlycemicLoad(gi, carbsA + extraCarbs);
          assert.ok(Number.isFinite(glA) && glA >= 0);
          assert.ok(Number.isFinite(glB) && glB >= 0);
          assert.ok(glB >= glA, `Expected monotonic GL: ${glA} -> ${glB}`);
          assert.ok(VALID_BANDS.has(classifyGiBand(gi)));
          assert.ok(VALID_BANDS.has(classifyFoodGlBand(glA)));
          assert.ok(VALID_BANDS.has(classifyDailyGlBand(glA)));
        },
      ),
    );
  });

  test("computeAvailableCarbs is always >= 0 and <= carbs", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 500, noNaN: true }),
        fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: undefined }),
        foodSourceArb,
        (carbs, fiber, source) => {
          const avail = computeAvailableCarbs(carbs, fiber, source);
          assert.ok(Number.isFinite(avail));
          assert.ok(avail >= 0);
          assert.ok(avail <= carbs + 1e-9);
        },
      ),
    );
  });

  test("estimateFoodGlycemicIndex always returns null or GI in 0..100", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          "Chleb żytni",
          "Ryż biały",
          "Płatki owsiane",
          "Jabłko",
          "Czekolada gorzka",
          "Kurczak",
          "Unknown food item",
        ),
        fc.double({ min: 0, max: 100, noNaN: true }),
        fc.option(fc.double({ min: 0, max: 40, noNaN: true }), { nil: undefined }),
        fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: undefined }),
        foodSourceArb,
        (name, carbs, fiber, sugars, source) => {
          const res = estimateFoodGlycemicIndex({
            name,
            per100g: { carbs, fiber, sugars },
            source,
          });
          if (res !== null) {
            assert.ok(Number.isInteger(res.gi));
            assert.ok(res.gi >= 0 && res.gi <= 100);
          }
        },
      ),
    );
  });

  test("meal GI is always bounded by [min(itemGI), max(itemGI)] when items have positive carbs", () => {
    fc.assert(
      fc.property(fc.array(explicitMealItemArb, { minLength: 1, maxLength: 10 }), (items) => {
        const summary = computeMealGlycemicSummary(items);
        assert.ok(summary !== null);
        const gis = items.map((i) => i.glycemicIndex ?? 0);
        const minGi = Math.min(...gis);
        const maxGi = Math.max(...gis);
        assert.ok(
          summary.mealGI >= minGi && summary.mealGI <= maxGi,
          `mealGI ${summary.mealGI} outside [${minGi}, ${maxGi}]`,
        );
        assert.ok(summary.mealGI >= 0 && summary.mealGI <= 100);
        assert.ok(summary.mealGL >= 0);
      }),
    );
  });
});
