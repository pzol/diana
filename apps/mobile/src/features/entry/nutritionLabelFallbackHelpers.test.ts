import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AiNutritionLabelResponse, ParsedNutritionLabel } from "@diana/contracts";
import {
  aiNutritionLabelToParsedLabel,
  hasAnyCoreMacro,
  shouldOfferAiLabelFallback,
} from "./nutritionLabelFallbackHelpers";

describe("nutritionLabelFallbackHelpers", () => {
  describe("hasAnyCoreMacro", () => {
    it("returns false for empty per100g or only extended nutrients", () => {
      assert.equal(hasAnyCoreMacro({}), false);
      assert.equal(hasAnyCoreMacro({ fiber: 4, sugars: 2, saturatedFat: 1, salt: 0.5 }), false);
    });

    it("returns true when any core macro is present, including zero values", () => {
      assert.equal(hasAnyCoreMacro({ kcal: 0 }), true);
      assert.equal(hasAnyCoreMacro({ protein: 0 }), true);
      assert.equal(hasAnyCoreMacro({ fat: 0 }), true);
      assert.equal(hasAnyCoreMacro({ carbs: 0 }), true);
      assert.equal(hasAnyCoreMacro({ kcal: 250, protein: 12 }), true);
    });
  });

  describe("shouldOfferAiLabelFallback", () => {
    it("returns true whenever confidence is not high", () => {
      const lowEmpty: ParsedNutritionLabel = { per100g: {}, confidence: "low", rawLines: [] };
      const lowPartial: ParsedNutritionLabel = { per100g: { kcal: 200 }, confidence: "low", rawLines: ["200 kcal"] };
      const medium: ParsedNutritionLabel = {
        per100g: { kcal: 200, protein: 10 },
        confidence: "medium",
        rawLines: [],
      };
      const high: ParsedNutritionLabel = {
        per100g: { kcal: 200, protein: 10, fat: 5, carbs: 28 },
        confidence: "high",
        rawLines: [],
      };

      assert.equal(shouldOfferAiLabelFallback(lowEmpty), true);
      assert.equal(shouldOfferAiLabelFallback(lowPartial), true);
      assert.equal(shouldOfferAiLabelFallback(medium), true);
      assert.equal(shouldOfferAiLabelFallback(high), false);
    });
  });

  describe("aiNutritionLabelToParsedLabel", () => {
    it("maps core macros, extended nutrients, serving, and atwaterWarning into ParsedNutritionLabel", () => {
      const response: AiNutritionLabelResponse = {
        ok: true,
        per100g: {
          kcal: 410,
          protein: 11.2,
          fat: 14.5,
          carbs: 55.8,
          fiber: 6.4,
          sugars: 18.2,
          saturatedFat: 3.1,
          salt: 0.45,
        },
        servingGrams: 40,
        servingLabel: "baton (40 g)",
        atwaterWarning: "Calories differ from macro math.",
        confidence: "medium",
        warnings: ["Minor glare on salt row"],
        model: "gemini-4-hydrogen",
      };

      const parsed = aiNutritionLabelToParsedLabel(response);

      assert.deepEqual(parsed, {
        per100g: {
          kcal: 410,
          protein: 11.2,
          fat: 14.5,
          carbs: 55.8,
          fiber: 6.4,
          sugars: 18.2,
          saturatedFat: 3.1,
          salt: 0.45,
        },
        servingGrams: 40,
        servingLabel: "baton (40 g)",
        atwaterWarning: "Calories differ from macro math. Minor glare on salt row",
        confidence: "medium",
        rawLines: [],
      });
      assert.notEqual(parsed.per100g, response.per100g);
    });

    it("surfaces warnings even when atwaterWarning is absent and deduplicates identical messages", () => {
      const response: AiNutritionLabelResponse = {
        ok: true,
        per100g: { kcal: 400 },
        confidence: "low",
        warnings: ["Parsed macros summed to 120 g per 100 g (>105 g). Cleared macros for manual review."],
        model: "gemini-4-hydrogen",
      };

      const parsed = aiNutritionLabelToParsedLabel(response);
      assert.equal(
        parsed.atwaterWarning,
        "Parsed macros summed to 120 g per 100 g (>105 g). Cleared macros for manual review.",
      );
    });

    it("omits undefined optional fields when absent in response", () => {
      const response: AiNutritionLabelResponse = {
        ok: true,
        per100g: { kcal: 120, protein: 10, fat: 2, carbs: 15 },
        confidence: "high",
        warnings: [],
        model: "gemini-4-hydrogen",
      };

      const parsed = aiNutritionLabelToParsedLabel(response);

      assert.deepEqual(parsed, {
        per100g: { kcal: 120, protein: 10, fat: 2, carbs: 15 },
        confidence: "high",
        rawLines: [],
      });
      assert.equal("servingGrams" in parsed, false);
      assert.equal("servingLabel" in parsed, false);
      assert.equal("atwaterWarning" in parsed, false);
    });
  });
});
