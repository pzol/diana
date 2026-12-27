import type { AiNutritionLabelResponse, Macros, ParsedNutritionLabel } from "@diana/contracts";

export function hasAnyCoreMacro(per100g: Partial<Macros>): boolean {
  return (
    per100g.kcal !== undefined ||
    per100g.protein !== undefined ||
    per100g.fat !== undefined ||
    per100g.carbs !== undefined
  );
}

export function shouldOfferAiLabelFallback(parsed: ParsedNutritionLabel): boolean {
  return parsed.confidence !== "high";
}

export function aiNutritionLabelToParsedLabel(response: AiNutritionLabelResponse): ParsedNutritionLabel {
  const warningParts: string[] = [];
  const seen = new Set<string>();
  const addWarning = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    warningParts.push(trimmed);
  };
  addWarning(response.atwaterWarning);
  for (const warning of response.warnings) {
    addWarning(warning);
  }
  const combinedWarning = warningParts.length > 0 ? warningParts.join(" ") : undefined;

  return {
    per100g: { ...response.per100g },
    ...(response.servingGrams !== undefined ? { servingGrams: response.servingGrams } : {}),
    ...(response.servingLabel !== undefined ? { servingLabel: response.servingLabel } : {}),
    ...(combinedWarning !== undefined ? { atwaterWarning: combinedWarning } : {}),
    confidence: response.confidence,
    rawLines: [],
  };
}
