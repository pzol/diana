import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mapFatSecretFoodToFoodItem,
  parseFatSecretDescription,
  type FatSecretFoodDetail,
  type FatSecretFoodSummary,
} from "./fatSecret";
import { FoodItemSchema, FoodSourceSchema } from "./schemas";

describe("FoodSourceSchema fatsecret support", () => {
  it("accepts fatsecret in FoodSourceSchema", () => {
    assert.equal(FoodSourceSchema.parse("fatsecret"), "fatsecret");
  });
});

describe("parseFatSecretDescription", () => {
  it("parses metric gram descriptions", () => {
    const parsed = parseFatSecretDescription(
      "Per 101g - Calories: 197kcal | Fat: 7.79g | Carbs: 0.00g | Protein: 29.80g",
    );
    assert.deepEqual(parsed, {
      grams: 101,
      kcal: 197,
      fat: 7.79,
      carbs: 0,
      protein: 29.8,
    });
  });

  it("parses metric ml descriptions and spaces before unit", () => {
    const parsed = parseFatSecretDescription(
      "Per 250 ml - Calories: 105kcal | Fat: 0.00g | Carbs: 26.50g | Protein: 0.00g",
    );
    assert.deepEqual(parsed, {
      grams: 250,
      kcal: 105,
      fat: 0,
      carbs: 26.5,
      protein: 0,
    });
  });

  it("returns null for non-metric or malformed descriptions", () => {
    assert.equal(
      parseFatSecretDescription("Per 1 container - Calories: 150kcal | Fat: 4.00g | Carbs: 15.00g | Protein: 12.00g"),
      null,
    );
    assert.equal(
      parseFatSecretDescription("Per 3/4 cup - Calories: 110kcal | Fat: 0.50g | Carbs: 22.00g | Protein: 4.00g"),
      null,
    );
    assert.equal(parseFatSecretDescription("Per 0g - Calories: 0kcal | Fat: 0g | Carbs: 0g | Protein: 0g"), null);
    assert.equal(parseFatSecretDescription("Per 100g - Calories: 100kcal | Fat: 2g"), null);
    assert.equal(parseFatSecretDescription(""), null);
  });
});

describe("mapFatSecretFoodToFoodItem", () => {
  it("maps a single serving object (non-array) with extended nutrients and sodium-to-salt conversion", () => {
    const detail: FatSecretFoodDetail = {
      food_id: "12345",
      food_name: "  Greek Yogurt  ",
      brand_name: "  Fage  ",
      servings: {
        serving: {
          serving_id: "9001",
          serving_description: "1 cup",
          metric_serving_amount: "240.000",
          metric_serving_unit: "g",
          calories: "140",
          protein: "14",
          fat: "4",
          carbohydrate: "12",
          fiber: "0",
          sugar: "10",
          saturated_fat: "2.5",
          sodium: "120",
        },
      },
    };

    const item = mapFatSecretFoodToFoodItem(detail, { barcode: " 0012345678905 " });
    assert.ok(item !== null);
    assert.deepEqual(FoodItemSchema.parse(item), item);
    assert.equal(item.id, "fs-12345");
    assert.equal(item.name, "Greek Yogurt");
    assert.equal(item.brand, "Fage");
    assert.equal(item.barcode, "0012345678905");
    assert.equal(item.source, "fatsecret");
    assert.deepEqual(item.per100g, {
      kcal: 58,
      protein: 5.8,
      fat: 1.7,
      carbs: 5,
      fiber: 0,
      sugars: 4.2,
      saturatedFat: 1,
      salt: 0.13,
    });
    assert.deepEqual(item.servings, [
      { id: "g", label: "g", grams: 1 },
      { id: "g100", label: "100 g", grams: 100 },
      { id: "fs-9001", label: "1 cup (240 g)", grams: 240 },
    ]);
    assert.equal(item.defaultServingId, "fs-9001");
    assert.equal(item.defaultAmount, 1);
  });

  it("prefers 100 g / 100 ml serving for per100g, skips redundant 100 g serving, and deduplicates labels", () => {
    const detail: FatSecretFoodDetail = {
      food_id: 777,
      food_name: "Oat Milk",
      servings: {
        serving: [
          {
            serving_id: "1",
            serving_description: "1 cup (240 ml)",
            metric_serving_amount: "240",
            metric_serving_unit: "ML",
            calories: "120",
            protein: "3",
            fat: "5",
            carbohydrate: "16",
            fiber: "2",
            sugar: "7",
            saturated_fat: "0.5",
            sodium: "100",
          },
          {
            serving_id: "2",
            serving_description: "100 ml",
            metric_serving_amount: "100",
            metric_serving_unit: "ml",
            calories: "48",
            protein: "1.2",
            fat: "2.1",
            carbohydrate: "6.6",
            fiber: "0.8",
            sugar: "2.9",
            saturated_fat: "0.2",
            sodium: "40",
          },
          {
            serving_id: "3",
            serving_description: "1 cup (240 ml)",
            metric_serving_amount: "240",
            metric_serving_unit: "ml",
            calories: "120",
            protein: "3",
            fat: "5",
            carbohydrate: "16",
          },
          {
            serving_id: "4",
            serving_description: "1 fl oz",
            metric_serving_amount: "1",
            metric_serving_unit: "oz",
            calories: "15",
            protein: "0.4",
            fat: "0.6",
            carbohydrate: "2",
          },
        ],
      },
    };

    const item = mapFatSecretFoodToFoodItem(detail);
    assert.ok(item !== null);
    assert.deepEqual(FoodItemSchema.parse(item), item);
    assert.equal(item.brand, undefined);
    assert.deepEqual(item.per100g, {
      kcal: 48,
      protein: 1.2,
      fat: 2.1,
      carbs: 6.6,
      fiber: 0.8,
      sugars: 2.9,
      saturatedFat: 0.2,
      salt: 0.1,
    });
    assert.deepEqual(item.servings, [
      { id: "g", label: "g", grams: 1 },
      { id: "g100", label: "100 g", grams: 100 },
      { id: "fs-1", label: "1 cup (240 ml)", grams: 240 },
    ]);
    assert.equal(item.defaultServingId, "fs-1");
    assert.equal(item.defaultAmount, 1);
  });

  it("falls back to parseFatSecretDescription when servings are absent or non-metric", () => {
    const summary: FatSecretFoodSummary = {
      food_id: "555",
      food_name: "Grilled Chicken Breast",
      food_description: "Per 101g - Calories: 197kcal | Fat: 7.79g | Carbs: 0.00g | Protein: 29.80g",
    };

    const item = mapFatSecretFoodToFoodItem(summary);
    assert.ok(item !== null);
    assert.deepEqual(FoodItemSchema.parse(item), item);
    assert.equal(item.id, "fs-555");
    assert.deepEqual(item.per100g, {
      kcal: 195,
      protein: 29.5,
      fat: 7.7,
      carbs: 0,
    });
    assert.deepEqual(item.servings, [
      { id: "g", label: "g", grams: 1 },
      { id: "g100", label: "100 g", grams: 100 },
    ]);
    assert.equal(item.defaultServingId, "g100");
    assert.equal(item.defaultAmount, 1);

    const nonMetricDetail: FatSecretFoodDetail = {
      food_id: "556",
      food_name: "Chicken Breast Detail",
      food_description: "Per 100g - Calories: 165kcal | Fat: 3.60g | Carbs: 0.00g | Protein: 31.00g",
      servings: {
        serving: {
          serving_id: "10",
          serving_description: "1 oz",
          metric_serving_amount: "1",
          metric_serving_unit: "oz",
          calories: "47",
          protein: "8.8",
          fat: "1",
          carbohydrate: "0",
        },
      },
    };
    const fallbackItem = mapFatSecretFoodToFoodItem(nonMetricDetail);
    assert.ok(fallbackItem !== null);
    assert.equal(fallbackItem.per100g.kcal, 165);
    assert.equal(fallbackItem.per100g.protein, 31);
  });

  it("returns null when missing id/name or when neither metric serving nor metric description is valid", () => {
    assert.equal(
      mapFatSecretFoodToFoodItem({
        food_id: "",
        food_name: "No ID",
        food_description: "Per 100g - Calories: 100kcal | Fat: 1g | Carbs: 10g | Protein: 5g",
      }),
      null,
    );
    assert.equal(
      mapFatSecretFoodToFoodItem({
        food_id: "1",
        food_name: "   ",
        food_description: "Per 100g - Calories: 100kcal | Fat: 1g | Carbs: 10g | Protein: 5g",
      }),
      null,
    );
    assert.equal(
      mapFatSecretFoodToFoodItem({
        food_id: "2",
        food_name: "Mystery Snack",
        food_description: "Per 1 container - Calories: 200kcal | Fat: 8g | Carbs: 25g | Protein: 6g",
      }),
      null,
    );
    assert.equal(
      mapFatSecretFoodToFoodItem({
        food_id: "3",
        food_name: "Invalid Macros",
        servings: {
          serving: {
            serving_id: "1",
            serving_description: "100 g",
            metric_serving_amount: "100",
            metric_serving_unit: "g",
            calories: "-50",
            protein: "10",
            fat: "5",
            carbohydrate: "10",
          },
        },
      }),
      null,
    );
    assert.equal(
      mapFatSecretFoodToFoodItem({
        food_id: "4",
        food_name: "Zero Grams",
        servings: {
          serving: {
            serving_id: "1",
            serving_description: "0 g",
            metric_serving_amount: "0",
            metric_serving_unit: "g",
            calories: "100",
            protein: "10",
            fat: "5",
            carbohydrate: "10",
          },
        },
      }),
      null,
    );
  });

  it("picks the largest metric serving when no 100 g serving exists and skips malformed/null entries", () => {
    const detail: FatSecretFoodDetail = {
      food_id: "888",
      food_name: "Peanut Butter",
      servings: {
        serving: [
          null as unknown as FatSecretFoodDetail["servings"] extends { serving?: infer S }
            ? S extends ReadonlyArray<infer E>
              ? E
              : never
            : never,
          {
            serving_id: "1",
            serving_description: "1 tsp",
            metric_serving_amount: "5",
            metric_serving_unit: "g",
            calories: "31",
            protein: "1",
            fat: "3",
            carbohydrate: "1",
          },
          {
            serving_id: "2",
            serving_description: "1 jar",
            metric_serving_amount: "454",
            metric_serving_unit: "g",
            calories: "2670",
            protein: "113.5",
            fat: "227",
            carbohydrate: "90.8",
          },
        ],
      },
    };

    const item = mapFatSecretFoodToFoodItem(detail);
    assert.ok(item !== null);
    assert.equal(item.per100g.kcal, 588);
    assert.equal(item.per100g.protein, 25);
    assert.equal(item.per100g.fat, 50);
    assert.equal(item.per100g.carbs, 20);
    assert.equal(mapFatSecretFoodToFoodItem(null as unknown as FatSecretFoodSummary), null);
  });

  it("extracts explicit serving.alcohol and falls back to estimateAlcoholPer100g for drinks", () => {
    const explicitDrink: FatSecretFoodDetail = {
      food_id: "901",
      food_name: "Draft Beer",
      servings: {
        serving: {
          serving_id: "1",
          serving_description: "1 glass (350 ml)",
          metric_serving_amount: "350",
          metric_serving_unit: "ml",
          calories: "151",
          protein: "2",
          fat: "0",
          carbohydrate: "12",
          alcohol: "14",
        },
      },
    };
    const explicitItem = mapFatSecretFoodToFoodItem(explicitDrink);
    assert.ok(explicitItem !== null);
    assert.equal(explicitItem.per100g.alcohol, 4);

    const fallbackDetail: FatSecretFoodDetail = {
      food_id: "902",
      food_name: "Negroni Cocktail",
      servings: {
        serving: {
          serving_id: "1",
          serving_description: "1 cocktail",
          metric_serving_amount: "300",
          metric_serving_unit: "ml",
          calories: "567",
          protein: "0",
          fat: "0",
          carbohydrate: "36",
        },
      },
    };
    const fallbackDetailItem = mapFatSecretFoodToFoodItem(fallbackDetail);
    assert.ok(fallbackDetailItem !== null);
    assert.equal(fallbackDetailItem.per100g.alcohol, 20.1);

    const fallbackSummary: FatSecretFoodSummary = {
      food_id: "903",
      food_name: "Defender IPA",
      brand_name: "Brooklyn Brewery",
      food_description: "Per 100ml - Calories: 46kcal | Fat: 0.10g | Carbs: 3.60g | Protein: 0.40g",
    };
    const fallbackSummaryItem = mapFatSecretFoodToFoodItem(fallbackSummary);
    assert.ok(fallbackSummaryItem !== null);
    assert.equal(fallbackSummaryItem.per100g.alcohol, 4.2);

    const nonAlcoholicFood: FatSecretFoodSummary = {
      food_id: "904",
      food_name: "Apple Cider Vinegar",
      food_description: "Per 100ml - Calories: 21kcal | Fat: 0.00g | Carbs: 0.90g | Protein: 0.00g",
    };
    const nonAlcoholicItem = mapFatSecretFoodToFoodItem(nonAlcoholicFood);
    assert.ok(nonAlcoholicItem !== null);
    assert.equal(nonAlcoholicItem.per100g.alcohol, undefined);
  });
});
