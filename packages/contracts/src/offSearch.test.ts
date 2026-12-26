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
});
