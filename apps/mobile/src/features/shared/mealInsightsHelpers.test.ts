import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveMealInsightsViewState } from "./mealInsightsHelpers";

describe("mealInsightsHelpers", () => {
  describe("resolveMealInsightsViewState", () => {
    it("shows tabs and tracks activeTab when both sections are present", () => {
      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: true,
          hasHealthSummary: true,
          activeTab: "primary",
        }),
        {
          showTabs: true,
          effectiveTab: "primary",
        },
      );

      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: true,
          hasHealthSummary: true,
          activeTab: "health",
        }),
        {
          showTabs: true,
          effectiveTab: "health",
        },
      );
    });

    it("hides tabs and forces primary when only nutrition/GI is present", () => {
      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: true,
          hasHealthSummary: false,
          activeTab: "health",
        }),
        {
          showTabs: false,
          effectiveTab: "primary",
        },
      );

      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: true,
          hasHealthSummary: false,
          activeTab: "primary",
        }),
        {
          showTabs: false,
          effectiveTab: "primary",
        },
      );
    });

    it("hides tabs and forces health when only health summary is present", () => {
      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: false,
          hasHealthSummary: true,
          activeTab: "primary",
        }),
        {
          showTabs: false,
          effectiveTab: "health",
        },
      );

      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: false,
          hasHealthSummary: true,
          activeTab: "health",
        }),
        {
          showTabs: false,
          effectiveTab: "health",
        },
      );
    });

    it("hides tabs and falls back to primary when neither section is present", () => {
      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: false,
          hasHealthSummary: false,
          activeTab: "health",
        }),
        {
          showTabs: false,
          effectiveTab: "primary",
        },
      );

      assert.deepEqual(
        resolveMealInsightsViewState({
          hasNutritionOrGlycemic: false,
          hasHealthSummary: false,
          activeTab: "primary",
        }),
        {
          showTabs: false,
          effectiveTab: "primary",
        },
      );
    });
  });
});
