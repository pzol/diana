import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { POLISH_FOOD_STAPLES } from "./polishFoods";
import { normalizePolish, searchFoodsLocally } from "./polishText";
import { FoodItemSchema } from "./schemas";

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

  test("normalizes Polish diacritics accurately", () => {
    assert.equal(normalizePolish("Twaróg półtłusty"), "twarog poltlusty");
    assert.equal(normalizePolish("Żurek z jajkiem i kiełbasą"), "zurek z jajkiem i kielbasa");
    assert.equal(normalizePolish("Ser żółty Gouda"), "ser zolty gouda");
    assert.equal(normalizePolish("Łosoś wędzony"), "losos wedzony");
  });

  test("matches Polish staples without diacritics", () => {
    const twarog = searchFoodsLocally(POLISH_FOOD_STAPLES, "twarog");
    assert.ok(twarog.length >= 3);
    assert.ok(twarog[0]?.name.toLowerCase().includes("twaróg"));

    const zurek = searchFoodsLocally(POLISH_FOOD_STAPLES, "zurek");
    assert.equal(zurek[0]?.id, "pl-zurek");

    const losos = searchFoodsLocally(POLISH_FOOD_STAPLES, "losos");
    assert.ok(losos.length >= 2);
  });

  test("matches English aliases as well", () => {
    const chicken = searchFoodsLocally(POLISH_FOOD_STAPLES, "chicken");
    assert.ok(chicken.some((item) => item.id === "pl-piers-z-kurczaka"));
  });
});
