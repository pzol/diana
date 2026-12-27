import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as fc from "fast-check";
import { parseNutritionLabelText, type OcrTextLine } from "./nutritionLabelOcr";

describe("parseNutritionLabelText", () => {
  test("parses single-line Polish kJ / kcal energy pair and full macro table with high confidence", () => {
    const res = parseNutritionLabelText([
      "Wartość odżywcza w 100 g",
      "Wartość energetyczna 1250 kJ / 298 kcal",
      "Tłuszcz 8,2 g",
      "w tym kwasy tłuszczowe nasycone 2,1 g",
      "Węglowodany 44,5 g",
      "w tym cukry 6,0 g",
      "Błonnik 4,2 g",
      "Białko 11,5 g",
      "Sól 0,9 g",
    ]);

    assert.equal(res.per100g.kcal, 298);
    assert.equal(res.per100g.fat, 8.2);
    assert.equal(res.per100g.saturatedFat, 2.1);
    assert.equal(res.per100g.carbs, 44.5);
    assert.equal(res.per100g.sugars, 6);
    assert.equal(res.per100g.fiber, 4.2);
    assert.equal(res.per100g.protein, 11.5);
    assert.equal(res.per100g.salt, 0.9);
    assert.equal(res.confidence, "high");
    assert.equal(res.atwaterWarning, undefined);
  });

  test("parses split-line rows where values appear on the following line", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna",
      "840 kJ / 201 kcal",
      "Tłuszcz",
      "5,4 g",
      "Węglowodany",
      "26,0 g",
      "Białko",
      "12,0 g",
    ]);

    assert.equal(res.per100g.kcal, 201);
    assert.equal(res.per100g.fat, 5.4);
    assert.equal(res.per100g.carbs, 26);
    assert.equal(res.per100g.protein, 12);
    assert.equal(res.confidence, "high");
  });

  test("selects 100 g column in dual-column table and extracts serving weight", () => {
    const res = parseNutritionLabelText([
      "Wartość odżywcza | w 100 g | w porcji 30 g | %RWS*",
      "Energia 1680 kJ / 401 kcal 504 kJ / 120 kcal 6%",
      "Tłuszcz 12,0 g 3,6 g 5%",
      "w tym kwasy tłuszczowe nasycone 4,5 g 1,4 g 7%",
      "Węglowodany 62,0 g 18,6 g 7%",
      "w tym cukry 18,0 g 5,4 g 6%",
      "Białko 11,2 g 3,4 g 7%",
      "Sól 0,5 g 0,15 g 3%",
    ]);

    assert.equal(res.per100g.kcal, 401);
    assert.equal(res.per100g.fat, 12);
    assert.equal(res.per100g.saturatedFat, 4.5);
    assert.equal(res.per100g.carbs, 62);
    assert.equal(res.per100g.sugars, 18);
    assert.equal(res.per100g.protein, 11.2);
    assert.equal(res.per100g.salt, 0.5);
    assert.equal(res.servingGrams, 30);
    assert.equal(res.servingLabel, "porcja (30 g)");
    assert.equal(res.confidence, "high");
  });

  test("uses bounding boxes to align dual-column cells even when portion column comes first", () => {
    const lines: OcrTextLine[] = [
      { text: "w porcji (45 g)", box: { x: 0.45, y: 0.05, width: 0.2, height: 0.04 } },
      { text: "w 100 g", box: { x: 0.72, y: 0.05, width: 0.2, height: 0.04 } },
      { text: "Energia", box: { x: 0.05, y: 0.12, width: 0.3, height: 0.04 } },
      { text: "562 kJ / 134 kcal", box: { x: 0.45, y: 0.12, width: 0.22, height: 0.04 } },
      { text: "1250 kJ / 298 kcal", box: { x: 0.72, y: 0.12, width: 0.22, height: 0.04 } },
      { text: "Tłuszcz", box: { x: 0.05, y: 0.2, width: 0.3, height: 0.04 } },
      { text: "4,5 g", box: { x: 0.45, y: 0.2, width: 0.15, height: 0.04 } },
      { text: "10,0 g", box: { x: 0.72, y: 0.2, width: 0.15, height: 0.04 } },
      { text: "Węglowodany", box: { x: 0.05, y: 0.28, width: 0.3, height: 0.04 } },
      { text: "18,0 g", box: { x: 0.45, y: 0.28, width: 0.15, height: 0.04 } },
      { text: "40,0 g", box: { x: 0.72, y: 0.28, width: 0.15, height: 0.04 } },
      { text: "Białko", box: { x: 0.05, y: 0.36, width: 0.3, height: 0.04 } },
      { text: "5,4 g", box: { x: 0.45, y: 0.36, width: 0.15, height: 0.04 } },
      { text: "12,0 g", box: { x: 0.72, y: 0.36, width: 0.15, height: 0.04 } },
    ];

    const res = parseNutritionLabelText(lines);
    assert.equal(res.per100g.kcal, 298);
    assert.equal(res.per100g.fat, 10);
    assert.equal(res.per100g.carbs, 40);
    assert.equal(res.per100g.protein, 12);
    assert.equal(res.servingGrams, 45);
    assert.equal(res.confidence, "high");
  });

  test("extracts sub-rows (saturates, sugars, fiber, salt) without overwriting fat or carbs", () => {
    const res = parseNutritionLabelText([
      "Tłuszcz 12 g",
      "w tym kwasy tłuszczowe nasycone 4,5 g",
      "Węglowodany 54 g",
      "w tym cukry 18 g",
      "Błonnik 3,1 g",
      "Sól 1,2 g",
    ]);

    assert.equal(res.per100g.fat, 12);
    assert.equal(res.per100g.carbs, 54);
    assert.equal(res.per100g.protein, undefined);
    assert.equal(res.per100g.saturatedFat, 4.5);
    assert.equal(res.per100g.sugars, 18);
    assert.equal(res.per100g.fiber, 3.1);
    assert.equal(res.per100g.salt, 1.2);
    assert.equal(res.confidence, "medium");
  });

  test("extracts English extended nutrients (Fiber, Sugars, Saturated fat, Salt) without overwriting totals", () => {
    const res = parseNutritionLabelText([
      "Nutrition Facts per 100 g",
      "Energy 1500 kJ / 358 kcal",
      "Total Fat 9.4 g",
      "Saturated fat 2.8 g",
      "Total Carbohydrate 55.0 g",
      "Dietary Fiber 7.6 g",
      "Sugars 8.2 g",
      "Protein 13.0 g",
      "Salt 1.1 g",
    ]);

    assert.equal(res.per100g.kcal, 358);
    assert.equal(res.per100g.fat, 9.4);
    assert.equal(res.per100g.saturatedFat, 2.8);
    assert.equal(res.per100g.carbs, 55);
    assert.equal(res.per100g.fiber, 7.6);
    assert.equal(res.per100g.sugars, 8.2);
    assert.equal(res.per100g.protein, 13);
    assert.equal(res.per100g.salt, 1.1);
    assert.equal(res.confidence, "high");
  });

  test("handles trace values (<0,5 g, ślady, traces) as 0", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna 250 kJ / 60 kcal",
      "Tłuszcz <0,5 g",
      "Węglowodany 15,0 g",
      "Białko ślady",
    ]);

    assert.equal(res.per100g.kcal, 60);
    assert.equal(res.per100g.fat, 0);
    assert.equal(res.per100g.carbs, 15);
    assert.equal(res.per100g.protein, 0);
    assert.equal(res.confidence, "high");
  });

  test("converts kJ-only energy using Math.round(kJ / 4.184)", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna 1250 kJ",
      "Tłuszcz 10 g",
      "Węglowodany 40 g",
      "Białko 12 g",
    ]);

    assert.equal(res.per100g.kcal, Math.round(1250 / 4.184));
    assert.equal(res.confidence, "high");
  });

  test("parses English labels and common OCR digit confusions (O->0, l/I->1)", () => {
    const res = parseNutritionLabelText([
      "Nutrition Information per 100 g (1 pack = 150 g)",
      "Energy 840 kJ / 2O1 kcal",
      "Fat 5,Og",
      "of which saturates 1,2 g",
      "Carbohydrate 25,5g",
      "of which sugars 4,0 g",
      "Protein l3,5 g",
    ]);

    assert.equal(res.per100g.kcal, 201);
    assert.equal(res.per100g.fat, 5);
    assert.equal(res.per100g.saturatedFat, 1.2);
    assert.equal(res.per100g.carbs, 25.5);
    assert.equal(res.per100g.sugars, 4);
    assert.equal(res.per100g.protein, 13.5);
    assert.equal(res.servingGrams, 150);
    assert.equal(res.servingLabel, "opakowanie (150 g)");
    assert.equal(res.confidence, "high");
  });

  test("rejects out-of-range kcal (>900) and flags warning", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna 1250 kcal",
      "Tłuszcz 10 g",
      "Węglowodany 40 g",
      "Białko 12 g",
    ]);

    assert.equal(res.per100g.kcal, undefined);
    assert.equal(res.per100g.fat, 10);
    assert.equal(res.per100g.carbs, 40);
    assert.equal(res.per100g.protein, 12);
    assert.equal(res.confidence, "medium");
    assert.ok(res.atwaterWarning);
  });

  test("rejects impossible macro sum (P + F + C > 105) and flags warning", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna 400 kcal",
      "Tłuszcz 40 g",
      "Węglowodany 50 g",
      "Białko 30 g",
    ]);

    assert.equal(res.per100g.kcal, 400);
    assert.equal(res.per100g.fat, undefined);
    assert.equal(res.per100g.carbs, undefined);
    assert.equal(res.per100g.protein, undefined);
    assert.equal(res.confidence, "low");
    assert.ok(res.atwaterWarning);
  });

  test("flags Atwater mismatch and downgrades confidence to medium", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna 500 kcal",
      "Tłuszcz 5 g",
      "Węglowodany 20 g",
      "Białko 10 g",
    ]);

    assert.equal(res.per100g.kcal, 500);
    assert.equal(res.per100g.fat, 5);
    assert.equal(res.per100g.carbs, 20);
    assert.equal(res.per100g.protein, 10);
    assert.equal(res.confidence, "medium");
    assert.ok(res.atwaterWarning?.includes("differ from macro math"));
  });

  test("returns low confidence when fewer than 2 fields are found", () => {
    const empty = parseNutritionLabelText([]);
    assert.equal(empty.confidence, "low");
    assert.deepEqual(empty.per100g, {});

    const single = parseNutritionLabelText(["Składniki: mleko, cukier, kakao", "Białko 3,2 g"]);
    assert.equal(single.confidence, "low");
    assert.equal(single.per100g.protein, 3.2);
  });

  test("ignores ingredient lists and never falls through to serving-size rows for extended nutrients", () => {
    const withTableRow = parseNutritionLabelText([
      "Składniki: mąka pszenna, cukier, sól",
      "Porcja 30 g",
      "Wartość energetyczna 1500 kJ / 358 kcal",
      "Tłuszcz 2,5 g",
      "Węglowodany 72,0 g",
      "Białko 10,5 g",
      "Sól 1,1 g",
    ]);
    assert.equal(withTableRow.per100g.salt, 1.1);
    assert.equal(withTableRow.per100g.sugars, undefined);
    assert.equal(withTableRow.servingGrams, 30);

    const ingredientsOnlyWithGrams = parseNutritionLabelText([
      "Składniki: mąka 60 g, sól 2 g, cukier",
      "Wartość energetyczna 1400 kJ / 335 kcal",
      "Tłuszcz 1,5 g",
      "Węglowodany 70,0 g",
      "Białko 10,0 g",
    ]);
    assert.equal(ingredientsOnlyWithGrams.per100g.salt, undefined);
    assert.equal(ingredientsOnlyWithGrams.per100g.sugars, undefined);

    const fineSalt = parseNutritionLabelText([
      "Wartość energetyczna 1500 kJ / 358 kcal",
      "Tłuszcz 5,0 g",
      "Węglowodany 65,0 g",
      "Białko 12,0 g",
      "Sól 0,15 g",
    ]);
    assert.equal(fineSalt.per100g.salt, 0.15);
  });
});

describe("parseNutritionLabelText properties", () => {
  test("per100g values are never NaN, infinite, negative, or out of physiological bounds", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 60 }), { maxLength: 20 }), (lines) => {
        const res = parseNutritionLabelText(lines);
        assert.ok(res.confidence === "high" || res.confidence === "medium" || res.confidence === "low");

        const { kcal, protein, fat, carbs, fiber, sugars, saturatedFat, salt } = res.per100g;
        for (const val of [kcal, protein, fat, carbs, fiber, sugars, saturatedFat, salt]) {
          if (val !== undefined) {
            assert.equal(Number.isFinite(val), true);
            assert.ok(val >= 0);
          }
        }
        for (const ext of [fiber, sugars, saturatedFat, salt]) {
          if (ext !== undefined) {
            assert.ok(ext <= 100);
          }
        }
        if (kcal !== undefined) {
          assert.ok(kcal <= 900);
        }
        const sum = (protein ?? 0) + (fat ?? 0) + (carbs ?? 0);
        assert.ok(sum <= 105);
      }),
    );
  });

  test("kJ-only energy input always converts via Math.round(kJ / 4.184) within valid kcal bounds", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3760 }), (kj) => {
        const res = parseNutritionLabelText([`Wartość energetyczna ${kj} kJ`]);
        assert.equal(res.per100g.kcal, Math.round(kj / 4.184));
      }),
    );
  });

  test("single-line two-column rows with portion-first header pick the 100g column", () => {
    const res = parseNutritionLabelText([
      { text: "Wartość odżywcza w porcji (30 g) w 100 g", box: { x: 0.05, y: 0.1, width: 0.9, height: 0.05 } },
      { text: "Energia 314 kJ / 75 kcal 1046 kJ / 250 kcal", box: { x: 0.05, y: 0.2, width: 0.9, height: 0.05 } },
      { text: "Białko 2,4 g 8,0 g", box: { x: 0.05, y: 0.3, width: 0.9, height: 0.05 } },
      { text: "Tłuszcz 1,5 g 5,0 g", box: { x: 0.05, y: 0.4, width: 0.9, height: 0.05 } },
      { text: "Węglowodany 12,9 g 43,0 g", box: { x: 0.05, y: 0.5, width: 0.9, height: 0.05 } },
    ]);
    assert.equal(res.per100g.kcal, 250);
    assert.equal(res.per100g.protein, 8);
    assert.equal(res.per100g.fat, 5);
    assert.equal(res.per100g.carbs, 43);
  });

  test("handles unit-before-number energy format (kJ 1046 kcal 250)", () => {
    const res = parseNutritionLabelText([
      "Wartość energetyczna kJ 1046 kcal 250",
      "Białko 8 g",
      "Tłuszcz 5 g",
      "Węglowodany 43 g",
    ]);
    assert.equal(res.per100g.kcal, 250);
    assert.equal(res.confidence, "high");
  });
});
