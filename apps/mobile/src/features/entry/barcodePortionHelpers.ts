import {
  computeEntryNutrition,
  computeTotalGrams,
  resolveServing,
  type FoodItem,
  type Macros,
  type ServingOption,
} from "@diana/contracts";

export type ScannerPortionState = {
  servingId: string;
  amountText: string;
};

export type ScannerPortionSummary = {
  serving: ServingOption;
  amount: number;
  isValid: boolean;
  totalGrams: number;
  macros: Macros;
};

export function isScannerGramServing(opt: Pick<ServingOption, "id" | "grams">): boolean {
  return opt.id === "g" && Math.abs(opt.grams - 1) < 0.01;
}

export function formatScannerServingChipLabel(opt: ServingOption): string {
  if (isScannerGramServing(opt)) return "g (grams)";
  const gramsPattern = new RegExp(`(^|\\D)${opt.grams}(?:[.,]0+)?\\s*g\\b`, "i");
  return gramsPattern.test(opt.label) ? opt.label : `${opt.label} (${opt.grams} g)`;
}

/** Ensures a scanned FoodItem always exposes a 1 g serving option so gramage edits persist cleanly. */
export function ensureGramServing(food: FoodItem): FoodItem {
  if (food.servings.some((s) => s.id === "g")) return food;
  return {
    ...food,
    servings: [...food.servings, { id: "g", label: "g", grams: 1 }],
  };
}

export function buildScannerServingOptions(food: FoodItem): ServingOption[] {
  const normalized = ensureGramServing(food);
  const options: ServingOption[] = [];
  const seen = new Set<string>();
  for (const s of normalized.servings) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    options.push(s);
  }
  return options;
}

export function createInitialScannerPortion(food: FoodItem): ScannerPortionState {
  const normalized = ensureGramServing(food);
  const serving = resolveServing(normalized, normalized.defaultServingId);
  const amount = Math.max(0.1, normalized.defaultAmount);
  return {
    servingId: serving.id,
    amountText: String(amount),
  };
}

export const MIN_SCANNER_AMOUNT = 0.1;
export const MAX_SCANNER_AMOUNT = 10_000;

export function parseScannerAmount(amountText: string, fallback: number): { amount: number; isValid: boolean } {
  const safeFallback = Math.min(MAX_SCANNER_AMOUNT, Math.max(MIN_SCANNER_AMOUNT, fallback));
  const trimmed = amountText.trim();
  if (!trimmed) {
    return { amount: safeFallback, isValid: false };
  }
  const parsed = Number(trimmed.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < MIN_SCANNER_AMOUNT || parsed > MAX_SCANNER_AMOUNT) {
    return { amount: safeFallback, isValid: false };
  }
  return { amount: parsed, isValid: true };
}

export function getScannerPortionPresets(serving: Pick<ServingOption, "id" | "grams">): readonly number[] {
  return isScannerGramServing(serving) ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];
}

export function switchScannerServing(
  options: readonly ServingOption[],
  currentServing: ServingOption,
  currentAmount: number,
  nextServingId: string,
): ScannerPortionState {
  const next = options.find((s) => s.id === nextServingId);
  if (!next || next.id === currentServing.id) {
    return {
      servingId: currentServing.id,
      amountText: String(currentAmount),
    };
  }
  const currentTotalGrams = Math.max(MIN_SCANNER_AMOUNT, computeTotalGrams(currentServing.grams, currentAmount));
  const converted = next.grams > 0 ? currentTotalGrams / next.grams : currentAmount;
  const rounded = isScannerGramServing(next)
    ? Math.min(MAX_SCANNER_AMOUNT, Math.max(1, Math.round(converted)))
    : Math.min(MAX_SCANNER_AMOUNT, Math.max(MIN_SCANNER_AMOUNT, Math.round(converted * 100) / 100));
  return {
    servingId: next.id,
    amountText: String(rounded),
  };
}

export function stepScannerAmount(
  currentServing: Pick<ServingOption, "id" | "grams">,
  currentAmount: number,
  direction: -1 | 1,
): string {
  const isGram = isScannerGramServing(currentServing);
  const step = isGram ? 25 : 0.5;
  const min = isGram ? 1 : MIN_SCANNER_AMOUNT;
  const raw = currentAmount + direction * step;
  const next = isGram
    ? Math.min(MAX_SCANNER_AMOUNT, Math.max(min, Math.round(raw)))
    : Math.min(MAX_SCANNER_AMOUNT, Math.max(min, Math.round(raw * 100) / 100));
  return String(next);
}

export function computeScannerPortionSummary(
  food: FoodItem,
  options: readonly ServingOption[],
  state: ScannerPortionState,
): ScannerPortionSummary {
  const defaultServing = resolveServing(food, food.defaultServingId);
  const serving = options.find((s) => s.id === state.servingId) ?? defaultServing;
  const fallbackAmount =
    serving.id === defaultServing.id ? food.defaultAmount : isScannerGramServing(serving) ? 100 : 1;
  const { amount, isValid } = parseScannerAmount(state.amountText, fallbackAmount);
  const totalGrams = computeTotalGrams(serving.grams, amount);
  const macros = computeEntryNutrition(food.per100g, totalGrams);
  return {
    serving,
    amount,
    isValid,
    totalGrams,
    macros,
  };
}
