import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  computeEntryNutrition,
  computeTotalGrams,
  POLISH_FOOD_STAPLES,
  type FoodEntry,
  type FoodItem,
  type RecentFood,
} from "@diana/contracts";
import { buildLoggedFoodCatalog, searchLoggedFoods } from "./historicFoods";

function makeEntry(overrides: Partial<FoodEntry> & Pick<FoodEntry, "id" | "foodId" | "name">): FoodEntry {
  return {
    date: "2026-10-22",
    hour: 7,
    source: "custom",
    servingId: "g",
    servingLabel: "g",
    servingGrams: 1,
    amount: 150,
    totalGrams: 150,
    kcal: 269,
    protein: 29,
    fat: 9,
    carbs: 17,
    loggedAt: "2026-10-22T07:00:00.000Z",
    ...overrides,
  };
}

describe("historicFoods", () => {
  test("finds historic foods evicted from recents when searching", () => {
    const staple = POLISH_FOOD_STAPLES[0]!;
    const recents: RecentFood[] = [
      {
        food: staple,
        lastServingId: staple.defaultServingId,
        lastAmount: staple.defaultAmount,
        lastUsedAt: "2026-12-26T08:00:00.000Z",
        useCount: 12,
      },
    ];

    const entries: FoodEntry[] = [
      makeEntry({
        id: "imp-1",
        foodId: "imp-pzo-protein-pancakes",
        name: "PZO Protein Pancakes",
        date: "2026-10-22",
        loggedAt: "2026-10-22T07:00:00.000Z",
      }),
      makeEntry({
        id: "imp-2",
        foodId: "imp-pzo-protein-pancakes",
        name: "PZO Protein Pancakes",
        date: "2026-10-10",
        servingId: "srv-pancake-50g",
        servingLabel: "pancake",
        servingGrams: 50,
        amount: 3,
        totalGrams: 150,
        loggedAt: "2026-10-10T07:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog(recents, entries);
    const hits = searchLoggedFoods(catalog, "Pzo protein");

    assert.equal(hits.length, 1);
    const match = hits[0]!;
    assert.equal(match.origin, "history");
    assert.equal(match.food.id, "imp-pzo-protein-pancakes");
    assert.equal(match.food.name, "PZO Protein Pancakes");
    assert.equal(match.useCount, 2);
    assert.equal(match.lastServingId, "g");
    assert.equal(match.lastAmount, 150);
    assert.equal(match.lastUsedAt, "2026-10-22T07:00:00.000Z");

    // Reconstructed per-100g macros reproduce the logged portion accurately
    const grams = computeTotalGrams(1, match.lastAmount);
    const macros = computeEntryNutrition(match.food.per100g, grams);
    assert.equal(macros.kcal, 269);
    assert.equal(macros.protein, 29);
    assert.equal(macros.fat, 9);
    assert.equal(macros.carbs, 17);

    // Distinct historic serving options are preserved
    assert.deepEqual(
      match.food.servings.map((s) => s.id),
      ["g", "srv-pancake-50g"],
    );
  });

  test("does not duplicate foods already present in recents", () => {
    const staple = POLISH_FOOD_STAPLES[0]!;
    const recents: RecentFood[] = [
      {
        food: staple,
        lastServingId: staple.defaultServingId,
        lastAmount: staple.defaultAmount,
        lastUsedAt: "2026-12-26T08:00:00.000Z",
        useCount: 5,
      },
    ];
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-1",
        foodId: staple.id,
        name: staple.name,
        source: "polish-staples",
        loggedAt: "2026-10-22T07:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog(recents, entries);
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0]?.origin, "recent");
    assert.equal(catalog[0]?.useCount, 5);
  });

  test("reuses canonical custom or staple metadata for historic entries", () => {
    const customFood: FoodItem = {
      id: "custom-granola",
      name: "Granola domowa",
      brand: "Moja",
      barcode: "5901234567890",
      source: "custom",
      aliases: ["musli", "platki"],
      per100g: { kcal: 420, protein: 12, fat: 14, carbs: 60 },
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "porcja", label: "porcja", grams: 50 },
      ],
      defaultServingId: "porcja",
      defaultAmount: 1,
    };

    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-granola",
        foodId: "custom-granola",
        name: "Granola domowa",
        servingId: "porcja",
        servingLabel: "porcja",
        servingGrams: 50,
        amount: 2,
        totalGrams: 100,
        kcal: 420,
        protein: 12,
        fat: 14,
        carbs: 60,
        loggedAt: "2026-09-01T08:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries, [customFood]);
    const aliasHits = searchLoggedFoods(catalog, "musli");
    assert.equal(aliasHits.length, 1);
    assert.equal(aliasHits[0]?.food.barcode, "5901234567890");
    assert.equal(aliasHits[0]?.lastAmount, 2);
    assert.equal(aliasHits[0]?.origin, "history");
  });

  test("respects emptyLimit and searchLimit", () => {
    const entries: FoodEntry[] = Array.from({ length: 40 }, (_, i) =>
      makeEntry({
        id: `e-${i}`,
        foodId: `imp-protein-${i}`,
        name: `Protein Bar ${i}`,
        loggedAt: `2026-08-${String((i % 28) + 1).padStart(2, "0")}T12:00:00.000Z`,
      }),
    );

    const catalog = buildLoggedFoodCatalog([], entries);
    assert.equal(searchLoggedFoods(catalog, "", { emptyLimit: 15 }).length, 15);
    assert.equal(searchLoggedFoods(catalog, "protein", { searchLimit: 25 }).length, 25);
  });

  test("does not append a gram serving for historic quick-add entries", () => {
    const entries: FoodEntry[] = [
      makeEntry({
        id: "q-1",
        foodId: "quick-obiad-650",
        name: "Obiad stołówka",
        source: "quick-add",
        servingId: "porcja",
        servingLabel: "porcja",
        servingGrams: 100,
        amount: 1,
        totalGrams: 100,
        kcal: 650,
        protein: 35,
        fat: 20,
        carbs: 80,
        loggedAt: "2026-08-12T13:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries);
    const hits = searchLoggedFoods(catalog, "obiad");
    assert.equal(hits.length, 1);
    assert.deepEqual(
      hits[0]!.food.servings.map((s) => s.id),
      ["porcja"],
    );
  });

  test("appends missing historic serving to a known food without mutating it", () => {
    const customFood: FoodItem = {
      id: "custom-oats",
      name: "Płatki owsiane",
      source: "custom",
      per100g: { kcal: 370, protein: 13, fat: 7, carbs: 62 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 80,
    };

    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-oats",
        foodId: "custom-oats",
        name: "Płatki owsiane",
        servingId: "bowl",
        servingLabel: "miska",
        servingGrams: 60,
        amount: 1,
        totalGrams: 60,
        kcal: 222,
        protein: 7.8,
        fat: 4.2,
        carbs: 37.2,
        loggedAt: "2026-09-10T07:30:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries, [customFood]);
    assert.equal(customFood.servings.length, 1);
    assert.deepEqual(
      catalog[0]!.food.servings.map((s) => s.id),
      ["g", "bowl"],
    );
  });

  test("guards against non-positive grams and amounts on malformed historic entries", () => {
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-bad",
        foodId: "imp-bad",
        name: "Legacy Food",
        servingId: "portion",
        servingLabel: "portion",
        servingGrams: 0,
        amount: 0,
        totalGrams: 0,
        kcal: 250,
        protein: 15,
        fat: 5,
        carbs: 30,
        loggedAt: "2026-07-01T10:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries);
    const hit = catalog[0]!;
    assert.equal(hit.lastAmount, 1);
    assert.equal(hit.food.defaultAmount, 1);
    assert.equal(hit.food.servings[0]?.grams, 100);
    assert.deepEqual(hit.food.per100g, { kcal: 250, protein: 15, fat: 5, carbs: 30 });
  });

  test("rebuilds per100g extended nutrients from logged historic entries", () => {
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-ext",
        foodId: "imp-wholegrain-oats",
        name: "Płatki owsiane górskie",
        servingId: "g",
        servingLabel: "g",
        servingGrams: 1,
        amount: 50,
        totalGrams: 50,
        kcal: 185,
        protein: 6.5,
        fat: 3.5,
        carbs: 30,
        fiber: 5,
        sugars: 0.6,
        saturatedFat: 0.7,
        salt: 0.01,
        loggedAt: "2026-09-15T08:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries);
    const hit = catalog[0]!;
    assert.equal(hit.food.per100g.fiber, 10);
    assert.equal(hit.food.per100g.sugars, 1.2);
    assert.equal(hit.food.per100g.saturatedFat, 1.4);
    assert.equal(hit.food.per100g.salt, 0.02);

    const relogged = computeEntryNutrition(hit.food.per100g, 50);
    assert.equal(relogged.fiber, 5);
    assert.equal(relogged.sugars, 0.6);
    assert.equal(relogged.saturatedFat, 0.7);
    assert.equal(relogged.salt, 0.01);
  });

  test("preserves aiRecognized on reconstructed historic foods", () => {
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-ai-hist",
        foodId: "ai-chicken-curry",
        name: "Chicken Curry",
        aiRecognized: true,
        loggedAt: "2026-11-05T13:00:00.000Z",
      }),
      makeEntry({
        id: "e-non-ai-hist",
        foodId: "custom-plain-rice",
        name: "Plain Rice",
        loggedAt: "2026-11-05T12:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries);
    const aiRecord = catalog.find((r) => r.food.id === "ai-chicken-curry");
    const regularRecord = catalog.find((r) => r.food.id === "custom-plain-rice");

    assert.equal(aiRecord?.food.aiRecognized, true);
    assert.equal(regularRecord?.food.aiRecognized, undefined);
    assert.equal("aiRecognized" in (regularRecord?.food ?? {}), false);
  });

  test("preserves glycemicIndex (including 0 and 42) on reconstructed historic foods", () => {
    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-gi-zero",
        foodId: "custom-zero-gi",
        name: "Zero GI Chicken",
        carbs: 0,
        glycemicIndex: 0,
        loggedAt: "2026-11-06T12:00:00.000Z",
      }),
      makeEntry({
        id: "e-gi-42",
        foodId: "custom-pasta-gi",
        name: "Whole Grain Pasta",
        glycemicIndex: 42,
        loggedAt: "2026-11-06T13:00:00.000Z",
      }),
      makeEntry({
        id: "e-gi-none",
        foodId: "custom-no-gi",
        name: "Mystery Dish",
        loggedAt: "2026-11-06T14:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries);
    const zeroRecord = catalog.find((r) => r.food.id === "custom-zero-gi");
    const pastaRecord = catalog.find((r) => r.food.id === "custom-pasta-gi");
    const noneRecord = catalog.find((r) => r.food.id === "custom-no-gi");

    assert.equal(zeroRecord?.food.glycemicIndex, 0);
    assert.equal(pastaRecord?.food.glycemicIndex, 42);
    assert.equal(noneRecord?.food.glycemicIndex, undefined);
    assert.equal("glycemicIndex" in (noneRecord?.food ?? {}), false);
  });

  test("backfills missing extended nutrients (including alcohol) on legacy staple recents", () => {
    const beerStaple = POLISH_FOOD_STAPLES.find((s) => s.per100g.alcohol !== undefined && s.per100g.alcohol > 0);
    assert.ok(beerStaple, "expected at least one alcoholic staple in POLISH_FOOD_STAPLES");

    const { alcohol: _omitted, ...legacyPer100g } = beerStaple.per100g;
    void _omitted;
    const legacyRecent: RecentFood = {
      food: { ...beerStaple, per100g: legacyPer100g },
      lastServingId: beerStaple.defaultServingId,
      lastAmount: beerStaple.defaultAmount,
      lastUsedAt: "2026-12-26T20:00:00.000Z",
      useCount: 4,
    };

    const catalog = buildLoggedFoodCatalog([legacyRecent], []);
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0]?.food.per100g.alcohol, beerStaple.per100g.alcohol);
    // Does not mutate the original recent food object
    assert.equal(legacyRecent.food.per100g.alcohol, undefined);
  });

  test("preserves health metadata on reconstructed historic foods and enriches unannotated known foods atomically", () => {
    const unannotatedCustom: FoodItem = {
      id: "custom-sauce",
      name: "Sos czosnkowy",
      source: "custom",
      per100g: { kcal: 120, protein: 2, fat: 8, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 50,
    };

    const annotatedCustom: FoodItem = {
      id: "custom-clean",
      name: "Ryż czysty",
      source: "custom",
      per100g: { kcal: 130, protein: 3, fat: 0.3, carbs: 28 },
      novaGroup: 1,
      ingredientMetadataSource: "curated",
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    };

    const entries: FoodEntry[] = [
      makeEntry({
        id: "e-unknown",
        foodId: "off-bar-999",
        name: "Baton proteinowy",
        source: "openfoodfacts-pl",
        novaGroup: 4,
        allergens: ["dairy", "soy"],
        traces: ["peanuts"],
        dietaryTags: ["fodmap-lactose"],
        ingredientMetadataSource: "off-ingredients",
        loggedAt: "2026-11-10T12:00:00.000Z",
      }),
      makeEntry({
        id: "e-custom-sauce",
        foodId: "custom-sauce",
        name: "Sos czosnkowy",
        novaGroup: 3,
        allergens: ["eggs"],
        dietaryTags: ["fodmap-onion-garlic"],
        ingredientMetadataSource: "off-tags",
        loggedAt: "2026-11-10T13:00:00.000Z",
      }),
      makeEntry({
        id: "e-custom-clean",
        foodId: "custom-clean",
        name: "Ryż czysty",
        novaGroup: 4,
        allergens: ["gluten"],
        ingredientMetadataSource: "off-tags",
        loggedAt: "2026-11-10T14:00:00.000Z",
      }),
    ];

    const catalog = buildLoggedFoodCatalog([], entries, [unannotatedCustom, annotatedCustom]);
    const unknownFood = catalog.find((r) => r.food.id === "off-bar-999")?.food;
    assert.equal(unknownFood?.novaGroup, 4);
    assert.deepEqual(unknownFood?.allergens, ["dairy", "soy"]);
    assert.deepEqual(unknownFood?.traces, ["peanuts"]);
    assert.deepEqual(unknownFood?.dietaryTags, ["fodmap-lactose"]);
    assert.equal(unknownFood?.ingredientMetadataSource, "off-ingredients");

    const enrichedCustom = catalog.find((r) => r.food.id === "custom-sauce")?.food;
    assert.equal(enrichedCustom?.novaGroup, 3);
    assert.deepEqual(enrichedCustom?.allergens, ["eggs"]);
    assert.deepEqual(enrichedCustom?.dietaryTags, ["fodmap-onion-garlic"]);
    assert.equal(enrichedCustom?.ingredientMetadataSource, "off-tags");

    // Known food that already has ingredientMetadataSource must NOT be overwritten or mixed
    const preservedClean = catalog.find((r) => r.food.id === "custom-clean")?.food;
    assert.equal(preservedClean?.ingredientMetadataSource, "curated");
    assert.equal(preservedClean?.novaGroup, 1);
    assert.equal(preservedClean?.allergens, undefined);
  });
});
