import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { aggregateMealNutriScoreInput, computeMealNutriScore } from "./nutriScore";

describe("computeMealNutriScore", () => {
  test("returns null when system is off or kcal/totalGrams are invalid", () => {
    const valid = { kcal: 420, protein: 30, fat: 7, carbs: 58, totalGrams: 360, fiber: 11 };
    assert.equal(computeMealNutriScore(valid, "off"), null);
    assert.equal(computeMealNutriScore({ ...valid, kcal: 0 }, "satiety"), null);
    assert.equal(computeMealNutriScore({ ...valid, kcal: -10 }, "satiety"), null);
    assert.equal(computeMealNutriScore({ ...valid, kcal: Number.NaN }, "satiety"), null);
    assert.equal(computeMealNutriScore({ ...valid, totalGrams: 0 }, "nutriscore-2023"), null);
    assert.equal(computeMealNutriScore({ ...valid, totalGrams: -5 }, "nutriscore-2023"), null);
    assert.equal(computeMealNutriScore({ ...valid, totalGrams: Number.POSITIVE_INFINITY }, "nutriscore-2023"), null);
  });

  test("System 1 (satiety): matches all 7 worked examples from spec 0107", () => {
    // 1. Skyr 200g + oats 50g + berries 100g + chia 10g -> A (~96)
    const skyrOats = computeMealNutriScore(
      { kcal: 420, protein: 30, fat: 7, carbs: 58, fiber: 11, totalGrams: 360 },
      "satiety",
    );
    assert.ok(skyrOats);
    assert.equal(skyrOats.grade, "A");
    assert.equal(skyrOats.score, 96);
    assert.equal(skyrOats.isEstimated, false);
    assert.deepEqual(skyrOats.missingNutrients, []);

    // 2. Chicken 150g + broccoli 150g + brown rice 150g -> A (~93-94)
    const chickenBowl = computeMealNutriScore(
      { kcal: 420, protein: 46, fat: 6, carbs: 44, fiber: 8.5, totalGrams: 450 },
      "satiety",
    );
    assert.ok(chickenBowl);
    assert.equal(chickenBowl.grade, "A");
    assert.ok(chickenBowl.score >= 92 && chickenBowl.score <= 95, `unexpected score ${chickenBowl.score}`);

    // 3. Whey shake 30g + 300ml water -> B (70)
    const wheyShake = computeMealNutriScore(
      { kcal: 120, protein: 24, fat: 2, carbs: 2, fiber: 0, totalGrams: 330 },
      "satiety",
    );
    assert.ok(wheyShake);
    assert.equal(wheyShake.grade, "B");
    assert.equal(wheyShake.score, 70);

    // 4. 3 eggs + whole-grain bread + butter + tomato -> B (~66-67)
    const eggsBreakfast = computeMealNutriScore(
      { kcal: 490, protein: 27, fat: 25, carbs: 38, fiber: 6.5, totalGrams: 350 },
      "satiety",
    );
    assert.ok(eggsBreakfast);
    assert.equal(eggsBreakfast.grade, "B");
    assert.ok(eggsBreakfast.score >= 65 && eggsBreakfast.score <= 68, `unexpected score ${eggsBreakfast.score}`);

    // 5. White pasta bolognese + parmesan -> C (~56-57)
    const pasta = computeMealNutriScore(
      { kcal: 680, protein: 32, fat: 24, carbs: 82, fiber: 4, totalGrams: 400 },
      "satiety",
    );
    assert.ok(pasta);
    assert.equal(pasta.grade, "C");
    assert.ok(pasta.score >= 55 && pasta.score <= 58, `unexpected score ${pasta.score}`);

    // 6. Pepperoni pizza 2 slices -> D (~40)
    const pizza = computeMealNutriScore(
      { kcal: 670, protein: 26, fat: 28, carbs: 76, fiber: 3, totalGrams: 240 },
      "satiety",
    );
    assert.ok(pizza);
    assert.equal(pizza.grade, "D");
    assert.equal(pizza.score, 40);

    // 7. Croissant + jam -> E (~19-20)
    const croissant = computeMealNutriScore(
      { kcal: 390, protein: 6, fat: 18, carbs: 52, fiber: 1.5, totalGrams: 100 },
      "satiety",
    );
    assert.ok(croissant);
    assert.equal(croissant.grade, "E");
    assert.ok(croissant.score >= 18 && croissant.score <= 21, `unexpected score ${croissant.score}`);
  });

  test("System 1 (satiety): missing fiber fallback re-normalizes, flags estimated, and caps grade at B", () => {
    const res = computeMealNutriScore({ kcal: 420, protein: 46, fat: 10, carbs: 36, totalGrams: 450 }, "satiety");
    assert.ok(res);
    assert.equal(res.isEstimated, true);
    assert.deepEqual(res.missingNutrients, ["fiber"]);
    assert.equal(res.score, 100);
    assert.equal(res.grade, "B");
    const fiberPillar = res.pillars.find((p) => p.key === "fiber");
    assert.equal(fiberPillar?.valueLabel, "Unknown");
  });

  test("System 1 (satiety): high-fat penalty is halved when fiber >= 1.5 g/100 kcal", () => {
    const lowFiberHighFat = computeMealNutriScore(
      { kcal: 500, protein: 10, fat: 40, carbs: 25, fiber: 0, totalGrams: 250 },
      "satiety",
    );
    const highFiberHighFat = computeMealNutriScore(
      { kcal: 500, protein: 10, fat: 40, carbs: 25, fiber: 10, totalGrams: 250 },
      "satiety",
    );
    assert.ok(lowFiberHighFat && highFiberHighFat);
    const lowBalance = lowFiberHighFat.pillars.find((p) => p.key === "balance")?.points ?? 0;
    const highBalance = highFiberHighFat.pillars.find((p) => p.key === "balance")?.points ?? 0;
    assert.ok(lowBalance < 0);
    assert.ok(highBalance > lowBalance);
    assert.equal(highBalance, Math.round(lowBalance / 2));
  });

  test("System 1 (satiety): refined-carb and high-sugar junk guards apply -10 penalty", () => {
    const refinedCarb = computeMealNutriScore(
      { kcal: 400, protein: 8, fat: 4, carbs: 80, fiber: 1, totalGrams: 200 },
      "satiety",
    );
    const withFiber = computeMealNutriScore(
      { kcal: 400, protein: 8, fat: 4, carbs: 80, fiber: 5, totalGrams: 200 },
      "satiety",
    );
    assert.ok(refinedCarb && withFiber);
    const refinedBalance = refinedCarb.pillars.find((p) => p.key === "balance")?.points ?? 0;
    const fiberBalance = withFiber.pillars.find((p) => p.key === "balance")?.points ?? 0;
    assert.equal(fiberBalance - refinedBalance, 10);

    // Unknown fiber + high sugars + low protein still triggers -10
    const sugaryUnknownFiber = computeMealNutriScore(
      { kcal: 400, protein: 4, fat: 10, carbs: 70, sugars: 40, totalGrams: 200 },
      "satiety",
    );
    const noSugarsUnknownFiber = computeMealNutriScore(
      { kcal: 400, protein: 4, fat: 10, carbs: 70, sugars: 5, totalGrams: 200 },
      "satiety",
    );
    assert.ok(sugaryUnknownFiber && noSugarsUnknownFiber);
    const sugaryBal = sugaryUnknownFiber.pillars.find((p) => p.key === "balance")?.points ?? 0;
    const lowSugarBal = noSugarsUnknownFiber.pillars.find((p) => p.key === "balance")?.points ?? 0;
    assert.equal(lowSugarBal - sugaryBal, 10);
  });

  test("System 2 (nutriscore-2023): exact thresholds and N >= 11 protein cap", () => {
    // Clean whole meal: low energy, 0 sat fat, 0 sugars, 0 salt, high fiber & protein -> A
    const clean = computeMealNutriScore(
      {
        kcal: 100,
        protein: 15,
        fat: 1,
        carbs: 10,
        totalGrams: 100,
        fiber: 6,
        sugars: 1,
        saturatedFat: 0.3,
        salt: 0.1,
      },
      "nutriscore-2023",
    );
    assert.ok(clean);
    assert.equal(clean.system, "nutriscore-2023");
    assert.equal(clean.maxScore, 55);
    assert.equal(clean.isEstimated, false);
    assert.deepEqual(clean.missingNutrients, []);
    // energy 418.4 kJ -> 1 pt; satFat 0; sugars 0; salt 0 => N = 1
    // fiber 6.0 -> 3 pts (>3.0, >4.1, >5.2); protein 15 -> 6 pts (>2.4, >4.8, >7.2, >9.6, >12, >14) => P = 9
    // score = 1 - 9 = -8 -> A
    assert.equal(clean.score, -8);
    assert.equal(clean.grade, "A");

    // N = 11 triggers protein cap (protein points become 0 even with 20g/100g protein)
    // energy 500 kcal = 2092 kJ -> 6 pts (>335, 670, 1005, 1340, 1675, 2010)
    // satFat 5.5g -> 5 pts (>1, 2, 3, 4, 5) => N = 11
    // fiber 4.5g -> 2 pts (>3.0, 4.1)
    // protein 20g -> capped to 0!
    const capped = computeMealNutriScore(
      {
        kcal: 500,
        protein: 20,
        fat: 25,
        carbs: 40,
        totalGrams: 100,
        fiber: 4.5,
        sugars: 0,
        saturatedFat: 5.5,
        salt: 0,
      },
      "nutriscore-2023",
    );
    assert.ok(capped);
    const proteinPillar = capped.pillars.find((p) => p.key === "protein");
    assert.equal(proteinPillar?.points, 0);
    assert.ok(proteinPillar?.valueLabel.includes("capped"));
    assert.equal(capped.score, 11 - 2);
    assert.equal(capped.grade, "C");

    // N = 10 does NOT cap protein: satFat 4.5g -> 4 pts => N = 10, protein 20g -> 7 pts
    const uncapped = computeMealNutriScore(
      {
        kcal: 500,
        protein: 20,
        fat: 25,
        carbs: 40,
        totalGrams: 100,
        fiber: 4.5,
        sugars: 0,
        saturatedFat: 4.5,
        salt: 0,
      },
      "nutriscore-2023",
    );
    assert.ok(uncapped);
    assert.equal(uncapped.pillars.find((p) => p.key === "protein")?.points, 7);
    assert.equal(uncapped.score, 10 - (2 + 7));
    assert.equal(uncapped.grade, "B");
  });

  test("System 2 (nutriscore-2023): tracks missing optional nutrients as estimated", () => {
    const res = computeMealNutriScore(
      { kcal: 300, protein: 20, fat: 10, carbs: 30, totalGrams: 200 },
      "nutriscore-2023",
    );
    assert.ok(res);
    assert.equal(res.isEstimated, true);
    assert.deepEqual(res.missingNutrients, ["fiber", "sugars", "saturatedFat", "salt"]);
  });

  test("System 2 (nutriscore-2023): grade boundaries A(<=0), B(1..2), C(3..10), D(11..18), E(>=19)", () => {
    // Score 0 -> A (energy 80 kcal = 334.72 kJ -> 0 pts, all 0)
    const a = computeMealNutriScore(
      { kcal: 80, protein: 0, fat: 0, carbs: 20, totalGrams: 100, fiber: 0, sugars: 0, saturatedFat: 0, salt: 0 },
      "nutriscore-2023",
    );
    assert.equal(a?.score, 0);
    assert.equal(a?.grade, "A");

    // Score 2 -> B (satFat 2.5 -> 2 pts)
    const b = computeMealNutriScore(
      { kcal: 80, protein: 0, fat: 3, carbs: 10, totalGrams: 100, fiber: 0, sugars: 0, saturatedFat: 2.5, salt: 0 },
      "nutriscore-2023",
    );
    assert.equal(b?.score, 2);
    assert.equal(b?.grade, "B");

    // Score 3 -> C (satFat 3.5 -> 3 pts)
    const c = computeMealNutriScore(
      { kcal: 80, protein: 0, fat: 4, carbs: 10, totalGrams: 100, fiber: 0, sugars: 0, saturatedFat: 3.5, salt: 0 },
      "nutriscore-2023",
    );
    assert.equal(c?.score, 3);
    assert.equal(c?.grade, "C");

    // Score 11 -> D (satFat 10.5 -> 10 pts, sugars 4 -> 1 pt => N=11)
    const d = computeMealNutriScore(
      { kcal: 80, protein: 0, fat: 11, carbs: 10, totalGrams: 100, fiber: 0, sugars: 4, saturatedFat: 10.5, salt: 0 },
      "nutriscore-2023",
    );
    assert.equal(d?.score, 11);
    assert.equal(d?.grade, "D");

    // Score 19 -> E (satFat 10.5 -> 10 pts, salt 2.0 -> 9 pts => N=19)
    const e = computeMealNutriScore(
      { kcal: 80, protein: 0, fat: 11, carbs: 10, totalGrams: 100, fiber: 0, sugars: 0, saturatedFat: 10.5, salt: 2.0 },
      "nutriscore-2023",
    );
    assert.equal(e?.score, 19);
    assert.equal(e?.grade, "E");
  });

  test("System 2 (nutriscore-2023): exact-boundary salt thresholds across meal weights avoid float noise", () => {
    const thresholds = [
      0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 2.6, 2.8, 3.0, 3.2, 3.4, 3.6, 3.8, 4.0,
    ];
    for (const weight of [100, 150, 300, 333]) {
      for (let i = 0; i < thresholds.length; i += 1) {
        const threshold = thresholds[i]!;
        const salt = (threshold * weight) / 100;
        const res = computeMealNutriScore(
          {
            kcal: 50,
            protein: 0,
            fat: 0,
            carbs: 10,
            totalGrams: weight,
            fiber: 0,
            sugars: 0,
            saturatedFat: 0,
            salt,
          },
          "nutriscore-2023",
        );
        assert.ok(res);
        const saltPts = res.pillars.find((p) => p.key === "salt")?.points;
        assert.equal(saltPts, i, `expected ${i} salt pts at exact boundary ${threshold}g/100g (${weight}g meal)`);
      }
    }
  });

  test("aggregateMealNutriScoreInput sums fields, tracks partialNutrients on caloric items, and marks scores estimated", () => {
    const agg = aggregateMealNutriScoreInput([
      { kcal: 200, protein: 20, fat: 5, carbs: 15, totalGrams: 150, fiber: 4 },
      { kcal: 150, protein: 10, fat: 4, carbs: 18, totalGrams: 100, sugars: 6 },
    ]);
    assert.deepEqual(agg, {
      kcal: 350,
      protein: 30,
      fat: 9,
      carbs: 33,
      totalGrams: 250,
      fiber: 4,
      sugars: 6,
      partialNutrients: ["fiber", "sugars"],
    });
    assert.equal("saturatedFat" in agg, false);
    assert.equal("salt" in agg, false);

    // Zero-kcal items (e.g. water) omitting extended nutrients do NOT trigger partialNutrients.
    const withWater = aggregateMealNutriScoreInput([
      { kcal: 420, protein: 30, fat: 7, carbs: 58, totalGrams: 360, fiber: 11, sugars: 5, saturatedFat: 1, salt: 0.2 },
      { kcal: 0, protein: 0, fat: 0, carbs: 0, totalGrams: 250 },
    ]);
    assert.equal("partialNutrients" in withWater, false);

    // Satiety with partially missing fiber: marks isEstimated + missingNutrients=["fiber"], uses logged fiber, NO B cap.
    const partialHighFiberMeal = aggregateMealNutriScoreInput([
      { kcal: 300, protein: 28, fat: 5, carbs: 35, totalGrams: 300, fiber: 12 },
      { kcal: 120, protein: 12, fat: 2, carbs: 13, totalGrams: 120 },
    ]);
    const satietyPartial = computeMealNutriScore(partialHighFiberMeal, "satiety");
    assert.ok(satietyPartial);
    assert.equal(satietyPartial.isEstimated, true);
    assert.deepEqual(satietyPartial.missingNutrients, ["fiber"]);
    assert.equal(satietyPartial.grade, "A");

    // Nutri-Score 2023 marks both undefined and partially covered nutrients as missing + estimated.
    const nsPartial = computeMealNutriScore(agg, "nutriscore-2023");
    assert.ok(nsPartial);
    assert.equal(nsPartial.isEstimated, true);
    assert.deepEqual(nsPartial.missingNutrients, ["fiber", "sugars", "saturatedFat", "salt"]);
  });
});
