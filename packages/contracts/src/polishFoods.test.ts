import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { computeAtwaterWarning } from "./aiFoodRecognition";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import { normalizePolish, searchFoodsLocally } from "./polishText";
import { FoodItemSchema } from "./schemas";
import { inferShoppingAisle } from "./shoppingList";

describe("Polish food catalog & search", () => {
  test("every bundled Polish staple parses cleanly with FoodItemSchema", () => {
    assert.ok(POLISH_FOOD_STAPLES.length >= 80, `Expected >= 80 staples, got ${POLISH_FOOD_STAPLES.length}`);
    const ids = new Set<string>();
    for (const item of POLISH_FOOD_STAPLES) {
      FoodItemSchema.parse(item);
      assert.ok(!ids.has(item.id), `Duplicate food id: ${item.id}`);
      ids.add(item.id);
    }
  });

  test("every bundled Polish staple includes valid extended nutrients (fiber, sugars, saturatedFat, salt)", () => {
    for (const item of POLISH_FOOD_STAPLES) {
      const { carbs, fat, fiber, sugars, saturatedFat, salt } = item.per100g;
      assert.ok(fiber !== undefined && fiber >= 0 && Number.isFinite(fiber), `${item.id} invalid fiber: ${fiber}`);
      assert.ok(sugars !== undefined && sugars >= 0 && Number.isFinite(sugars), `${item.id} invalid sugars: ${sugars}`);
      assert.ok(
        saturatedFat !== undefined && saturatedFat >= 0 && Number.isFinite(saturatedFat),
        `${item.id} invalid saturatedFat: ${saturatedFat}`,
      );
      assert.ok(salt !== undefined && salt >= 0 && Number.isFinite(salt), `${item.id} invalid salt: ${salt}`);
      assert.ok(sugars <= carbs, `${item.id} sugars (${sugars}) > carbs (${carbs})`);
      assert.ok(saturatedFat <= fat, `${item.id} saturatedFat (${saturatedFat}) > fat (${fat})`);
    }
  });

  test("every bundled Polish staple has an integer glycemicIndex in 0..100", () => {
    for (const item of POLISH_FOOD_STAPLES) {
      assert.ok(
        typeof item.glycemicIndex === "number" &&
          Number.isInteger(item.glycemicIndex) &&
          item.glycemicIndex >= 0 &&
          item.glycemicIndex <= 100,
        `${item.id} invalid glycemicIndex: ${String(item.glycemicIndex)}`,
      );
    }
  });

  test("no bundled Polish staple with carbs >= 1 g/100g has glycemicIndex === 0", () => {
    for (const item of POLISH_FOOD_STAPLES) {
      if (item.per100g.carbs >= 1) {
        assert.ok(
          (item.glycemicIndex ?? 0) > 0,
          `${item.id} has carbs=${item.per100g.carbs} g/100g but glycemicIndex=${String(item.glycemicIndex)}`,
        );
      }
    }
  });

  test("normalizes Polish diacritics accurately", () => {
    assert.equal(normalizePolish("Twaróg półtłusty"), "twarog poltlusty");
    assert.equal(normalizePolish("Żurek z jajkiem i kiełbasą"), "zurek z jajkiem i kielbasa");
    assert.equal(normalizePolish("Ser żółty Gouda"), "ser zolty gouda");
    assert.equal(normalizePolish("Łosoś wędzony"), "losos wedzony");
  });

  test("matches Polish staples without diacritics and via English aliases", () => {
    const twarog = searchFoodsLocally(POLISH_FOOD_STAPLES, "twarog");
    assert.ok(twarog.length >= 3);
    assert.ok(twarog[0]?.name.toLowerCase().includes("twaróg"));

    const zurek = searchFoodsLocally(POLISH_FOOD_STAPLES, "zurek");
    assert.equal(zurek[0]?.id, "pl-zurek");

    const losos = searchFoodsLocally(POLISH_FOOD_STAPLES, "losos");
    assert.ok(losos.length >= 2);

    const chicken = searchFoodsLocally(POLISH_FOOD_STAPLES, "chicken");
    assert.ok(chicken.some((item) => item.id === "pl-piers-z-kurczaka"));

    const mandarynka = searchFoodsLocally(POLISH_FOOD_STAPLES, "mandarynka");
    assert.equal(mandarynka[0]?.id, "pl-mandarynka");
    const mandarynki = searchFoodsLocally(POLISH_FOOD_STAPLES, "mandarynki");
    assert.equal(mandarynki[0]?.id, "pl-mandarynka");

    const pomelo = searchFoodsLocally(POLISH_FOOD_STAPLES, "pomelo");
    assert.equal(pomelo[0]?.id, "pl-pomelo");
  });

  test("includes curated alcoholic beverage staples with accurate alcohol and clean Atwater math", () => {
    const expectedIds = [
      "pl-piwo-jasne",
      "pl-piwo-ipa",
      "pl-piwo-bezalkoholowe",
      "pl-wino-czerwone",
      "pl-wino-biale",
      "pl-prosecco",
      "pl-cydr",
      "pl-wodka",
      "pl-whisky",
    ];
    for (const id of expectedIds) {
      const item = POLISH_FOOD_STAPLES.find((f) => f.id === id);
      assert.ok(item, `Missing staple ${id}`);
      assert.equal(typeof item.per100g.alcohol, "number", `${id} missing per100g.alcohol`);
      assert.equal(computeAtwaterWarning(item.per100g), undefined, `${id} failed Atwater check`);
    }

    const piwo = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-piwo-jasne");
    assert.equal(piwo?.per100g.alcohol, 3.9);
    const zeroBeer = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-piwo-bezalkoholowe");
    assert.equal(zeroBeer?.per100g.alcohol, 0);
    const wodka = searchFoodsLocally(POLISH_FOOD_STAPLES, "wodka");
    assert.equal(wodka[0]?.id, "pl-wodka");
  });

  test("includes 20 common fresh fruits plus pomelo with NOVA 1, fiber, GI, Atwater math, and Polish/English search", () => {
    const expectedFruitIds = [
      "pl-pomelo",
      "pl-ananas",
      "pl-mango",
      "pl-kiwi",
      "pl-grejpfrut",
      "pl-cytryna",
      "pl-limonka",
      "pl-granat",
      "pl-arbuz",
      "pl-melon",
      "pl-gruszka",
      "pl-brzoskwinia",
      "pl-nektarynka",
      "pl-sliwka",
      "pl-morela",
      "pl-czeresnie",
      "pl-wisnie",
      "pl-jezyny",
      "pl-porzeczki",
      "pl-agrest",
      "pl-jagody",
    ];

    for (const id of expectedFruitIds) {
      const item = POLISH_FOOD_STAPLES.find((f) => f.id === id);
      assert.ok(item, `Missing fruit staple ${id}`);
      assert.equal(item.category, "Owoce i warzywa", `${id} unexpected category`);
      assert.equal(item.novaGroup, 1, `${id} expected novaGroup 1`);
      assert.ok((item.per100g.fiber ?? 0) > 0, `${id} expected positive fiber`);
      assert.ok((item.glycemicIndex ?? 0) > 0, `${id} expected glycemicIndex > 0`);
      assert.equal(computeAtwaterWarning(item.per100g), undefined, `${id} failed Atwater check`);
      assert.equal(inferShoppingAisle(item.name), "produce", `${id} should map to produce aisle`);
    }

    const melon = POLISH_FOOD_STAPLES.find((f) => f.id === "pl-melon");
    assert.ok(melon);
    assert.ok(
      !(melon.dietaryTags ?? []).includes("fodmap-fructose"),
      "pl-melon must not be falsely tagged as fodmap-fructose via honey regex",
    );

    const searchCases: ReadonlyArray<[string, string]> = [
      ["apple", "pl-jablko"],
      ["ananas", "pl-ananas"],
      ["pineapple", "pl-ananas"],
      ["sliwka", "pl-sliwka"],
      ["plum", "pl-sliwka"],
      ["plums", "pl-sliwka"],
      ["arbuz", "pl-arbuz"],
      ["watermelon", "pl-arbuz"],
      ["melony", "pl-melon"],
      ["gruszka", "pl-gruszka"],
      ["pear", "pl-gruszka"],
      ["pears", "pl-gruszka"],
      ["peaches", "pl-brzoskwinia"],
      ["lemons", "pl-cytryna"],
      ["czeresnie", "pl-czeresnie"],
      ["cherries", "pl-czeresnie"],
      ["cherry", "pl-czeresnie"],
      ["blackberry", "pl-jezyny"],
      ["pomelo", "pl-pomelo"],
    ];

    for (const [query, expectedId] of searchCases) {
      const results = searchFoodsLocally(POLISH_FOOD_STAPLES, query);
      assert.equal(results[0]?.id, expectedId, `Expected "${query}" to rank ${expectedId} first`);
    }
  });
});
