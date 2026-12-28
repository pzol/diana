import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeDailyGlycemicSummary, computeMealGlycemicSummary } from "./glycemicIndex";
import { explainMealInsights, getGlycemicLoadImpactNote, getNutriScorePillarHint } from "./mealInsights";
import { computeMealNutriScore, type NutriScorePillar } from "./nutriScore";

describe("explainMealInsights", () => {
  test("worked example: Biscoff cookie (Satiety D~ 26/100 + ~GI 68 Med / GL 4.8 Low, unknown fiber)", () => {
    const nutriScore = computeMealNutriScore({ kcal: 44, protein: 1, fat: 2, carbs: 7, totalGrams: 9 }, "satiety");
    assert.ok(nutriScore);
    assert.equal(nutriScore.grade, "D");
    assert.equal(nutriScore.score, 26);
    assert.equal(nutriScore.isEstimated, true);

    const mealGlycemic = computeMealGlycemicSummary([
      {
        name: "Biscoff Europe's Favourite Cookie With Coffee",
        totalGrams: 9,
        carbs: 7,
        kcal: 44,
        protein: 1,
        fat: 2,
      },
    ]);
    assert.ok(mealGlycemic);
    assert.equal(mealGlycemic.mealGI, 68);
    assert.equal(mealGlycemic.giBand, "medium");
    assert.equal(mealGlycemic.mealGL, 4.8);
    assert.equal(mealGlycemic.glBand, "low");

    const explanation = explainMealInsights({
      mode: "meal",
      nutriScore,
      mealGlycemic,
    });

    assert.equal(
      explanation.headline,
      "Low satiety score — high calorie density, little protein, and unknown fiber, though the small portion keeps glycemic load low.",
    );

    assert.equal(explanation.positives.length, 1);
    assert.equal(explanation.positives[0]?.key, "glycemic-small-portion-low-gl");
    assert.match(explanation.positives[0]?.detail ?? "", /7g/);
    assert.match(explanation.positives[0]?.detail ?? "", /medium GI \(~68\)/);

    assert.deepEqual(
      explanation.negatives.map((d) => d.key),
      ["satiety-density-high", "satiety-protein-low", "satiety-fiber-missing"],
    );
    assert.match(explanation.negatives[0]?.detail ?? "", /489 kcal\/100 g/);
    assert.match(explanation.negatives[1]?.detail ?? "", /2\.3 g\/100 kcal/);
    assert.match(explanation.negatives[2]?.detail ?? "", /capping the grade at B/);

    assert.equal(explanation.glImpactNote, getGlycemicLoadImpactNote("low", "meal"));
    assert.equal(
      explanation.giGlPrimer,
      "GI is how fast carbs raise blood sugar; GL factors in portion size to show the real impact.",
    );
    assert.equal(explanation.glScaleLabel, "Meal GL: Low ≤ 10 · Med 11–19 · High ≥ 20");
  });

  test("high-scoring multi-item meal: Satiety A + Low GI / Med GL with dominant carb driver (>= 50% share)", () => {
    const nutriScore = computeMealNutriScore(
      { kcal: 420, protein: 46, fat: 6, carbs: 44, fiber: 8.5, totalGrams: 450 },
      "satiety",
    );
    assert.ok(nutriScore);
    assert.equal(nutriScore.grade, "A");

    const mealGlycemic = computeMealGlycemicSummary([
      {
        name: "Chicken breast",
        totalGrams: 150,
        carbs: 0,
        kcal: 165,
        protein: 35,
        fat: 3,
      },
      {
        name: "Broccoli",
        totalGrams: 150,
        carbs: 7,
        fiber: 4,
        kcal: 50,
        protein: 4,
        fat: 0.5,
      },
      {
        name: "Brown rice",
        totalGrams: 150,
        carbs: 37,
        fiber: 4.5,
        kcal: 205,
        protein: 7,
        fat: 2.5,
      },
    ]);
    assert.ok(mealGlycemic);
    assert.equal(mealGlycemic.giBand, "low");
    assert.equal(mealGlycemic.glBand, "medium");

    const explanation = explainMealInsights({
      mode: "meal",
      nutriScore,
      mealGlycemic,
    });

    assert.match(explanation.headline, /^Strong satiety score — driven by /);
    assert.match(explanation.headline, /moderate glycemic load\.$/);
    assert.ok(explanation.positives.length <= 3 && explanation.positives.length >= 2);
    assert.equal(explanation.positives[0]?.key, "satiety-protein-high");

    const negKeys = explanation.negatives.map((d) => d.key);
    assert.ok(negKeys.includes("glycemic-large-portion-gl"));
    assert.ok(negKeys.includes("glycemic-top-carb-driver"));
    const topDriver = explanation.negatives.find((d) => d.key === "glycemic-top-carb-driver");
    assert.match(topDriver?.title ?? "", /Brown rice/);
    assert.match(topDriver?.detail ?? "", /84% of available carbs/);
  });

  test("Satiety macro balance penalties distinguish refined carbs/sugars vs skewed fat share", () => {
    // High refined carbs + sugars -> negative balance points (< 0)
    const sugary = computeMealNutriScore(
      { kcal: 300, protein: 2, fat: 1, carbs: 72, fiber: 0.5, sugars: 55, totalGrams: 100 },
      "satiety",
    );
    assert.ok(sugary);
    const sugaryExp = explainMealInsights({ mode: "meal", nutriScore: sugary });
    const penaltyDriver = sugaryExp.negatives.find((d) => d.key === "satiety-balance-penalty");
    assert.ok(penaltyDriver);
    assert.match(penaltyDriver.detail, /refined carbs or high sugars/i);

    // Skewed fat share (50% fat -> balancePts ~2.5, in [0, 4))
    const fatty = computeMealNutriScore(
      { kcal: 400, protein: 35, fat: 22.2, carbs: 15, fiber: 8, totalGrams: 350 },
      "satiety",
    );
    assert.ok(fatty);
    const fattyExp = explainMealInsights({ mode: "meal", nutriScore: fatty });
    const skewedDriver = fattyExp.negatives.find((d) => d.key === "satiety-balance-skewed");
    assert.ok(skewedDriver);
    assert.match(skewedDriver.detail, /15–35% window/);
  });

  test("Nutri-Score 2023 (EU) with high negative pillars and protein cap at 11+ negative points", () => {
    const nutriScore = computeMealNutriScore(
      {
        kcal: 480,
        protein: 14,
        fat: 26,
        carbs: 48,
        fiber: 4.5,
        sugars: 28,
        saturatedFat: 9,
        salt: 1.5,
        totalGrams: 100,
      },
      "nutriscore-2023",
    );
    assert.ok(nutriScore);
    assert.equal(nutriScore.system, "nutriscore-2023");
    const proteinPillar = nutriScore.pillars.find((p) => p.key === "protein");
    assert.ok(proteinPillar?.valueLabel.includes("(capped)"));

    const explanation = explainMealInsights({
      mode: "meal",
      nutriScore,
    });

    assert.match(explanation.headline, /Nutri-Score \([DE]\)/);
    assert.equal(explanation.negatives.length, 3);
    assert.ok(explanation.negatives.some((d) => d.key === "ns2023-sugars-high"));
    // Fiber is 4.5 g/100 g -> 2 pts -> positive driver
    assert.ok(explanation.positives.some((d) => d.key === "ns2023-fiber-good"));
    assert.equal(explanation.glImpactNote, null);
    assert.equal(explanation.giGlPrimer, null);
    assert.equal(explanation.glScaleLabel, null);
  });

  test("regression: 25% fat with refined-sugar penalty (0/10) blames sugar penalty, and 0% fat does not claim 15–35% window", () => {
    // 25% fat (10/10 base) minus 10 refined-sugar penalty = 0/10
    const sweetWithModerateFat = computeMealNutriScore(
      { kcal: 360, protein: 4, fat: 10, carbs: 63, fiber: 0.5, sugars: 40, totalGrams: 120 },
      "satiety",
    );
    assert.ok(sweetWithModerateFat);
    const balancePillar = sweetWithModerateFat.pillars.find((p) => p.key === "balance");
    assert.equal(balancePillar?.points, 0);
    const sweetExp = explainMealInsights({ mode: "meal", nutriScore: sweetWithModerateFat });
    const penaltyDriver = sweetExp.negatives.find((d) => d.key === "satiety-balance-penalty");
    assert.ok(penaltyDriver);
    assert.match(penaltyDriver.detail, /refined carbs or high sugars/i);
    assert.ok(!sweetExp.negatives.some((d) => d.detail.includes("outside the ideal 15–35%")));

    // 0% fat (8/10) should not falsely claim "within the ideal 15–35% fat window"
    const zeroFat = computeMealNutriScore(
      { kcal: 200, protein: 10, fat: 0, carbs: 40, fiber: 2, totalGrams: 100 },
      "satiety",
    );
    assert.ok(zeroFat);
    const zeroFatExp = explainMealInsights({ mode: "meal", nutriScore: zeroFat });
    const balanceGood = zeroFatExp.positives.find((d) => d.key === "satiety-balance-good");
    assert.ok(balanceGood);
    assert.equal(balanceGood.title, "Low-fat macro profile");
    assert.ok(!balanceGood.detail.includes("15–35%"));
  });

  test("regression: partial carb coverage suppresses reassuring low-GL claims", () => {
    const partialDaily = {
      dailyGL: 4.3,
      glBand: "low" as const,
      totalAvailableCarbs: 212,
      coveredAvailableCarbs: 12,
      carbCoveragePct: 6,
      isEstimated: false,
    };
    const dailyExp = explainMealInsights({ mode: "daily", dailyGlycemic: partialDaily });
    assert.equal(dailyExp.positives.length, 0);
    assert.match(dailyExp.headline, /Partial GI coverage \(6%\)/);
    assert.match(dailyExp.glImpactNote ?? "", /Only 6% of available carbs had GI data/);

    const partialMeal = {
      mealGI: 55,
      mealGL: 6.7,
      giBand: "low" as const,
      glBand: "low" as const,
      totalAvailableCarbs: 61.1,
      coveredAvailableCarbs: 12.2,
      carbCoveragePct: 20,
      isEstimated: true,
      items: [],
    };
    const mealExp = explainMealInsights({ mode: "meal", mealGlycemic: partialMeal });
    assert.equal(mealExp.positives.length, 0);
    assert.match(mealExp.headline, /Partial GI coverage \(20%\)/);
    assert.match(mealExp.glImpactNote ?? "", /Only 20% of available carbs had GI data/);
  });

  test("regression: Nutri-Score 2023 protein cap is ignored when protein <= 2.4 g/100g (e.g. butter)", () => {
    const butter = computeMealNutriScore(
      {
        kcal: 717,
        protein: 0.7,
        fat: 81,
        carbs: 0.1,
        fiber: 0,
        sugars: 0.1,
        saturatedFat: 51,
        salt: 0.02,
        totalGrams: 100,
      },
      "nutriscore-2023",
    );
    assert.ok(butter);
    const butterExp = explainMealInsights({ mode: "meal", nutriScore: butter });
    assert.ok(!butterExp.negatives.some((d) => d.key === "ns2023-protein-capped"));
    assert.ok(!butterExp.headline.includes("capped protein"));

    // When protein > 2.4 g/100g and only 2 negative pillars hit >= 3 pts, protein cap is reported
    const cheese = computeMealNutriScore(
      {
        kcal: 320,
        protein: 22,
        fat: 25,
        carbs: 1,
        fiber: 0,
        sugars: 0.5,
        saturatedFat: 12,
        salt: 0.4,
        totalGrams: 100,
      },
      "nutriscore-2023",
    );
    assert.ok(cheese);
    const cheeseExp = explainMealInsights({ mode: "meal", nutriScore: cheese });
    assert.ok(cheeseExp.negatives.some((d) => d.key === "ns2023-protein-capped"));
  });

  test("regression: C-grade calorie-dense meal headline reads grammatically and no NaN/undefined appears", () => {
    const cGrade = computeMealNutriScore(
      { kcal: 420, protein: 26, fat: 18, carbs: 38, fiber: 3, totalGrams: 100 },
      "satiety",
    );
    assert.ok(cGrade);
    assert.equal(cGrade.grade, "C");
    const exp = explainMealInsights({ mode: "meal", nutriScore: cGrade });
    assert.ok(!exp.headline.includes("held back by very calorie-dense"));
    assert.ok(!exp.headline.includes("NaN") && !exp.headline.includes("undefined"));
    assert.ok(exp.positives.length <= 3 && exp.negatives.length <= 3);
  });

  test("daily mode handles Low, Medium, and High daily GL", () => {
    const lowDaily = computeDailyGlycemicSummary([
      { name: "Oats", totalGrams: 60, carbs: 36, fiber: 6, glycemicIndex: 55 },
    ]);
    assert.ok(lowDaily);
    assert.equal(lowDaily.glBand, "low");
    const lowExp = explainMealInsights({ mode: "daily", dailyGlycemic: lowDaily });
    assert.match(lowExp.headline, /Low daily glycemic load/);
    assert.equal(lowExp.positives[0]?.key, "glycemic-daily-low-gl");
    assert.equal(lowExp.negatives.length, 0);
    assert.equal(lowExp.glScaleLabel, "Daily GL: Low < 80 · Med 80–119 · High ≥ 120");
    assert.equal(lowExp.glImpactNote, getGlycemicLoadImpactNote("low", "daily"));

    const medDaily = computeDailyGlycemicSummary([
      { name: "Jasmine rice", totalGrams: 300, carbs: 120, glycemicIndex: 80 },
    ]);
    assert.ok(medDaily);
    assert.equal(medDaily.glBand, "medium");
    const medExp = explainMealInsights({ mode: "daily", dailyGlycemic: medDaily });
    assert.match(medExp.headline, /Moderate daily glycemic load/);
    assert.equal(medExp.negatives[0]?.key, "glycemic-daily-med-gl");
    assert.equal(medExp.glImpactNote, getGlycemicLoadImpactNote("medium", "daily"));

    const highDaily = computeDailyGlycemicSummary([
      { name: "Baguette", totalGrams: 350, carbs: 180, glycemicIndex: 85 },
    ]);
    assert.ok(highDaily);
    assert.equal(highDaily.glBand, "high");
    const highExp = explainMealInsights({ mode: "daily", dailyGlycemic: highDaily });
    assert.match(highExp.headline, /High daily glycemic load/);
    assert.equal(highExp.negatives[0]?.key, "glycemic-daily-high-gl");
    assert.equal(highExp.glImpactNote, getGlycemicLoadImpactNote("high", "daily"));
  });

  test("partial inputs: Nutri-Score only, Glycemic only, and neither", () => {
    const nutriOnlyScore = computeMealNutriScore(
      { kcal: 420, protein: 30, fat: 7, carbs: 58, fiber: 11, totalGrams: 360 },
      "satiety",
    );
    assert.ok(nutriOnlyScore);
    const nutriOnly = explainMealInsights({ mode: "meal", nutriScore: nutriOnlyScore });
    assert.match(nutriOnly.headline, /^Strong satiety score/);
    assert.ok(nutriOnly.positives.length > 0);
    assert.equal(nutriOnly.glImpactNote, null);
    assert.equal(nutriOnly.giGlPrimer, null);
    assert.equal(nutriOnly.glScaleLabel, null);

    const highGlMeal = computeMealGlycemicSummary([
      { name: "Jasmine rice", totalGrams: 250, carbs: 70, glycemicIndex: 80 },
    ]);
    assert.ok(highGlMeal);
    assert.equal(highGlMeal.giBand, "high");
    assert.equal(highGlMeal.glBand, "high");
    const glycemicOnly = explainMealInsights({ mode: "meal", mealGlycemic: highGlMeal });
    assert.match(glycemicOnly.headline, /^High glycemic impact/);
    assert.equal(glycemicOnly.negatives[0]?.key, "glycemic-fast-carbs-gl");
    assert.equal(glycemicOnly.glImpactNote, getGlycemicLoadImpactNote("high", "meal"));
    assert.equal(glycemicOnly.glScaleLabel, "Meal GL: Low ≤ 10 · Med 11–19 · High ≥ 20");

    const emptyMeal = explainMealInsights({ mode: "meal" });
    assert.equal(emptyMeal.headline, "Log foods with nutrition or carbohydrate data to see meal insights.");
    assert.deepEqual(emptyMeal.positives, []);
    assert.deepEqual(emptyMeal.negatives, []);
    assert.equal(emptyMeal.glImpactNote, null);
    assert.equal(emptyMeal.giGlPrimer, null);
    assert.equal(emptyMeal.glScaleLabel, null);

    const emptyDaily = explainMealInsights({ mode: "daily" });
    assert.equal(emptyDaily.headline, "Log foods with nutrition or carbohydrate data to see daily insights.");
  });
});

describe("getNutriScorePillarHint", () => {
  test("returns expected hints for all Satiety pillars", () => {
    const makePillar = (key: string, polarity: NutriScorePillar["polarity"] = "positive"): NutriScorePillar => ({
      key,
      label: key,
      valueLabel: "0",
      points: 0,
      maxPoints: 10,
      polarity,
    });

    assert.equal(getNutriScorePillarHint(makePillar("protein"), "satiety"), "Target ≥ 8 g/100 kcal");
    assert.equal(getNutriScorePillarHint(makePillar("fiber"), "satiety"), "Target ≥ 2.5 g/100 kcal");
    assert.equal(getNutriScorePillarHint(makePillar("density"), "satiety"), "Lower kcal/100 g scores higher");
    assert.equal(getNutriScorePillarHint(makePillar("balance", "balance"), "satiety"), "Ideal 15–35% fat");
  });

  test("returns expected hints for all Nutri-Score 2023 pillars including capped protein", () => {
    const makePillar = (
      key: string,
      polarity: NutriScorePillar["polarity"],
      valueLabel = "1.0 g/100 g",
    ): NutriScorePillar => ({
      key,
      label: key,
      valueLabel,
      points: 0,
      maxPoints: 10,
      polarity,
    });

    for (const key of ["energy", "saturatedFat", "sugars", "salt"]) {
      assert.equal(
        getNutriScorePillarHint(makePillar(key, "negative"), "nutriscore-2023"),
        "Lower is better (adds penalty)",
      );
    }
    assert.equal(
      getNutriScorePillarHint(makePillar("fiber", "positive"), "nutriscore-2023"),
      "Higher is better (subtracts penalty)",
    );
    assert.equal(
      getNutriScorePillarHint(makePillar("protein", "positive", "12.0 g/100 g"), "nutriscore-2023"),
      "Higher is better (subtracts penalty)",
    );
    assert.equal(
      getNutriScorePillarHint(makePillar("protein", "positive", "12.0 g/100 g (capped)"), "nutriscore-2023"),
      "Capped when negative points ≥ 11",
    );
  });
});

describe("getGlycemicLoadImpactNote", () => {
  test("returns distinct plain-language impact notes for all bands in meal and daily modes", () => {
    for (const mode of ["meal", "daily"] as const) {
      const low = getGlycemicLoadImpactNote("low", mode);
      const med = getGlycemicLoadImpactNote("medium", mode);
      const high = getGlycemicLoadImpactNote("high", mode);
      assert.ok(low.length > 20);
      assert.ok(med.length > 20);
      assert.ok(high.length > 20);
      assert.notEqual(low, med);
      assert.notEqual(med, high);
      assert.notEqual(low, high);
    }
  });
});
