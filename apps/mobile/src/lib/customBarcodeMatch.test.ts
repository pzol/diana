import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { FoodItem } from "@diana/contracts";
import { findCustomFoodByBarcode } from "./customBarcodeMatch";

const SAMPLE_FOODS: FoodItem[] = [
  {
    id: "custom-1",
    name: "Skyr Biedronka",
    barcode: "5900531004506",
    source: "custom",
    per100g: { kcal: 64, protein: 12, fat: 0, carbs: 4 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 150,
  },
  {
    id: "custom-2",
    name: "US Granola Bar",
    barcode: "0123456789012",
    source: "custom",
    per100g: { kcal: 420, protein: 10, fat: 15, carbs: 60 },
    servings: [{ id: "g", label: "g", grams: 1 }],
    defaultServingId: "g",
    defaultAmount: 40,
  },
];

describe("findCustomFoodByBarcode", () => {
  test("matches exact EAN-13 barcode", () => {
    const hit = findCustomFoodByBarcode("5900531004506", SAMPLE_FOODS);
    assert.equal(hit?.id, "custom-1");
  });

  test("matches 12-digit UPC-A against 0-prefixed 13-digit EAN-13", () => {
    const hit = findCustomFoodByBarcode("123456789012", SAMPLE_FOODS);
    assert.equal(hit?.id, "custom-2");
  });

  test("matches 0-prefixed 13-digit EAN-13 against 12-digit UPC-A custom food", () => {
    const upcOnly: FoodItem[] = [{ ...SAMPLE_FOODS[1]!, barcode: "123456789012" }];
    const hit = findCustomFoodByBarcode("0123456789012", upcOnly);
    assert.equal(hit?.id, "custom-2");
  });

  test("returns null for short or unmatched codes", () => {
    assert.equal(findCustomFoodByBarcode("123", SAMPLE_FOODS), null);
    assert.equal(findCustomFoodByBarcode("5900000000000", SAMPLE_FOODS), null);
  });
});
