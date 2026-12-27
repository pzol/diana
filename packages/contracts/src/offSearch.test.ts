import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildOffBroadTokenQuery,
  buildOffSearchQuery,
  extractOffBrandOrStore,
  getBarcodeLookupCandidates,
  getOffFallbackBroadTokens,
  mapOffProductToFoodItem,
  matchesOffProductQuery,
  rankOffHitsPolishFirst,
} from "./offSearch";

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
});
