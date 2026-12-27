import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeEntryNutrition } from "./nutrition";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import {
  BAKERS_DEFAULT_OIL_PER_100G,
  BAKERS_DEFAULT_SALT_PER_100G,
  BAKERS_DEFAULT_SUGAR_PER_100G,
  BAKERS_DEFAULT_YEAST_PER_100G,
  BAKERS_RECIPE_TEMPLATES,
  computeBakersDough,
  computeRecipeNutrition,
  convertYeastGrams,
  RecipeSchema,
  recipeToFoodItem,
  scaleStandardRecipe,
  StandardRecipeSchema,
} from "./recipes";
import type { BakersRecipe, StandardRecipe } from "./recipes";
import { FoodItemSchema } from "./schemas";
import { SyncEntityTypeSchema } from "./sync";

const CHICKEN_BOWL_RECIPE: StandardRecipe = {
  kind: "standard",
  id: "recipe-chicken-bowl",
  name: "Chicken & Basmati Bowl",
  ingredients: [
    {
      id: "ing-chicken",
      foodId: "pl-piers-z-kurczaka",
      name: "Chicken breast raw",
      source: "polish-staples",
      per100g: { kcal: 110, protein: 21.5, fat: 1.3, carbs: 0 },
      grams: 600,
    },
    {
      id: "ing-rice",
      foodId: "pl-ryz-basmati",
      name: "Basmati rice dry",
      source: "polish-staples",
      per100g: { kcal: 350, protein: 8, fat: 0.583333, carbs: 78 },
      grams: 240,
    },
    {
      id: "ing-oil",
      foodId: "pl-oliwa-z-oliwek",
      name: "Olive oil",
      source: "polish-staples",
      per100g: { kcal: 885, protein: 0, fat: 100, carbs: 0 },
      grams: 20,
    },
  ],
  servingsCount: 4,
  servingLabel: "bowl",
  cookedWeightGrams: 1200,
  updatedAt: "2026-12-27T10:00:00.000Z",
};

describe("recipes & baker's mode", () => {
  test("SyncEntityTypeSchema accepts 'recipe'", () => {
    assert.equal(SyncEntityTypeSchema.parse("recipe"), "recipe");
  });

  test("curated Polish baking staples exist in POLISH_FOOD_STAPLES", () => {
    const expectedIds = [
      "pl-maka-pszenna-00",
      "pl-maka-pszenna-550",
      "pl-maka-pszenna-750",
      "pl-maka-zytnia-2000",
      "pl-semolina",
      "pl-woda",
      "pl-sol",
      "pl-drozdze-suszone",
      "pl-drozdze-swieze",
      "pl-passata-pomidorowa",
      "pl-zakwas-chlebowy",
    ];
    for (const id of expectedIds) {
      const food = POLISH_FOOD_STAPLES.find((item) => item.id === id);
      assert.ok(food, `Expected staple ${id} to exist`);
      assert.doesNotThrow(() => FoodItemSchema.parse(food));
    }
    const water = POLISH_FOOD_STAPLES.find((item) => item.id === "pl-woda");
    assert.equal(water?.per100g.kcal, 0);
    const salt = POLISH_FOOD_STAPLES.find((item) => item.id === "pl-sol");
    assert.equal(salt?.per100g.kcal, 0);
    assert.equal(salt?.per100g.salt, 100);
  });

  test("Worked Example 1: Standard Recipe with cooked weight & gram logging (Chicken & Basmati Bowl)", () => {
    assert.doesNotThrow(() => RecipeSchema.parse(CHICKEN_BOWL_RECIPE));

    const nutrition = computeRecipeNutrition(CHICKEN_BOWL_RECIPE);
    assert.equal(nutrition.rawWeightGrams, 860);
    assert.equal(nutrition.finishedWeightGrams, 1200);
    assert.equal(nutrition.servingsCount, 4);
    assert.equal(nutrition.gramsPerServing, 300);

    assert.deepEqual(nutrition.batchMacros, {
      kcal: 1677,
      protein: 148.2,
      fat: 29.2,
      carbs: 187.2,
    });
    assert.deepEqual(nutrition.perServingMacros, {
      kcal: 419,
      protein: 37.1,
      fat: 7.3,
      carbs: 46.8,
    });
    assert.deepEqual(nutrition.per100gMacros, {
      kcal: 140,
      protein: 12.4,
      fat: 2.4,
      carbs: 15.6,
    });

    // User weighs 250 g onto their plate
    const plate = computeEntryNutrition(nutrition.per100gMacros, 250);
    assert.equal(plate.kcal, 350);
    assert.equal(plate.protein, 31);
    assert.equal(plate.fat, 6);
    assert.equal(plate.carbs, 39);
  });

  test("Worked Example 2: Neapolitan Pizza 4x260g with 30% poolish", () => {
    const neapolitan = BAKERS_RECIPE_TEMPLATES[0]!;
    assert.equal(neapolitan.name, "Neapolitan Pizza (Poolish)");

    const dough = computeBakersDough(neapolitan.bakers);
    assert.equal(dough.totalDoughGrams, 1040);
    assert.ok(Math.abs(dough.totalFlourGrams - 619.0476) < 0.05);
    assert.ok(Math.abs(dough.totalWaterGrams - 402.381) < 0.05);
    assert.ok(Math.abs(dough.saltGrams - 17.333) < 0.05);
    assert.ok(Math.abs(dough.yeastGrams - 1.238) < 0.05);

    // Stage 1: Poolish (30% flour, 100% hydration, 100% yeast)
    assert.equal(dough.prefermentStage.enabled, true);
    assert.equal(dough.prefermentStage.type, "poolish");
    assert.ok(Math.abs((dough.prefermentStage.flours[0]?.grams ?? 0) - 185.714) < 0.05);
    assert.ok(Math.abs(dough.prefermentStage.waterGrams - 185.714) < 0.05);
    assert.ok(Math.abs(dough.prefermentStage.yeastGrams - 1.238) < 0.05);
    assert.ok(Math.abs(dough.prefermentStage.totalGrams - 372.667) < 0.05);

    // Stage 2: Final dough
    assert.ok(Math.abs((dough.finalDoughStage.flours[0]?.grams ?? 0) - 433.333) < 0.05);
    assert.ok(Math.abs(dough.finalDoughStage.waterGrams - 216.667) < 0.05);
    assert.ok(Math.abs(dough.finalDoughStage.saltGrams - 17.333) < 0.05);
    assert.equal(dough.finalDoughStage.yeastGrams, 0);
    assert.ok(Math.abs(dough.finalDoughStage.totalGrams - 1040) < 1e-6);

    // Baked dough weight at 12% bake loss
    assert.ok(Math.abs(dough.bakedUnitWeightGrams - 228.8) < 0.1);

    // Nutrition does not double-count preferment flour (batch flour ~2154 kcal + ~4 kcal yeast)
    assert.ok(dough.doughMacros.batch.kcal >= 2154 && dough.doughMacros.batch.kcal <= 2160);
    assert.ok(dough.doughMacros.perUnit.kcal >= 538 && dough.doughMacros.perUnit.kcal <= 541);

    // Full pizza vs dough-only nutrition
    const fullNutrition = computeRecipeNutrition(neapolitan, { bakersScope: "full" });
    const doughOnlyNutrition = computeRecipeNutrition(neapolitan, { bakersScope: "dough" });
    assert.ok(fullNutrition.perServingMacros.kcal > doughOnlyNutrition.perServingMacros.kcal + 250);
    assert.equal(fullNutrition.servingsCount, 4);
    assert.equal(doughOnlyNutrition.servingsCount, 4);

    // Fresh yeast override converts 0.2% IDY -> 0.6% fresh (~3.7 g for ~619 g flour)
    const freshDough = computeBakersDough(neapolitan.bakers, { yeastType: "fresh" });
    assert.ok(Math.abs(freshDough.yeastGrams - 3.71) < 0.05);
  });

  test("convertYeastGrams converts accurately between IDY, ADY, and Fresh", () => {
    assert.equal(convertYeastGrams(1, "idy", "ady"), 1.25);
    assert.equal(convertYeastGrams(1, "idy", "fresh"), 3);
    assert.equal(convertYeastGrams(1.25, "ady", "idy"), 1);
    assert.equal(convertYeastGrams(3, "fresh", "idy"), 1);
    assert.ok(Math.abs(convertYeastGrams(3, "fresh", "ady") - 1.25) < 1e-9);
    assert.equal(convertYeastGrams(2.5, "ady", "ady"), 2.5);
  });

  test("biga, levain, direct dough, and totalFlourGrams override splits", () => {
    const direct = BAKERS_RECIPE_TEMPLATES[1]!;
    const directDough = computeBakersDough(direct.bakers);
    assert.equal(directDough.prefermentStage.enabled, false);
    assert.equal(directDough.prefermentStage.totalGrams, 0);
    assert.equal(directDough.finalDoughStage.prefermentGrams, 0);
    assert.ok(Math.abs(directDough.finalDoughStage.totalGrams - 1000) < 1e-6);

    const biga = BAKERS_RECIPE_TEMPLATES[2]!;
    const bigaDough = computeBakersDough(biga.bakers);
    assert.equal(bigaDough.prefermentStage.enabled, true);
    assert.equal(bigaDough.prefermentStage.type, "biga");
    assert.equal(bigaDough.prefermentStage.flours.length, 2);
    // 50% biga at 50% hydration -> prefWater = 0.25 * totalFlour, finalWater = 0.50 * totalFlour
    assert.ok(Math.abs(bigaDough.prefermentStage.waterGrams - bigaDough.totalFlourGrams * 0.25) < 1e-6);
    assert.ok(Math.abs(bigaDough.finalDoughStage.waterGrams - bigaDough.totalFlourGrams * 0.5) < 1e-6);

    const sourdough = BAKERS_RECIPE_TEMPLATES[3]!;
    const sourdoughResult = computeBakersDough(sourdough.bakers);
    assert.equal(sourdoughResult.prefermentStage.enabled, true);
    assert.equal(sourdoughResult.prefermentStage.type, "levain");
    assert.equal(sourdoughResult.yeastGrams, 0);
    assert.equal(sourdoughResult.prefermentStage.yeastGrams, 0);
    assert.ok(Math.abs(sourdoughResult.totalDoughGrams - 900) < 1e-6);

    // Scale by available flour (e.g. 500 g flour)
    const byFlour = computeBakersDough(direct.bakers, { totalFlourGrams: 500 });
    assert.equal(byFlour.totalFlourGrams, 500);
    assert.ok(Math.abs(byFlour.totalWaterGrams - 310) < 1e-6);
    assert.ok(Math.abs(byFlour.unitCount * byFlour.unitWeightGrams - byFlour.totalDoughGrams) < 1e-6);
  });

  test("whole-batch toppings scale with batch and preserve per-unit kcal when unitCount changes", () => {
    const recipe: BakersRecipe = {
      ...BAKERS_RECIPE_TEMPLATES[1]!,
      bakers: {
        ...BAKERS_RECIPE_TEMPLATES[1]!.bakers,
        unitCount: 4,
        toppingsScope: "whole-batch",
        toppings: [
          {
            id: "t1",
            foodId: "pl-passata-pomidorowa",
            name: "Passata",
            source: "polish-staples",
            per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2 },
            grams: 400,
          },
          {
            id: "t2",
            foodId: "pl-mozzarella",
            name: "Mozzarella",
            source: "polish-staples",
            per100g: { kcal: 254, protein: 18.5, fat: 19.5, carbs: 1.2 },
            grams: 360,
          },
        ],
      },
    };
    const baseDough = computeBakersDough(recipe.bakers);
    assert.equal(baseDough.toppingsBatch[0]?.batchGrams, 400);
    assert.equal(baseDough.toppingsBatch[0]?.perUnitGrams, 100);
    assert.equal(baseDough.toppingsBatch[1]?.batchGrams, 360);
    assert.equal(baseDough.toppingsBatch[1]?.perUnitGrams, 90);

    const doubled = computeBakersDough(recipe.bakers, { unitCount: 8 });
    assert.equal(doubled.toppingsBatch[0]?.batchGrams, 800);
    assert.equal(doubled.toppingsBatch[0]?.perUnitGrams, 100);
    assert.equal(doubled.toppingsBatch[1]?.batchGrams, 720);
    assert.equal(doubled.toppingsBatch[1]?.perUnitGrams, 90);
    assert.equal(doubled.fullMacros.perUnit.kcal, baseDough.fullMacros.perUnit.kcal);
  });

  test("scaleStandardRecipe supports multiplier, servings, weight, and anchor without mutating input", () => {
    const originalChickenGrams = CHICKEN_BOWL_RECIPE.ingredients[0]!.grams;

    const byMult = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, { kind: "multiplier", value: 1.5 });
    assert.equal(byMult.multiplier, 1.5);
    assert.equal(byMult.servingsCount, 6);
    assert.equal(byMult.cookedWeightGrams, 1800);
    assert.equal(byMult.ingredients[0]?.grams, 900);
    assert.equal(byMult.ingredients[1]?.grams, 360);
    assert.equal(byMult.ingredients[2]?.grams, 30);

    const byServings = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, { kind: "servings", value: 6 });
    assert.equal(byServings.multiplier, 1.5);
    assert.equal(byServings.ingredients[0]?.grams, 900);

    const byWeight = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, { kind: "weight", grams: 1500 });
    assert.equal(byWeight.multiplier, 1.25);
    assert.equal(byWeight.cookedWeightGrams, 1500);
    assert.equal(byWeight.ingredients[0]?.grams, 750);

    const byAnchor = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, {
      kind: "anchor",
      ingredientId: "ing-chicken",
      grams: 450,
    });
    assert.equal(byAnchor.multiplier, 0.75);
    assert.equal(byAnchor.ingredients[0]?.grams, 450);
    assert.equal(byAnchor.ingredients[1]?.grams, 180);
    assert.equal(byAnchor.ingredients[2]?.grams, 15);

    // Input was not mutated
    assert.equal(CHICKEN_BOWL_RECIPE.ingredients[0]!.grams, originalChickenGrams);
  });

  test("recipeToFoodItem builds valid FoodItems with serving, slice, 100g, and g options", () => {
    const standardFood = recipeToFoodItem(CHICKEN_BOWL_RECIPE);
    assert.doesNotThrow(() => FoodItemSchema.parse(standardFood));
    assert.equal(standardFood.id, "recipe:recipe-chicken-bowl");
    assert.equal(standardFood.servings.map((s) => s.id).join(","), "serving,100g,g");
    assert.equal(standardFood.servings[0]?.grams, 300);

    const neapolitan = BAKERS_RECIPE_TEMPLATES[0]!;
    const fullFood = recipeToFoodItem(neapolitan, { bakersScope: "full" });
    const doughFood = recipeToFoodItem(neapolitan, { bakersScope: "dough" });
    assert.doesNotThrow(() => FoodItemSchema.parse(fullFood));
    assert.doesNotThrow(() => FoodItemSchema.parse(doughFood));
    assert.equal(fullFood.id, "recipe:template-neapolitan-poolish");
    assert.equal(doughFood.id, "recipe:template-neapolitan-poolish:dough");
    assert.equal(fullFood.servings.map((s) => s.id).join(","), "serving,slice,100g,g");
    assert.ok(fullFood.servings[0]!.grams > doughFood.servings[0]!.grams);
  });

  test("all BAKERS_RECIPE_TEMPLATES validate cleanly against RecipeSchema", () => {
    assert.equal(BAKERS_RECIPE_TEMPLATES.length, 4);
    for (const template of BAKERS_RECIPE_TEMPLATES) {
      assert.doesNotThrow(() => RecipeSchema.parse(template));
      const nutrition = computeRecipeNutrition(template);
      assert.ok(nutrition.batchMacros.kcal > 0);
      assert.ok(nutrition.perServingMacros.kcal > 0);
      assert.ok(nutrition.per100gMacros.kcal > 0);
    }
  });

  test("computeRecipeNutrition ignores cookedWeightGrams for dough-only scope when toppings exist", () => {
    const neapolitan = BAKERS_RECIPE_TEMPLATES[0]!;
    const withCookedWeight: BakersRecipe = {
      ...neapolitan,
      cookedWeightGrams: 1600,
    };

    const dough = computeBakersDough(withCookedWeight.bakers);
    const fullNutr = computeRecipeNutrition(withCookedWeight, { bakersScope: "full" });
    const doughOnlyNutr = computeRecipeNutrition(withCookedWeight, { bakersScope: "dough" });

    assert.equal(fullNutr.finishedWeightGrams, 1600);
    assert.equal(doughOnlyNutr.finishedWeightGrams, dough.bakedDoughWeightGrams);
    assert.ok(doughOnlyNutr.finishedWeightGrams < fullNutr.finishedWeightGrams);
    // Dough-only per-100g density uses baked dough weight (~915.2 g), not the 1600 g full pizza+toppings weight
    const expectedDoughKcalPer100g = Math.round((doughOnlyNutr.batchMacros.kcal * 100) / dough.bakedDoughWeightGrams);
    assert.ok(Math.abs(doughOnlyNutr.per100gMacros.kcal - expectedDoughKcalPer100g) <= 1);
    assert.ok(doughOnlyNutr.per100gMacros.kcal > 200);

    // Without toppings, cookedWeightGrams still applies to dough-only scope
    const untopped: BakersRecipe = {
      ...BAKERS_RECIPE_TEMPLATES[3]!,
      cookedWeightGrams: 740,
    };
    const untoppedDoughNutr = computeRecipeNutrition(untopped, { bakersScope: "dough" });
    assert.equal(untoppedDoughNutr.finishedWeightGrams, 740);
  });

  test("scaleStandardRecipe clamps extreme downscaling so result stays StandardRecipeSchema-valid", () => {
    const scaled = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, {
      kind: "anchor",
      ingredientId: "ing-chicken",
      grams: 1,
    });

    assert.ok(scaled.servingsCount >= 0.01);
    assert.ok(scaled.cookedWeightGrams !== undefined && scaled.cookedWeightGrams >= 1);
    for (const ing of scaled.ingredients) {
      assert.ok(ing.grams >= 0.1);
    }

    const candidate: StandardRecipe = {
      ...CHICKEN_BOWL_RECIPE,
      servingsCount: scaled.servingsCount,
      cookedWeightGrams: scaled.cookedWeightGrams,
      ingredients: scaled.ingredients,
    };
    assert.doesNotThrow(() => StandardRecipeSchema.parse(candidate));

    // Even more extreme multiplier (e.g. 0.0001) still stays schema-valid
    const tiny = scaleStandardRecipe(CHICKEN_BOWL_RECIPE, { kind: "multiplier", value: 0.0001 });
    assert.equal(tiny.servingsCount, 0.01);
    assert.equal(tiny.cookedWeightGrams, 1);
    assert.ok(tiny.ingredients.every((ing) => ing.grams >= 0.1));
    assert.doesNotThrow(() =>
      StandardRecipeSchema.parse({
        ...CHICKEN_BOWL_RECIPE,
        servingsCount: tiny.servingsCount,
        cookedWeightGrams: tiny.cookedWeightGrams,
        ingredients: tiny.ingredients,
      }),
    );
  });

  test("exports baker's default macro constants", () => {
    assert.equal(BAKERS_DEFAULT_SALT_PER_100G.salt, 100);
    assert.equal(BAKERS_DEFAULT_OIL_PER_100G.kcal, 884);
    assert.equal(BAKERS_DEFAULT_SUGAR_PER_100G.carbs, 100);
    assert.equal(BAKERS_DEFAULT_YEAST_PER_100G.idy.kcal, 325);
    assert.equal(BAKERS_DEFAULT_YEAST_PER_100G.ady.kcal, 325);
    assert.equal(BAKERS_DEFAULT_YEAST_PER_100G.fresh.kcal, 105);
  });

  test("preserves alcohol and computes carb-weighted glycemicIndex through computeRecipeNutrition and recipeToFoodItem", () => {
    const bolognese: StandardRecipe = {
      kind: "standard",
      id: "rec-bolognese-wine",
      name: "Beef Bolognese with Red Wine",
      servingsCount: 4,
      servingLabel: "portion",
      cookedWeightGrams: 800,
      ingredients: [
        {
          id: "ing-beef",
          foodId: "pl-mielone-wolowe",
          name: "Lean Ground Beef",
          source: "polish-staples",
          per100g: { kcal: 176, protein: 20.4, fat: 10.2, carbs: 0 },
          glycemicIndex: 0,
          grams: 400,
        },
        {
          id: "ing-passata",
          foodId: "pl-passata-pomidorowa",
          name: "Tomato Passata",
          source: "polish-staples",
          per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2, fiber: 1.2, sugars: 3.6 },
          glycemicIndex: 38,
          grams: 400,
        },
        {
          id: "ing-wine",
          foodId: "pl-wino-czerwone",
          name: "Dry Red Wine",
          source: "polish-staples",
          per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 10.3 },
          glycemicIndex: 15,
          grams: 200,
        },
      ],
      updatedAt: "2026-12-27T12:00:00.000Z",
    };

    const nutr = computeRecipeNutrition(bolognese);
    assert.equal(nutr.batchMacros.alcohol, 20.6);
    assert.equal(nutr.perServingMacros.alcohol, 5.2);
    assert.equal(nutr.per100gMacros.alcohol, 2.6);

    const foodItem = recipeToFoodItem(bolognese);
    assert.equal(foodItem.per100g.alcohol, 2.6);
    // Carb-weighted GI: passata = 16.8g * 38 = 638.4, wine = 5.2g * 15 = 78 -> 716.4 / 22 = 32.56 -> 33
    assert.equal(foodItem.glycemicIndex, 33);

    // Baker's templates also carry carb-weighted GI onto recipeToFoodItem
    const pizzaFood = recipeToFoodItem(BAKERS_RECIPE_TEMPLATES[0]!);
    assert.ok(pizzaFood.glycemicIndex !== undefined && pizzaFood.glycemicIndex > 50 && pizzaFood.glycemicIndex <= 75);
  });
});
