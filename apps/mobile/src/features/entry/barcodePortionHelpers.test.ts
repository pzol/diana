import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FoodItem } from "@diana/contracts";
import {
  buildScannerServingOptions,
  computeScannerPortionSummary,
  createInitialScannerPortion,
  ensureGramServing,
  formatScannerServingChipLabel,
  getScannerPortionPresets,
  parseScannerAmount,
  stepScannerAmount,
  switchScannerServing,
} from "./barcodePortionHelpers";

const MUSLI: FoodItem = {
  id: "off-4056489622048",
  name: "Premium Musli Owoce, Orzechy I Pestki Dyni",
  brand: "Crownfield",
  barcode: "4056489622048",
  source: "openfoodfacts-pl",
  per100g: { kcal: 411, protein: 9, fat: 13, carbs: 63 },
  servings: [
    { id: "g", label: "g", grams: 1 },
    { id: "porcja", label: "porcja", grams: 45 },
  ],
  defaultServingId: "g",
  defaultAmount: 100,
};

const PORTION_ONLY_FOOD: FoodItem = {
  id: "custom-bar",
  name: "Protein Bar",
  source: "custom",
  per100g: { kcal: 360, protein: 30, fat: 10, carbs: 40 },
  servings: [{ id: "bar", label: "szt", grams: 50 }],
  defaultServingId: "bar",
  defaultAmount: 1,
};

describe("barcodePortionHelpers", () => {
  it("keeps existing gram serving and appends gram serving when missing", () => {
    assert.equal(ensureGramServing(MUSLI), MUSLI);

    const normalized = ensureGramServing(PORTION_ONLY_FOOD);
    assert.equal(normalized.servings.length, 2);
    assert.deepEqual(normalized.servings[1], { id: "g", label: "g", grams: 1 });
  });

  it("initializes portion state from food defaults", () => {
    assert.deepEqual(createInitialScannerPortion(MUSLI), {
      servingId: "g",
      amountText: "100",
    });
    assert.deepEqual(createInitialScannerPortion(PORTION_ONLY_FOOD), {
      servingId: "bar",
      amountText: "1",
    });
  });

  it("parses decimal and comma amounts and flags invalid, tiny, or huge inputs", () => {
    assert.deepEqual(parseScannerAmount("75", 100), { amount: 75, isValid: true });
    assert.deepEqual(parseScannerAmount("1,5", 1), { amount: 1.5, isValid: true });
    assert.deepEqual(parseScannerAmount("", 100), { amount: 100, isValid: false });
    assert.deepEqual(parseScannerAmount("0", 100), { amount: 100, isValid: false });
    assert.deepEqual(parseScannerAmount("0.04", 1), { amount: 1, isValid: false });
    assert.deepEqual(parseScannerAmount("1000000000", 100), { amount: 100, isValid: false });
    assert.deepEqual(parseScannerAmount("-20", 100), { amount: 100, isValid: false });
    assert.deepEqual(parseScannerAmount("abc", 100), { amount: 100, isValid: false });
  });

  it("converts total grams cleanly when switching between gram and portion servings and preserves round-trips", () => {
    const options = buildScannerServingOptions(MUSLI);
    const gramServing = options[0]!;
    const portionServing = options[1]!;

    assert.deepEqual(switchScannerServing(options, gramServing, 90, "porcja"), {
      servingId: "porcja",
      amountText: "2",
    });

    assert.deepEqual(switchScannerServing(options, portionServing, 1, "g"), {
      servingId: "g",
      amountText: "45",
    });

    const toPortion = switchScannerServing(options, gramServing, 100, "porcja");
    assert.equal(toPortion.amountText, "2.22");
    const backToGrams = switchScannerServing(options, portionServing, Number(toPortion.amountText), "g");
    assert.equal(backToGrams.amountText, "100");
  });

  it("uses unit-appropriate fallback when clearing amount on a non-default serving", () => {
    const musliOptions = buildScannerServingOptions(MUSLI);
    const clearedPortion = computeScannerPortionSummary(MUSLI, musliOptions, {
      servingId: "porcja",
      amountText: "",
    });
    assert.equal(clearedPortion.isValid, false);
    assert.equal(clearedPortion.amount, 1);
    assert.equal(clearedPortion.totalGrams, 45);
    assert.equal(stepScannerAmount(clearedPortion.serving, clearedPortion.amount, 1), "1.5");

    const barOptions = buildScannerServingOptions(PORTION_ONLY_FOOD);
    const clearedGrams = computeScannerPortionSummary(PORTION_ONLY_FOOD, barOptions, {
      servingId: "g",
      amountText: "",
    });
    assert.equal(clearedGrams.isValid, false);
    assert.equal(clearedGrams.amount, 100);
    assert.equal(clearedGrams.totalGrams, 100);
  });

  it("deduplicates serving options and falls back cleanly on unknown servingId", () => {
    const duplicateFood: FoodItem = {
      ...MUSLI,
      servings: [
        { id: "g", label: "g", grams: 1 },
        { id: "g", label: "grams", grams: 1 },
        { id: "porcja", label: "porcja", grams: 45 },
      ],
    };
    const options = buildScannerServingOptions(duplicateFood);
    assert.equal(options.length, 2);

    const unknown = computeScannerPortionSummary(MUSLI, options, { servingId: "missing", amountText: "80" });
    assert.equal(unknown.serving.id, "g");
    assert.equal(unknown.totalGrams, 80);
  });

  it("steps gramage by 25 g and portions by 0.5x without dropping below minimum", () => {
    const gramServing = { id: "g", grams: 1 };
    const portionServing = { id: "porcja", grams: 45 };

    assert.equal(stepScannerAmount(gramServing, 100, 1), "125");
    assert.equal(stepScannerAmount(gramServing, 100, -1), "75");
    assert.equal(stepScannerAmount(gramServing, 10, -1), "1");

    assert.equal(stepScannerAmount(portionServing, 1, 1), "1.5");
    assert.equal(stepScannerAmount(portionServing, 1, -1), "0.5");
    assert.equal(stepScannerAmount(portionServing, 0.2, -1), "0.1");
  });

  it("recalculates kcal and macros live when gramage or serving changes", () => {
    const options = buildScannerServingOptions(MUSLI);
    const fiftyGrams = computeScannerPortionSummary(MUSLI, options, { servingId: "g", amountText: "50" });
    assert.equal(fiftyGrams.isValid, true);
    assert.equal(fiftyGrams.totalGrams, 50);
    assert.equal(fiftyGrams.macros.kcal, 206);
    assert.equal(fiftyGrams.macros.protein, 4.5);
    assert.equal(fiftyGrams.macros.fat, 6.5);
    assert.equal(fiftyGrams.macros.carbs, 31.5);

    const onePortion = computeScannerPortionSummary(MUSLI, options, { servingId: "porcja", amountText: "1" });
    assert.equal(onePortion.totalGrams, 45);
    assert.equal(onePortion.macros.kcal, 185);
  });

  it("provides presets and chip labels for gram and portion units", () => {
    assert.deepEqual(getScannerPortionPresets({ id: "g", grams: 1 }), [50, 100, 150, 200, 250]);
    assert.deepEqual(getScannerPortionPresets({ id: "porcja", grams: 45 }), [0.5, 1, 1.5, 2, 3]);
    assert.equal(formatScannerServingChipLabel({ id: "g", label: "g", grams: 1 }), "g (grams)");
    assert.equal(formatScannerServingChipLabel({ id: "porcja", label: "porcja", grams: 45 }), "porcja (45 g)");
    assert.equal(formatScannerServingChipLabel({ id: "p", label: "porcja 45g", grams: 45 }), "porcja 45g");
  });
});
