import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { computeMealNutriScore, type MealNutriScoreInput } from "./nutriScore";

const VALID_GRADES = new Set(["A", "B", "C", "D", "E"]);

const positiveMealArb: fc.Arbitrary<MealNutriScoreInput> = fc.record({
  kcal: fc.double({ min: 1, max: 5000, noNaN: true }),
  protein: fc.double({ min: 0, max: 300, noNaN: true }),
  fat: fc.double({ min: 0, max: 300, noNaN: true }),
  carbs: fc.double({ min: 0, max: 500, noNaN: true }),
  totalGrams: fc.double({ min: 1, max: 5000, noNaN: true }),
  fiber: fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: undefined }),
  sugars: fc.option(fc.double({ min: 0, max: 300, noNaN: true }), { nil: undefined }),
  saturatedFat: fc.option(fc.double({ min: 0, max: 200, noNaN: true }), { nil: undefined }),
  salt: fc.option(fc.double({ min: 0, max: 50, noNaN: true }), { nil: undefined }),
});

describe("nutriScore properties", () => {
  test("determinism, valid grade A-E, finite score, and finite pillar points across both systems", () => {
    fc.assert(
      fc.property(positiveMealArb, fc.constantFrom("satiety" as const, "nutriscore-2023" as const), (meal, system) => {
        const a = computeMealNutriScore(meal, system);
        const b = computeMealNutriScore(meal, system);
        assert.ok(a !== null && b !== null);
        assert.deepEqual(a, b);
        assert.ok(VALID_GRADES.has(a.grade));
        assert.ok(Number.isFinite(a.score));
        if (system === "satiety") {
          assert.ok(a.score >= 0 && a.score <= 100);
          if (meal.fiber === undefined) {
            assert.notEqual(a.grade, "A");
          }
        }
        for (const pillar of a.pillars) {
          assert.ok(Number.isFinite(pillar.points));
          assert.ok(Number.isFinite(pillar.maxPoints));
        }
      }),
    );
  });

  test("monotonicity: adding fiber never worsens score in either system", () => {
    fc.assert(
      fc.property(
        positiveMealArb,
        fc.double({ min: 0, max: 50, noNaN: true }),
        fc.double({ min: 0, max: 50, noNaN: true }),
        (meal, baseFiber, extraFiber) => {
          const m1: MealNutriScoreInput = { ...meal, fiber: baseFiber };
          const m2: MealNutriScoreInput = { ...meal, fiber: baseFiber + extraFiber };

          const s1 = computeMealNutriScore(m1, "satiety");
          const s2 = computeMealNutriScore(m2, "satiety");
          assert.ok(s1 && s2);
          assert.ok(s2.score >= s1.score, `satiety fiber monotonicity violated: ${s1.score} -> ${s2.score}`);

          const n1 = computeMealNutriScore(m1, "nutriscore-2023");
          const n2 = computeMealNutriScore(m2, "nutriscore-2023");
          assert.ok(n1 && n2);
          assert.ok(n2.score <= n1.score, `nutriscore-2023 fiber monotonicity violated: ${n1.score} -> ${n2.score}`);
        },
      ),
    );
  });

  test("monotonicity: adding protein never worsens score in either system", () => {
    fc.assert(
      fc.property(positiveMealArb, fc.double({ min: 0, max: 100, noNaN: true }), (meal, extraProtein) => {
        const m1: MealNutriScoreInput = meal;
        const m2: MealNutriScoreInput = { ...meal, protein: meal.protein + extraProtein };

        const s1 = computeMealNutriScore(m1, "satiety");
        const s2 = computeMealNutriScore(m2, "satiety");
        assert.ok(s1 && s2);
        assert.ok(s2.score >= s1.score, `satiety protein monotonicity violated: ${s1.score} -> ${s2.score}`);

        const n1 = computeMealNutriScore(m1, "nutriscore-2023");
        const n2 = computeMealNutriScore(m2, "nutriscore-2023");
        assert.ok(n1 && n2);
        assert.ok(n2.score <= n1.score, `nutriscore-2023 protein monotonicity violated: ${n1.score} -> ${n2.score}`);
      }),
    );
  });
});
