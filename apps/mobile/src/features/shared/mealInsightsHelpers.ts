import type { HealthTabKey } from "./CompactHealthTabs";

export type MealInsightsViewState = {
  showTabs: boolean;
  effectiveTab: HealthTabKey;
};

export function resolveMealInsightsViewState(input: {
  hasNutritionOrGlycemic: boolean;
  hasHealthSummary: boolean;
  activeTab: HealthTabKey;
}): MealInsightsViewState {
  if (input.hasNutritionOrGlycemic && input.hasHealthSummary) {
    return {
      showTabs: true,
      effectiveTab: input.activeTab,
    };
  }
  if (input.hasHealthSummary) {
    return {
      showTabs: false,
      effectiveTab: "health",
    };
  }
  return {
    showTabs: false,
    effectiveTab: "primary",
  };
}
