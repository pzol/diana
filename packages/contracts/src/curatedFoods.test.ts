import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CuratedFoodCatalogResponseSchema,
  CuratedFoodUpsertInputSchema,
  buildCuratedFoodSearchText,
  dedupeAgainstCurated,
  mergeCuratedWithStaples,
  normalizeCuratedFoodItem,
} from "./curatedFoods";
import type { FoodItem } from "./schemas";

describe("curatedFoods contracts", () => {
  test("normalizes valid curated food input with base gram serving and polish-staples source", () => {
    const item = normalizeCuratedFoodItem({
      id: "diana-pomelo",
      name: "Pomelo (miąższ)",
      category: "Owoce i warzywa",
      aliases: ["pummelo", "pompela", "pummelo"],
      per100g: { kcal: 38, protein: 0.8, fat: 0, carbs: 9.6, fiber: 1, sugars: 7, saturatedFat: 0, salt: 0 },
      servings: [{ id: "pol", label: "połowa", grams: 300 }],
      defaultServingId: "pol",
      defaultAmount: 1,
    });

    assert.equal(item.id, "diana-pomelo");
    assert.equal(item.source, "polish-staples");
    assert.deepEqual(item.servings, [
      { id: "g", label: "g", grams: 1 },
      { id: "pol", label: "połowa", grams: 300 },
    ]);
    assert.deepEqual(item.aliases, ["pummelo", "pompela"]);
    assert.equal(buildCuratedFoodSearchText(item), "pomelo miazsz owoce i warzywa pummelo pompela");
  });

  test("rejects invalid sugars > carbs, saturatedFat > fat, bad id, or unknown defaultServingId", () => {
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad id with spaces",
        name: "Test",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 10 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-sugars",
        name: "Test",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 5, sugars: 8 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-sat",
        name: "Test",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 5, saturatedFat: 2 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-serving",
        name: "Test",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 5 },
        defaultServingId: "szt",
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-typo",
        name: "Test",
        barcodes: "5901234567890",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 5 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-macro-typo",
        name: "Test",
        per100g: { kcal: 50, protein: 1, fat: 1, carbs: 5, saturated_fat: 0.2 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-kcal",
        name: "Test",
        per100g: { kcal: 99999, protein: 1, fat: 1, carbs: 5 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-alcohol-neg",
        name: "Test",
        per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: -0.1 },
      }).success,
      false,
    );
    assert.equal(
      CuratedFoodUpsertInputSchema.safeParse({
        id: "bad-alcohol-high",
        name: "Test",
        per100g: { kcal: 700, protein: 0, fat: 0, carbs: 0, alcohol: 101 },
      }).success,
      false,
    );
  });

  test("preserves bounded per100g.alcohol on normalized curated food items", () => {
    const beer = normalizeCuratedFoodItem({
      id: "diana-pale-ale",
      name: "Pale Ale (4,3%)",
      per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.4 },
    });
    assert.equal(beer.per100g.alcohol, 3.4);

    const zeroBeer = normalizeCuratedFoodItem({
      id: "diana-zero-beer",
      name: "Piwo 0%",
      per100g: { kcal: 24, protein: 0.3, fat: 0, carbs: 5.5, alcohol: 0 },
    });
    assert.equal(zeroBeer.per100g.alcohol, 0);
  });

  test("mergeCuratedWithStaples puts curated first and overrides matching staple IDs", () => {
    const stapleA: FoodItem = {
      id: "pl-jablko",
      name: "Jabłko",
      source: "polish-staples",
      per100g: { kcal: 52, protein: 0.3, fat: 0.2, carbs: 13.8 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };
    const stapleB: FoodItem = {
      id: "pl-banan",
      name: "Banan",
      source: "polish-staples",
      per100g: { kcal: 89, protein: 1.1, fat: 0.3, carbs: 22.8 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };
    const overrideA: FoodItem = { ...stapleA, per100g: { ...stapleA.per100g, kcal: 50 } };
    const extra: FoodItem = { ...stapleB, id: "diana-pomelo", name: "Pomelo" };

    const merged = mergeCuratedWithStaples([overrideA, extra], [stapleA, stapleB]);
    assert.deepEqual(
      merged.map((m) => m.id),
      ["pl-jablko", "diana-pomelo", "pl-banan"],
    );
    assert.equal(merged[0]?.per100g.kcal, 50);
  });

  test("dedupeAgainstCurated suppresses OFF duplicates by id, barcode, or normalized name+brand", () => {
    const curated: FoodItem[] = [
      {
        id: "diana-skyr",
        name: "Skyr naturalny",
        brand: "Piątnica",
        barcode: "5900512320011",
        source: "polish-staples",
        per100g: { kcal: 64, protein: 12, fat: 0, carbs: 4.1 },
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 150,
      },
      {
        id: "diana-upc",
        name: "UPC Item",
        barcode: "012345678905",
        source: "polish-staples",
        per100g: { kcal: 100, protein: 2, fat: 1, carbs: 20 },
        servings: [{ id: "g", label: "g", grams: 1 }],
        defaultServingId: "g",
        defaultAmount: 100,
      },
    ];
    const remote: FoodItem[] = [
      { ...curated[0]!, id: "off-5900512320011", name: "Skyr Piątnica 150g", source: "openfoodfacts-pl" },
      {
        ...curated[1]!,
        id: "off-0012345678905",
        barcode: "0012345678905",
        name: "Different Name",
        source: "openfoodfacts-pl",
      },
      {
        ...curated[0]!,
        id: "off-other",
        barcode: "5900000000000",
        name: "skyr naturalny",
        brand: "Piatnica",
        source: "openfoodfacts-pl",
      },
      {
        ...curated[0]!,
        id: "off-keep",
        barcode: "5901111111111",
        name: "Skyr waniliowy",
        brand: "Piątnica",
        source: "openfoodfacts-pl",
      },
    ];

    const filtered = dedupeAgainstCurated(remote, curated);
    assert.deepEqual(
      filtered.map((x) => x.id),
      ["off-keep"],
    );
  });

  test("CuratedFoodCatalogResponseSchema validates catalog payload", () => {
    const parsed = CuratedFoodCatalogResponseSchema.parse({
      items: [],
      updatedAt: null,
      count: 0,
    });
    assert.equal(parsed.count, 0);
  });
});
