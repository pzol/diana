import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { exportRecipesToCsv, parseRecipesCsv, RECIPE_CSV_HEADERS } from "./recipeCsv";
import { computeRecipeNutrition, type BakersRecipe, type StandardRecipe } from "./recipes";

const FIXED_NOW = "2026-12-27T18:00:00.000Z";

function makeStandardRecipe(): StandardRecipe {
  return {
    kind: "standard",
    id: "recipe-std-chili",
    name: 'High-Protein Chili, "Extra Spicy"',
    notes: "Simmer 45 min.\nServe with rice, lime.",
    servingsCount: 4,
    servingLabel: "bowl",
    cookedWeightGrams: 1420,
    updatedAt: FIXED_NOW,
    ingredients: [
      {
        id: "ing-1",
        foodId: "pl-beef-lean",
        name: "Wołowina mielona chuda",
        source: "custom",
        grams: 600,
        per100g: {
          kcal: 152,
          protein: 21.5,
          fat: 7.2,
          carbs: 0,
          fiber: 0,
          sugars: 0,
          saturatedFat: 2.9,
          salt: 0.18,
        },
      },
      {
        id: "ing-2",
        foodId: "pl-kidney-beans",
        name: "Fasola czerwona",
        source: "custom",
        grams: 480,
        per100g: {
          kcal: 108,
          protein: 7.8,
          fat: 0.5,
          carbs: 15.2,
          fiber: 6.4,
          sugars: 1.1,
          saturatedFat: 0.1,
          salt: 0.65,
        },
      },
      {
        id: "ing-3",
        foodId: "pl-passata",
        name: "Passata pomidorowa",
        source: "custom",
        grams: 500,
        per100g: {
          kcal: 32,
          protein: 1.5,
          fat: 0.2,
          carbs: 5.5,
          fiber: 1.4,
          sugars: 4.3,
          saturatedFat: 0,
          salt: 0.45,
        },
      },
    ],
  };
}

function makeBakersRecipe(): BakersRecipe {
  return {
    kind: "bakers",
    id: "recipe-bakers-neapolitan",
    name: "Neapolitan Poolish Pizza",
    notes: "24h cold ferment poolish, 48h bulk.",
    cookedWeightGrams: undefined,
    updatedAt: FIXED_NOW,
    bakers: {
      unitCount: 4,
      unitWeightGrams: 260,
      unitLabel: "pizza",
      slicesPerUnit: 8,
      flours: [
        {
          id: "flour-1",
          foodId: "pl-caputo-pizzeria",
          name: "Caputo Pizzeria 00",
          pct: 80,
          per100g: {
            kcal: 356,
            protein: 12.5,
            fat: 1,
            carbs: 72,
            fiber: 3,
            sugars: 1,
            saturatedFat: 0.2,
            salt: 0.01,
          },
        },
        {
          id: "flour-2",
          foodId: "pl-whole-wheat",
          name: "Mąka pełnoziarnista typ 2000",
          pct: 20,
          per100g: {
            kcal: 335,
            protein: 13.8,
            fat: 2.2,
            carbs: 62.5,
            fiber: 10.5,
            sugars: 0.8,
            saturatedFat: 0.4,
            salt: 0.01,
          },
        },
      ],
      hydrationPct: 68,
      saltPct: 2.8,
      yeastPct: 0.25,
      yeastType: "idy",
      oilPct: 2,
      sugarPct: 1,
      otherDoughIngredients: [
        {
          id: "addin-1",
          foodId: "pl-diastatic-malt",
          name: "Diastatic Malt Powder",
          pct: 0.5,
          per100g: {
            kcal: 361,
            protein: 10.3,
            fat: 1.8,
            carbs: 78.3,
            fiber: 7.1,
            sugars: 15,
            saturatedFat: 0.4,
            salt: 0.03,
          },
        },
      ],
      preferment: {
        type: "poolish",
        flourPctOfTotal: 30,
        hydrationPct: 100,
        yeastSharePct: 100,
      },
      bakeLossPct: 12,
      toppingsScope: "per-unit",
      toppings: [
        {
          id: "top-1",
          foodId: "pl-san-marzano",
          name: "San Marzano Tomatoes",
          source: "custom",
          grams: 80,
          per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4, fiber: 1.1, sugars: 3, saturatedFat: 0, salt: 0.2 },
        },
        {
          id: "top-2",
          foodId: "pl-fior-di-latte",
          name: "Fior di Latte Mozzarella",
          source: "custom",
          grams: 90,
          per100g: {
            kcal: 254,
            protein: 18.5,
            fat: 19.5,
            carbs: 1.2,
            fiber: 0,
            sugars: 0.8,
            saturatedFat: 13.1,
            salt: 0.7,
          },
        },
      ],
    },
  };
}

describe("Recipe CSV export & import", () => {
  test("exports and round-trips Standard and Baker's recipes losslessly", () => {
    const std = makeStandardRecipe();
    const bakers = makeBakersRecipe();

    const csv = exportRecipesToCsv([std, bakers]);
    const headerLine = csv.split("\n")[0]!;
    for (const h of RECIPE_CSV_HEADERS) {
      assert.ok(headerLine.includes(`"${h}"`), `Missing header ${h}`);
    }

    const parsed = parseRecipesCsv(csv, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.format, "diana");
    assert.equal(parsed.skippedRows, 0);
    assert.deepEqual(parsed.warnings, []);
    assert.equal(parsed.recipes.length, 2);

    const parsedStd = parsed.recipes[0]!;
    assert.equal(parsedStd.kind, "standard");
    assert.equal(parsedStd.id, std.id);
    assert.equal(parsedStd.name, std.name);
    assert.equal(parsedStd.notes, std.notes);
    assert.equal(parsedStd.servingsCount, std.servingsCount);
    assert.equal(parsedStd.servingLabel, std.servingLabel);
    assert.equal(parsedStd.cookedWeightGrams, std.cookedWeightGrams);
    assert.equal(parsedStd.ingredients.length, std.ingredients.length);
    assert.deepEqual(computeRecipeNutrition(parsedStd), computeRecipeNutrition(std));

    const parsedBakers = parsed.recipes[1]!;
    assert.equal(parsedBakers.kind, "bakers");
    assert.equal(parsedBakers.id, bakers.id);
    assert.equal(parsedBakers.name, bakers.name);
    assert.equal(parsedBakers.notes, bakers.notes);
    assert.equal(parsedBakers.bakers.unitCount, 4);
    assert.equal(parsedBakers.bakers.unitWeightGrams, 260);
    assert.equal(parsedBakers.bakers.unitLabel, "pizza");
    assert.equal(parsedBakers.bakers.slicesPerUnit, 8);
    assert.equal(parsedBakers.bakers.hydrationPct, 68);
    assert.equal(parsedBakers.bakers.saltPct, 2.8);
    assert.equal(parsedBakers.bakers.yeastPct, 0.25);
    assert.equal(parsedBakers.bakers.yeastType, "idy");
    assert.equal(parsedBakers.bakers.oilPct, 2);
    assert.equal(parsedBakers.bakers.sugarPct, 1);
    assert.equal(parsedBakers.bakers.bakeLossPct, 12);
    assert.equal(parsedBakers.bakers.toppingsScope, "per-unit");
    assert.deepEqual(parsedBakers.bakers.preferment, bakers.bakers.preferment);
    assert.equal(parsedBakers.bakers.flours.length, 2);
    assert.equal(parsedBakers.bakers.otherDoughIngredients?.length, 1);
    assert.equal(parsedBakers.bakers.toppings?.length, 2);
    assert.deepEqual(computeRecipeNutrition(parsedBakers), computeRecipeNutrition(bakers));
    assert.deepEqual(
      computeRecipeNutrition(parsedBakers, { bakersScope: "dough" }),
      computeRecipeNutrition(bakers, { bakersScope: "dough" }),
    );
  });

  test("imports real MacroFactor Recipes CSV (multiline & flattened ingredients, sodium→salt, notes, exact batch macros)", () => {
    const macroFactorCsv = [
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Preparation Time (min)","Cooking Time (min)","Description","Link","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)","Fiber (g)","Sugars (g)","Saturated Fat (g)","Sodium (mg)"',
      // PZO Japanese Pancakes: blank Total Weight, 5 servings, multiline ingredients
      '"PZO Japanese Pancakes","","5","Egg, Whole, Raw | 4 large | 200 g\nMilk, 2% | 0.5 cup | 122 g\nAll-Purpose Flour | 0.5 cup | 60 g\nSugar, Granulated | 2 tbsp | 25 g","","","","","682","31.4","23.8","84.2","1.6","31.5","7.4","340"',
      // PZO Basque cheesecake: 1300 g Total Weight, 10 servings, single-line flattened ingredients, sodium -> salt
      '"PZO Basque cheesecake","1300","10","Philadelphia Cream Cheese | 3 pack | 600 g Heavy Cream 30% | 2 cup | 480 g Sugar, White | 1 cup | 200 g Egg, Whole | 5 large | 267.2 g Wheat Flour | 2 tbsp | 20 g","15","45","Burnt top, creamy center","https://example.com/basque","4210","76.5","312.4","268.0","0.8","224.5","182.3","2400"',
      // PZO Burrata Omelette: prep/cook time -> notes, blank optional fiber/sugars
      '"PZO Burrata Omelette","310","1","Egg, Whole, Raw | 3 large | 150 g\nBurrata Cheese | 1 ball | 125 g\nButter, Unsalted | 1 tbsp | 14 g","5","8","Fluffy French-style omelette","","645","39.2","49.8","4.6","","","26.1","680"',
      // Fallback when Ingredients is empty
      '"Quick Mystery Shake","400","2","","2","","","","320","40.0","4.0","30.0","5.0","12.0","1.5","200"',
    ].join("\n");

    const parsed = parseRecipesCsv(macroFactorCsv, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.format, "macrofactor");
    assert.equal(parsed.skippedRows, 0);
    assert.equal(parsed.recipes.length, 4);

    // 1. PZO Japanese Pancakes
    const pancakes = parsed.recipes[0]!;
    assert.equal(pancakes.kind, "standard");
    assert.equal(pancakes.name, "PZO Japanese Pancakes");
    assert.equal(pancakes.servingsCount, 5);
    assert.equal(pancakes.cookedWeightGrams, undefined);
    assert.equal(pancakes.ingredients.length, 4);
    assert.equal(pancakes.ingredients[0]?.name, "Egg, Whole, Raw");
    assert.equal(pancakes.ingredients[0]?.grams, 200);
    assert.equal(pancakes.ingredients[0]?.servingLabel, "4 large");

    const pancakesNutr = computeRecipeNutrition(pancakes);
    assert.equal(pancakesNutr.batchMacros.kcal, 682);
    assert.equal(pancakesNutr.batchMacros.protein, 31.4);
    assert.equal(pancakesNutr.batchMacros.fat, 23.8);
    assert.equal(pancakesNutr.batchMacros.carbs, 84.2);
    assert.equal(pancakesNutr.batchMacros.fiber, 1.6);
    assert.equal(pancakesNutr.batchMacros.sugars, 31.5);
    assert.equal(pancakesNutr.batchMacros.saturatedFat, 7.4);
    assert.equal(pancakesNutr.batchMacros.salt, 0.85); // 340 mg * 2.5 / 1000 = 0.85 g

    // 2. PZO Basque cheesecake (flattened single-line ingredients!)
    const basque = parsed.recipes[1]!;
    assert.equal(basque.kind, "standard");
    assert.equal(basque.name, "PZO Basque cheesecake");
    assert.equal(basque.servingsCount, 10);
    assert.equal(basque.cookedWeightGrams, 1300);
    assert.equal(basque.ingredients.length, 5);
    assert.equal(basque.ingredients[3]?.name, "Egg, Whole");
    assert.equal(basque.ingredients[3]?.grams, 267.2);
    assert.ok(basque.notes?.includes("Burnt top, creamy center"));
    assert.ok(basque.notes?.includes("Prep: 15 min"));
    assert.ok(basque.notes?.includes("Cook: 45 min"));
    assert.ok(basque.notes?.includes("https://example.com/basque"));

    const basqueNutr = computeRecipeNutrition(basque);
    assert.equal(basqueNutr.finishedWeightGrams, 1300);
    assert.equal(basqueNutr.batchMacros.kcal, 4210);
    assert.equal(basqueNutr.batchMacros.protein, 76.5);
    assert.equal(basqueNutr.batchMacros.fat, 312.4);
    assert.equal(basqueNutr.batchMacros.carbs, 268);
    assert.equal(basqueNutr.batchMacros.fiber, 0.8);
    assert.equal(basqueNutr.batchMacros.sugars, 224.5);
    assert.equal(basqueNutr.batchMacros.saturatedFat, 182.3);
    assert.equal(basqueNutr.batchMacros.salt, 6); // 2400 mg * 2.5 / 1000 = 6.0 g
    assert.equal(basqueNutr.perServingMacros.kcal, 421);

    // 3. PZO Burrata Omelette
    const omelette = parsed.recipes[2]!;
    assert.equal(omelette.kind, "standard");
    assert.equal(omelette.cookedWeightGrams, 310);
    assert.ok(omelette.notes?.includes("Fluffy French-style omelette"));
    assert.ok(omelette.notes?.includes("Prep: 5 min · Cook: 8 min"));

    const omeletteNutr = computeRecipeNutrition(omelette);
    assert.equal(omeletteNutr.batchMacros.kcal, 645);
    assert.equal(omeletteNutr.batchMacros.protein, 39.2);
    assert.equal(omeletteNutr.batchMacros.fat, 49.8);
    assert.equal(omeletteNutr.batchMacros.carbs, 4.6);
    assert.equal(omeletteNutr.batchMacros.fiber, undefined);
    assert.equal(omeletteNutr.batchMacros.sugars, undefined);
    assert.equal(omeletteNutr.batchMacros.saturatedFat, 26.1);
    assert.equal(omeletteNutr.batchMacros.salt, 1.7); // 680 * 2.5 / 1000 = 1.7 g

    // 4. Empty ingredients fallback
    const shake = parsed.recipes[3]!;
    assert.equal(shake.kind, "standard");
    assert.equal(shake.ingredients.length, 1);
    assert.equal(shake.ingredients[0]?.name, "Quick Mystery Shake");
    assert.equal(shake.ingredients[0]?.grams, 400);
    const shakeNutr = computeRecipeNutrition(shake);
    assert.equal(shakeNutr.batchMacros.kcal, 320);
    assert.equal(shakeNutr.batchMacros.protein, 40);
    assert.equal(shakeNutr.batchMacros.salt, 0.5);
  });

  test("imports minimal hand-crafted Standard Recipe CSV with defaults", () => {
    const simpleCsv = [
      "Recipe Name,Item Name,Grams,Kcal,Protein,Fat,Carbs",
      "Overnight Oats,Rolled Oats,80,379,13.2,6.5,67.7",
      "Overnight Oats,Skyr Natural,150,64,11.0,0.2,4.0",
      "Overnight Oats,Blueberries,50,57,0.7,0.3,14.5",
    ].join("\n");

    const parsed = parseRecipesCsv(simpleCsv, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.format, "simple");
    assert.equal(parsed.skippedRows, 0);
    assert.equal(parsed.recipes.length, 1);

    const oats = parsed.recipes[0]!;
    assert.equal(oats.kind, "standard");
    assert.equal(oats.name, "Overnight Oats");
    assert.equal(oats.servingsCount, 1);
    assert.equal(oats.servingLabel, "serving");
    assert.equal(oats.ingredients.length, 3);

    const nutr = computeRecipeNutrition(oats);
    assert.equal(nutr.rawWeightGrams, 280);
    assert.equal(nutr.batchMacros.kcal, 428);
  });

  test("handles empty, header-only, unrecognized, and malformed numeric CSV inputs safely", () => {
    const emptyRes = parseRecipesCsv("");
    assert.ok(emptyRes.error);
    assert.equal(emptyRes.recipes.length, 0);

    const headerOnlyRes = parseRecipesCsv(RECIPE_CSV_HEADERS.join(","));
    assert.ok(headerOnlyRes.error);
    assert.equal(headerOnlyRes.recipes.length, 0);

    const unknownRes = parseRecipesCsv("Foo,Bar,Baz\n1,2,3");
    assert.ok(unknownRes.error);
    assert.equal(unknownRes.recipes.length, 0);

    const malformedSimple = [
      "Recipe Name,Item Name,Grams,Kcal,Protein,Fat,Carbs",
      "Good Recipe,Oats,100,380,13,7,67",
      "Good Recipe,Bad Neg Grams,-50,100,10,5,10",
      "Good Recipe,Bad NaN Grams,NaN,100,10,5,10",
      "Good Recipe,Bad Infinity Kcal,100,Infinity,10,5,10",
      "Good Recipe,Bad Absurd Grams,2000000,100,10,5,10",
      "Good Recipe,Bad Negative Protein,100,100,-5,5,10",
    ].join("\n");

    const parsed = parseRecipesCsv(malformedSimple, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.format, "simple");
    assert.equal(parsed.recipes.length, 1);
    assert.equal(parsed.skippedRows, 5);
    assert.ok(parsed.warnings.length >= 5);

    const recipe = parsed.recipes[0]!;
    assert.equal(recipe.kind, "standard");
    assert.equal(recipe.ingredients.length, 1);
    assert.equal(recipe.ingredients[0]?.name, "Oats");
  });

  test("M10: parses 3,000-space MacroFactor Ingredients cell in linear time (< 50 ms)", () => {
    const hugeSpaces = `Egg${" ".repeat(3000)}| 2 large | 100 g`;
    const csv = [
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)"',
      `"Space Stress Test","100","1","${hugeSpaces}","150","12","10","1"`,
    ].join("\n");

    const start = performance.now();
    const parsed = parseRecipesCsv(csv, FIXED_NOW);
    const elapsedMs = performance.now() - start;

    assert.equal(parsed.error, undefined);
    assert.equal(parsed.recipes.length, 1);
    assert.ok(elapsedMs < 50, `Expected < 50 ms, took ${elapsedMs.toFixed(1)} ms`);
  });

  test("M4 & L9: non-ASCII recipes get distinct deterministic IDs and long Recipe IDs are capped <= 120 chars", () => {
    const mfHeader =
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)"';
    const borscht = parseRecipesCsv(
      `${mfHeader}\n"Борщ","1000","4","Beet | 2 cup | 300 g","400","15","10","60"`,
      FIXED_NOW,
    );
    const plov = parseRecipesCsv(
      `${mfHeader}\n"Плов","1000","4","Rice | 2 cup | 300 g","800","30","25","110"`,
      FIXED_NOW,
    );

    assert.equal(borscht.recipes.length, 1);
    assert.equal(plov.recipes.length, 1);
    const borschtId = borscht.recipes[0]!.id;
    const plovId = plov.recipes[0]!.id;
    assert.notEqual(borschtId, plovId);
    assert.ok(borschtId.length <= 120);
    assert.ok(plovId.length <= 120);

    // Deterministic across separate calls
    const borschtAgain = parseRecipesCsv(
      `${mfHeader}\n"Борщ","1000","4","Beet | 2 cup | 300 g","400","15","10","60"`,
      FIXED_NOW,
    );
    assert.equal(borschtAgain.recipes[0]!.id, borschtId);

    // 250-char Recipe ID in Diana CSV is capped <= 120 chars
    const longId = `recipe-${"x".repeat(243)}`;
    assert.equal(longId.length, 250);
    const std = { ...makeStandardRecipe(), id: longId };
    const csv = exportRecipesToCsv([std]);
    const reimported = parseRecipesCsv(csv, FIXED_NOW);
    assert.equal(reimported.recipes.length, 1);
    assert.ok(reimported.recipes[0]!.id.length <= 120);
  });

  test("M5: Diana CSV round-trip preserves brand, source, servingLabel, servingGrams, and amount losslessly", () => {
    const std = makeStandardRecipe();
    std.ingredients[0] = {
      ...std.ingredients[0]!,
      brand: "Sokołów",
      source: "polish-staples",
      servingLabel: "pack",
      servingGrams: 300,
      amount: 2,
    };

    const bakers = makeBakersRecipe();
    bakers.bakers.toppings![0] = {
      ...bakers.bakers.toppings![0]!,
      brand: "Mutti",
      source: "openfoodfacts-pl",
      servingLabel: "ladle",
      servingGrams: 40,
      amount: 2,
    };

    const csv = exportRecipesToCsv([std, bakers]);
    const parsed = parseRecipesCsv(csv, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.warnings, []);
    assert.equal(parsed.recipes.length, 2);

    const rtStd = parsed.recipes[0]!;
    assert.equal(rtStd.kind, "standard");
    assert.equal(rtStd.ingredients[0]?.brand, "Sokołów");
    assert.equal(rtStd.ingredients[0]?.source, "polish-staples");
    assert.equal(rtStd.ingredients[0]?.servingLabel, "pack");
    assert.equal(rtStd.ingredients[0]?.servingGrams, 300);
    assert.equal(rtStd.ingredients[0]?.amount, 2);

    const rtBakers = parsed.recipes[1]!;
    assert.equal(rtBakers.kind, "bakers");
    assert.equal(rtBakers.bakers.toppings?.[0]?.brand, "Mutti");
    assert.equal(rtBakers.bakers.toppings?.[0]?.source, "openfoodfacts-pl");
    assert.equal(rtBakers.bakers.toppings?.[0]?.servingLabel, "ladle");
    assert.equal(rtBakers.bakers.toppings?.[0]?.servingGrams, 40);
    assert.equal(rtBakers.bakers.toppings?.[0]?.amount, 2);
  });

  test("M6: emits warnings when invalid baker's fields fall back to defaults or MacroFactor segments fail to parse", () => {
    const bakersCsv = [
      RECIPE_CSV_HEADERS.map((h) => `"${h}"`).join(","),
      // Invalid hydration (500), invalid salt (99), invalid yeast (50), invalid yeast type ("magic")
      '"b-warn","Warn Pizza","bakers","","4","pizza","260","","","","500","99","50","magic","","","","","","","per-unit","flour","Tipo 00","pl-maka-00","100","350","12","1","72","","","","","","","","",""',
    ].join("\n");

    const bakersParsed = parseRecipesCsv(bakersCsv, FIXED_NOW);
    assert.equal(bakersParsed.error, undefined);
    assert.equal(bakersParsed.recipes.length, 1);
    assert.ok(bakersParsed.warnings.some((w) => w.includes("Hydration")));
    assert.ok(bakersParsed.warnings.some((w) => w.includes("Salt")));
    assert.ok(bakersParsed.warnings.some((w) => w.includes("Yeast (%)")));
    assert.ok(bakersParsed.warnings.some((w) => w.includes("Yeast Type")));

    const mfCsv = [
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)"',
      '"Partial MF","300","2","Egg | 2 large | 100 g\nUnparseable broken segment","300","20","10","30"',
    ].join("\n");

    const mfParsed = parseRecipesCsv(mfCsv, FIXED_NOW);
    assert.equal(mfParsed.error, undefined);
    assert.equal(mfParsed.recipes.length, 1);
    assert.ok(mfParsed.warnings.some((w) => w.includes("Unparseable broken segment")));
  });

  test("L8: neutralizes CSV formula injection on export and restores losslessly on import", () => {
    const evilName = '=HYPERLINK("https://evil.test","Click")';
    const std = makeStandardRecipe();
    std.name = evilName;
    std.notes = "+SUM(A1:A2)";

    const csv = exportRecipesToCsv([std]);
    // Exported CSV must prefix formula triggers with a leading single quote inside quotes
    assert.ok(csv.includes(`"'=HYPERLINK(""https://evil.test"",""Click"")"`));
    assert.ok(csv.includes(`"'+SUM(A1:A2)"`));

    const parsed = parseRecipesCsv(csv, FIXED_NOW);
    assert.equal(parsed.error, undefined);
    assert.equal(parsed.recipes.length, 1);
    assert.equal(parsed.recipes[0]!.name, evilName);
    assert.equal(parsed.recipes[0]!.notes, "+SUM(A1:A2)");
  });

  test("emits warnings when invalid or non-positive Servings / Units or Serving Qty falls back to 1", () => {
    const dianaStdCsv = [
      RECIPE_CSV_HEADERS.map((h) => `"${h}"`).join(","),
      '"s-warn","Bad Servings Std","standard","","0","bowl","","","","","","","","","","","","","","","","ingredient","Oats","pl-oats","100","380","13","7","67","","","","","","","","",""',
    ].join("\n");
    const dianaParsed = parseRecipesCsv(dianaStdCsv, FIXED_NOW);
    assert.equal(dianaParsed.recipes.length, 1);
    assert.equal(dianaParsed.recipes[0]?.kind, "standard");
    assert.equal(dianaParsed.recipes[0]?.servingsCount, 1);
    assert.ok(dianaParsed.warnings.some((w) => w.includes("Servings / Units")));

    const mfCsv = [
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)"',
      '"Bad Serving Qty MF","300","0","Egg | 2 large | 100 g","150","12","10","1"',
    ].join("\n");
    const mfParsed = parseRecipesCsv(mfCsv, FIXED_NOW);
    assert.equal(mfParsed.recipes.length, 1);
    assert.equal(mfParsed.recipes[0]?.kind, "standard");
    assert.equal(mfParsed.recipes[0]?.servingsCount, 1);
    assert.ok(mfParsed.warnings.some((w) => w.includes("Serving Qty")));

    const simpleCsv = [
      "Recipe Name,Servings,Item Name,Grams,Kcal,Protein,Fat,Carbs",
      "Bad Servings Simple,-2,Oats,100,380,13,7,67",
    ].join("\n");
    const simpleParsed = parseRecipesCsv(simpleCsv, FIXED_NOW);
    assert.equal(simpleParsed.recipes.length, 1);
    assert.equal(simpleParsed.recipes[0]?.kind, "standard");
    assert.equal(simpleParsed.recipes[0]?.servingsCount, 1);
    assert.ok(simpleParsed.warnings.some((w) => w.includes("Servings / Units")));
  });

  test("round-trips alcohol and GI in Diana Recipe CSV and imports Alcohol (g) from MacroFactor Recipes CSV", () => {
    const bolognese: StandardRecipe = {
      kind: "standard",
      id: "std-bolognese-alc",
      name: "Wine Bolognese",
      servingsCount: 2,
      servingLabel: "bowl",
      cookedWeightGrams: 500,
      ingredients: [
        {
          id: "ing-1",
          foodId: "pl-wino-czerwone",
          name: "Dry Red Wine",
          source: "polish-staples",
          per100g: { kcal: 85, protein: 0.1, fat: 0, carbs: 2.6, alcohol: 10.3 },
          glycemicIndex: 15,
          grams: 150,
        },
        {
          id: "ing-2",
          foodId: "pl-passata-pomidorowa",
          name: "Tomato Passata",
          source: "polish-staples",
          per100g: { kcal: 24, protein: 1.2, fat: 0.2, carbs: 4.2, fiber: 1.2 },
          glycemicIndex: 38,
          grams: 350,
        },
      ],
      updatedAt: FIXED_NOW,
    };

    const csv = exportRecipesToCsv([bolognese]);
    const roundTripped = parseRecipesCsv(csv, FIXED_NOW);
    assert.equal(roundTripped.error, undefined);
    assert.equal(roundTripped.recipes.length, 1);
    assert.deepEqual(roundTripped.recipes[0], bolognese);

    const mfCsv = [
      '"Recipe Name","Total Weight (g)","Serving Qty","Ingredients","Calories (kcal)","Protein (g)","Fat (g)","Carbs (g)","Alcohol (g)"',
      '"Red Wine Ragù","500","2","Ground Beef | 300 g | 300 g\nRed Wine | 200 ml | 200 g","680","60","30","6","20.6"',
    ].join("\n");

    const mfParsed = parseRecipesCsv(mfCsv, FIXED_NOW);
    assert.equal(mfParsed.error, undefined);
    assert.equal(mfParsed.format, "macrofactor");
    assert.equal(mfParsed.recipes.length, 1);
    const mfNutrition = computeRecipeNutrition(mfParsed.recipes[0]!);
    assert.equal(mfNutrition.batchMacros.alcohol, 20.6);
    assert.equal(mfNutrition.perServingMacros.alcohol, 10.3);
  });
});
