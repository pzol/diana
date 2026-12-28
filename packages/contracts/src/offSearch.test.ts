import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OFF_BARCODE_FIELDS,
  buildOffBroadTokenQuery,
  buildOffSearchQuery,
  dedupeOffHitsByCode,
  extractOffBrandOrStore,
  getBarcodeLookupCandidates,
  getOffFallbackBroadTokens,
  isUsOffHit,
  mapOffProductToFoodItem,
  matchesOffProductQuery,
  mergeUniqueFoods,
  rankOffHitsPolishFirst,
  resolveOffProductRegion,
} from "./offSearch";
import { FoodSourceSchema } from "./schemas";

describe("Open Food Facts multi-word + manufacturer/store search helpers", () => {
  it("builds AND clauses spanning product name, brands, and stores for multi-word queries", () => {
    const q = buildOffSearchQuery("twaróg Piątnica");
    assert.ok(q.includes(" AND "));
    assert.ok(q.includes('brands:"xx:Piątnica"'));
    assert.ok(q.includes('brands:"xx:piatnica"'));
    assert.ok(q.includes("brands:*piatnica*"));
    assert.ok(q.includes("twarog~1"));

    const lidlQ = buildOffSearchQuery("ciabatta lidl");
    assert.ok(lidlQ.includes('stores:"Lidl"'));
    assert.ok(lidlQ.includes('brands:"xx:Lidl"'));
    assert.ok(lidlQ.includes("brands:*lidl*"));
  });

  it("matches diacritic-less multi-word queries against product name, brand, and store", () => {
    const piatnicaTwarog = {
      code: "5900531105036",
      product_name: "Twaróg półtłusty",
      brands: ["xx:Piątnica"],
      stores: ["Lidl"],
    };
    assert.equal(matchesOffProductQuery(piatnicaTwarog, "twarog piatnica"), true);
    assert.equal(matchesOffProductQuery(piatnicaTwarog, "twaróg Piątnica"), true);
    assert.equal(matchesOffProductQuery(piatnicaTwarog, "piatnica lidl"), true);
    assert.equal(matchesOffProductQuery(piatnicaTwarog, "twarog biedronka"), false);

    const lidlCiabatta = {
      code: "20001234",
      product_name: "Ciabatta Bake-Off",
      brands: ["xx:Ciabatta"],
      stores: ["Lidl"],
    };
    assert.equal(matchesOffProductQuery(lidlCiabatta, "ciabatta lidl"), true);
    assert.equal(matchesOffProductQuery(lidlCiabatta, "lidl ciabatta"), true);
  });

  it("extracts clean brand or falls back to store when brand repeats product name", () => {
    assert.equal(extractOffBrandOrStore(["xx:Ciabatta"], ["Lidl"], "Ciabatta"), "Lidl");
    assert.equal(extractOffBrandOrStore(["xx:Piątnica"], ["Lidl"], "Twaróg półtłusty"), "Piątnica · Lidl");
    assert.equal(extractOffBrandOrStore("Mlekovita, SM Mlekovita", undefined, "Mleko"), "Mlekovita");
  });

  it("ranks Polish products ahead of non-Polish hits and deduplicates by barcode", () => {
    const ranked = rankOffHitsPolishFirst([
      { code: "1", product_name: "Ciabatta", countries: ["en:france"] },
      { code: "2", product_name: "Ciabatta", countries: ["en:poland"] },
      { code: "2", product_name: "Ciabatta duplicate", countries: ["en:poland"] },
    ]);
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0]?.code, "2");
  });

  it("builds fuzzy broad query for longer tokens", () => {
    assert.equal(buildOffBroadTokenQuery("twarog"), "(twarog OR twarog~1)");
    assert.equal(buildOffBroadTokenQuery("skyr"), "skyr");
  });

  it("expands 12-digit UPC-A and 0-prefixed 13-digit EAN-13 barcode lookup candidates", () => {
    assert.deepEqual(getBarcodeLookupCandidates("012345678905"), ["012345678905", "0012345678905"]);
    assert.deepEqual(getBarcodeLookupCandidates("0012345678905"), ["0012345678905", "012345678905"]);
    assert.deepEqual(getBarcodeLookupCandidates("5900531105036"), ["5900531105036"]);
  });

  it("selects deduplicated boundary tokens for multi-word OFF fallback broadening", () => {
    assert.deepEqual(getOffFallbackBroadTokens(["twarog", "poltlusty", "piatnica"]), ["twarog", "piatnica"]);
    assert.deepEqual(getOffFallbackBroadTokens(["skyr", "skyr"]), ["skyr"]);
    assert.deepEqual(getOffFallbackBroadTokens(["onlyone"]), []);
  });

  it("maps OFF products including serving_size fallback and rejects invalid kcal", () => {
    const mapped = mapOffProductToFoodItem({
      code: "5900531105036",
      product_name_pl: "Twaróg półtłusty",
      brands: "Piątnica",
      serving_size: "1 opakowanie (250 g)",
      nutriments: {
        "energy-kcal_100g": 133,
        proteins_100g: 18.7,
        fat_100g: 4,
        carbohydrates_100g: 3.7,
      },
    });
    assert.ok(mapped);
    assert.equal(mapped.name, "Twaróg półtłusty");
    assert.equal(mapped.defaultServingId, "porcja");
    assert.equal(mapped.servings.find((s) => s.id === "porcja")?.grams, 250);

    assert.equal(
      mapOffProductToFoodItem({
        code: "123",
        product_name: "Bad Energy",
        nutriments: { "energy-kcal_100g": 1500 },
      }),
      null,
    );
  });

  it("extracts extended nutrients (fiber, sugars, saturatedFat, salt) and omits missing/invalid fields", () => {
    const full = mapOffProductToFoodItem({
      code: "5901234567890",
      product_name_pl: "Płatki owsiane górskie",
      nutriments: {
        "energy-kcal_100g": 366,
        proteins_100g: 11.9,
        fat_100g: 7.2,
        carbohydrates_100g: 62.4,
        fiber_100g: 10.64,
        sugars_100g: "1,04",
        "saturated-fat_100g": 1.24,
        salt_100g: 0.16,
        sodium_100g: 0.9,
      },
    });
    assert.ok(full);
    assert.equal(full.per100g.fiber, 10.6);
    assert.equal(full.per100g.sugars, 1);
    assert.equal(full.per100g.saturatedFat, 1.2);
    // salt_100g takes precedence over sodium_100g and preserves 2 decimals
    assert.equal(full.per100g.salt, 0.16);

    const missing = mapOffProductToFoodItem({
      code: "5901234567891",
      product_name_pl: "Produkt bez błonnika",
      nutriments: {
        "energy-kcal_100g": 200,
        proteins_100g: 10,
        fat_100g: 5,
        carbohydrates_100g: 25,
        fiber_100g: -2,
        sugars_100g: "n/a",
      },
    });
    assert.ok(missing);
    assert.equal(missing.per100g.fiber, undefined);
    assert.equal(missing.per100g.sugars, undefined);
    assert.equal(missing.per100g.saturatedFat, undefined);
    assert.equal(missing.per100g.salt, undefined);
  });

  it("converts sodium_100g to salt (x 2.5) when salt_100g is absent", () => {
    const mapped = mapOffProductToFoodItem({
      code: "5901234567892",
      product_name_pl: "Ser żółty",
      nutriments: {
        "energy-kcal_100g": 345,
        proteins_100g: 25,
        fat_100g: 27,
        carbohydrates_100g: 0.1,
        sodium_100g: 0.72,
      },
    });
    assert.ok(mapped);
    assert.equal(mapped.per100g.salt, 1.8);
    assert.equal(mapped.per100g.fiber, undefined);
  });

  it("parses alcohol_100g (% vol / ABV) into g/100ml and omits out-of-range values", () => {
    const beer = mapOffProductToFoodItem({
      code: "5901234567893",
      product_name_pl: "Piwo jasne 5%",
      nutriments: {
        "energy-kcal_100g": 43,
        proteins_100g: 0.5,
        fat_100g: 0,
        carbohydrates_100g: 3.6,
        alcohol_100g: 5,
      },
    });
    assert.ok(beer);
    assert.equal(beer.per100g.alcohol, 3.9);

    const zeroBeer = mapOffProductToFoodItem({
      code: "5901234567894",
      product_name_pl: "Piwo 0%",
      nutriments: {
        "energy-kcal_100g": 24,
        alcohol_100g: 0,
      },
    });
    assert.ok(zeroBeer);
    assert.equal(zeroBeer.per100g.alcohol, 0);

    const invalidAlcohol = mapOffProductToFoodItem({
      code: "5901234567895",
      product_name_pl: "Invalid alcohol",
      nutriments: {
        "energy-kcal_100g": 100,
        alcohol_100g: 150,
      },
    });
    assert.ok(invalidAlcohol);
    assert.equal(invalidAlcohol.per100g.alcohol, undefined);
  });

  it("extracts alcohol from nutriments.alcohol, respects alcohol_unit='g', and falls back to estimation", () => {
    const fromAlcoholField = mapOffProductToFoodItem({
      code: "5901234567896",
      product_name: "Craft Lager",
      nutriments: {
        "energy-kcal_100g": 45,
        proteins_100g: 0.4,
        fat_100g: 0,
        carbohydrates_100g: 3.5,
        alcohol: 5,
      },
    });
    assert.ok(fromAlcoholField);
    assert.equal(fromAlcoholField.per100g.alcohol, 3.9);

    const gramsUnit = mapOffProductToFoodItem({
      code: "5901234567897",
      product_name: "Dry Wine",
      nutriments: {
        "energy-kcal_100g": 82,
        proteins_100g: 0.1,
        fat_100g: 0,
        carbohydrates_100g: 2.6,
        alcohol_100g: 9.85,
        alcohol_unit: "g",
      },
    });
    assert.ok(gramsUnit);
    assert.equal(gramsUnit.per100g.alcohol, 9.9);

    const defenderIpa = mapOffProductToFoodItem({
      code: "5901234567898",
      product_name: "Defender IPA",
      brands: "Brooklyn Brewery",
      nutriments: {
        "energy-kcal_100g": 46,
        proteins_100g: 0.4,
        fat_100g: 0.1,
        carbohydrates_100g: 3.6,
      },
    });
    assert.ok(defenderIpa);
    assert.equal(defenderIpa.per100g.alcohol, 4.2);

    const zeroBeerFallback = mapOffProductToFoodItem({
      code: "5901234567899",
      product_name_pl: "Łomża piwo bezalkoholowe",
      brands: "Łomża",
      nutriments: {
        "energy-kcal_100g": 24,
        proteins_100g: 0.3,
        fat_100g: 0,
        carbohydrates_100g: 5.5,
      },
    });
    assert.ok(zeroBeerFallback);
    assert.equal(zeroBeerFallback.per100g.alcohol, 0);

    const vinegar = mapOffProductToFoodItem({
      code: "5901234567900",
      product_name: "Apple Cider Vinegar",
      nutriments: {
        "energy-kcal_100g": 21,
        proteins_100g: 0,
        fat_100g: 0,
        carbohydrates_100g: 0.9,
      },
    });
    assert.ok(vinegar);
    assert.equal(vinegar.per100g.alcohol, undefined);
  });

  it("accepts openfoodfacts-us in FoodSourceSchema", () => {
    assert.equal(FoodSourceSchema.parse("openfoodfacts-us"), "openfoodfacts-us");
    assert.equal(FoodSourceSchema.parse("openfoodfacts-pl"), "openfoodfacts-pl");
  });

  it("builds US-scoped search and broad token queries with countries filter", () => {
    const base = buildOffSearchQuery("chobani greek");
    assert.equal(buildOffSearchQuery("chobani greek", "us"), `${base} AND countries:"en:united-states"`);
    assert.equal(buildOffSearchQuery("   ", "us"), "");
    assert.equal(buildOffSearchQuery('""()', "us"), "");

    assert.equal(buildOffBroadTokenQuery("chobani", "us"), '(chobani OR chobani~1) AND countries:"en:united-states"');
    assert.equal(buildOffBroadTokenQuery("skyr", "us"), 'skyr AND countries:"en:united-states"');
    assert.equal(buildOffBroadTokenQuery("  ", "us"), "");
    assert.ok(OFF_BARCODE_FIELDS.includes("countries"));
    assert.ok(OFF_BARCODE_FIELDS.includes("lang"));
  });

  it("detects US Open Food Facts hits and resolves region for US-only products", () => {
    assert.equal(isUsOffHit({ countries: ["en:united-states"] }), true);
    assert.equal(isUsOffHit({ countries: "United States, Canada" }), true);
    assert.equal(isUsOffHit({ countries: "united-states" }), true);
    assert.equal(isUsOffHit({ countries: ["US"] }), true);
    assert.equal(isUsOffHit({ countries: ["en:us"] }), true);
    assert.equal(isUsOffHit({ countries: ["en:australia"] }), false);
    assert.equal(isUsOffHit({ countries: ["en:austria"] }), false);
    assert.equal(isUsOffHit({ countries: ["en:poland"] }), false);
    assert.equal(isUsOffHit({}), false);

    assert.equal(resolveOffProductRegion({ countries: ["en:united-states"] }, true), "us");
    assert.equal(resolveOffProductRegion({ countries: ["en:united-states"] }, false), "pl");
    assert.equal(resolveOffProductRegion({ countries: ["en:united-states", "en:poland"] }, true), "pl");
  });

  it("deduplicates OFF hits by barcode and merges primary/secondary foods with optional secondary reserve", () => {
    const deduped = dedupeOffHitsByCode([
      { code: "1", product_name: "A" },
      { code: "2", product_name: "B" },
      { code: "2", product_name: "B dup" },
    ]);
    assert.equal(deduped.length, 2);

    const makeItem = (id: string, barcode: string, source: "openfoodfacts-pl" | "openfoodfacts-us") => ({
      id,
      name: `Item ${id}`,
      barcode,
      source,
      per100g: { kcal: 100, protein: 10, fat: 2, carbs: 10 },
      servings: [{ id: "g", label: "g", grams: 1 }],
      defaultServingId: "g",
      defaultAmount: 100,
    });

    const primary = [
      makeItem("off-1", "012345678905", "openfoodfacts-pl"),
      makeItem("off-2", "5900000000002", "openfoodfacts-pl"),
      makeItem("off-3", "5900000000003", "openfoodfacts-pl"),
    ];
    const secondary = [
      makeItem("off-012345678905", "0012345678905", "openfoodfacts-us"), // UPC/EAN dup of off-1
      makeItem("off-us-1", "0894700010045", "openfoodfacts-us"),
      makeItem("off-us-2", "0894700010046", "openfoodfacts-us"),
    ];

    const merged = mergeUniqueFoods(primary, secondary, 3, { secondaryReserve: 1 });
    assert.deepEqual(
      merged.map((i) => i.id),
      ["off-1", "off-2", "off-us-1"],
    );

    // When secondary has no unique items, primary gets the full limit
    const mergedNoUs = mergeUniqueFoods(primary, [], 3, { secondaryReserve: 1 });
    assert.deepEqual(
      mergedNoUs.map((i) => i.id),
      ["off-1", "off-2", "off-3"],
    );
  });

  it("maps US OFF products with English name preference, openfoodfacts-us source, and English serving label", () => {
    const mapped = mapOffProductToFoodItem(
      {
        code: "0894700010045",
        product_name: "Chobani Non-Fat Greek Yogurt",
        product_name_pl: "Jogurt grecki Chobani",
        brands: "Chobani",
        serving_quantity: 150,
        nutriments: {
          "energy-kcal_100g": 59,
          proteins_100g: 10,
          fat_100g: 0,
          carbohydrates_100g: 3.6,
        },
      },
      "us",
    );
    assert.ok(mapped);
    assert.equal(mapped.id, "off-0894700010045");
    assert.equal(mapped.name, "Chobani Non-Fat Greek Yogurt");
    assert.equal(mapped.source, "openfoodfacts-us");
    assert.equal(mapped.defaultServingId, "serving");
    assert.equal(mapped.defaultAmount, 1);
    assert.deepEqual(mapped.servings, [
      { id: "g", label: "g", grams: 1 },
      { id: "serving", label: "serving (150 g)", grams: 150 },
    ]);

    // Falls back to product_name_pl if English product_name is absent
    const fallbackName = mapOffProductToFoodItem(
      {
        code: "0894700010046",
        product_name_pl: "Jogurt grecki",
        nutriments: { "energy-kcal_100g": 60 },
      },
      "us",
    );
    assert.ok(fallbackName);
    assert.equal(fallbackName.name, "Jogurt grecki");
    assert.equal(fallbackName.source, "openfoodfacts-us");
    assert.equal(fallbackName.defaultServingId, "g");
    assert.equal(fallbackName.defaultAmount, 100);
  });

  it("includes health metadata fields in OFF_BARCODE_FIELDS and extracts nova_group, allergens, traces, and ingredients", () => {
    assert.ok(OFF_BARCODE_FIELDS.includes("nova_group"));
    assert.ok(OFF_BARCODE_FIELDS.includes("allergens_tags"));
    assert.ok(OFF_BARCODE_FIELDS.includes("traces_tags"));
    assert.ok(OFF_BARCODE_FIELDS.includes("ingredients_text_pl"));
    assert.ok(OFF_BARCODE_FIELDS.includes("ingredients_text"));

    const mapped = mapOffProductToFoodItem({
      code: "5901234567999",
      product_name_pl: "Sos pomidorowy z czosnkiem i śmietanką",
      nova_group: 4,
      allergens_tags: ["en:milk"],
      traces_tags: ["en:gluten", "en:sesame-seeds"],
      ingredients_text_pl: "pomidory, woda, śmietanka (mleko), cebula, czosnek, cukier, sól",
      nutriments: {
        "energy-kcal_100g": 82,
        proteins_100g: 1.5,
        fat_100g: 3.2,
        carbohydrates_100g: 11,
        sugars_100g: 9.2,
        salt_100g: 2.0,
      },
    });
    assert.ok(mapped);
    assert.equal(mapped.novaGroup, 4);
    assert.deepEqual(mapped.allergens, ["dairy", "lactose"]);
    assert.deepEqual(mapped.traces, ["gluten", "sesame"]);
    assert.ok(mapped.dietaryTags?.includes("fodmap-onion-garlic"));
    assert.ok(mapped.dietaryTags?.includes("fodmap-lactose"));
    assert.equal(mapped.ingredientMetadataSource, "off-tags");
  });
});
