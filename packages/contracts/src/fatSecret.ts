import { estimateAlcoholPer100g } from "./alcoholEstimation";
import { roundKcal, roundMacro, roundSalt } from "./nutrition";
import { toNonNegativeNumber } from "./offSearch";
import { FoodItemSchema, type FoodItem, type ServingOption } from "./schemas";

export type FatSecretFoodSummary = {
  food_id?: string | number;
  food_name?: string;
  food_type?: string;
  brand_name?: string;
  food_description?: string;
  food_url?: string;
};

export type FatSecretServing = {
  serving_id?: string | number;
  serving_description?: string;
  metric_serving_amount?: string | number;
  metric_serving_unit?: string;
  number_of_units?: string | number;
  measurement_description?: string;
  calories?: string | number;
  carbohydrate?: string | number;
  protein?: string | number;
  fat?: string | number;
  saturated_fat?: string | number;
  fiber?: string | number;
  sugar?: string | number;
  sodium?: string | number;
  alcohol?: string | number;
};

export type FatSecretFoodDetail = FatSecretFoodSummary & {
  servings?: {
    serving?: FatSecretServing | ReadonlyArray<FatSecretServing>;
  };
};

export type ParsedFatSecretDescription = {
  grams: number;
  kcal: number;
  fat: number;
  carbs: number;
  protein: number;
};

function toTrimmedString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function toPositiveNumber(value: unknown): number | null {
  const num = toNonNegativeNumber(value);
  return num !== null && num > 0 ? num : null;
}

function parseMacroOrDefaultZero(value: unknown): number | null {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return 0;
  }
  return toNonNegativeNumber(value);
}

/**
 * Parses FatSecret `foods.search` v1 summary descriptions such as:
 * `"Per 101g - Calories: 197kcal | Fat: 7.79g | Carbs: 0.00g | Protein: 29.80g"`
 * or `"Per 100ml - Calories: 42kcal | Fat: 0.00g | Carbs: 10.60g | Protein: 0.00g"`.
 * Returns `null` for non-metric descriptions (e.g. `"Per 1 container - ..."`, `"Per 3/4 cup - ..."`).
 */
export function parseFatSecretDescription(description: string): ParsedFatSecretDescription | null {
  const trimmed = description.trim();
  if (!trimmed) return null;

  const weightMatch = /^Per\s+(\d+(?:[.,]\d+)?)\s*(g|ml)\s*[-–—]/i.exec(trimmed);
  if (!weightMatch?.[1]) return null;
  const grams = toPositiveNumber(weightMatch[1]);
  if (grams === null) return null;

  const kcalMatch = /\bCalories:\s*(\d+(?:[.,]\d+)?)\s*kcal\b/i.exec(trimmed);
  const fatMatch = /\bFat:\s*(\d+(?:[.,]\d+)?)\s*g\b/i.exec(trimmed);
  const carbsMatch = /\bCarbs:\s*(\d+(?:[.,]\d+)?)\s*g\b/i.exec(trimmed);
  const proteinMatch = /\bProtein:\s*(\d+(?:[.,]\d+)?)\s*g\b/i.exec(trimmed);

  const kcal = toNonNegativeNumber(kcalMatch?.[1]);
  const fat = toNonNegativeNumber(fatMatch?.[1]);
  const carbs = toNonNegativeNumber(carbsMatch?.[1]);
  const protein = toNonNegativeNumber(proteinMatch?.[1]);

  if (kcal === null || fat === null || carbs === null || protein === null) {
    return null;
  }

  return { grams, kcal, fat, carbs, protein };
}

type ValidMetricServing = {
  serving: FatSecretServing;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number | null;
  sugars: number | null;
  saturatedFat: number | null;
  saltGrams: number | null;
  alcohol: number | null;
};

function parseValidMetricServing(serving: FatSecretServing): ValidMetricServing | null {
  const unit = toTrimmedString(serving.metric_serving_unit).toLowerCase();
  if (unit !== "g" && unit !== "ml") return null;

  const grams = toPositiveNumber(serving.metric_serving_amount);
  if (grams === null) return null;

  const kcal = toNonNegativeNumber(serving.calories);
  const protein = parseMacroOrDefaultZero(serving.protein);
  const fat = parseMacroOrDefaultZero(serving.fat);
  const carbs = parseMacroOrDefaultZero(serving.carbohydrate);
  if (kcal === null || protein === null || fat === null || carbs === null) {
    return null;
  }

  const fiber = toNonNegativeNumber(serving.fiber);
  const sugars = toNonNegativeNumber(serving.sugar);
  const saturatedFat = toNonNegativeNumber(serving.saturated_fat);
  const sodiumMg = toNonNegativeNumber(serving.sodium);
  const saltGrams = sodiumMg !== null ? (sodiumMg * 2.5) / 1000 : null;
  const alcohol = toNonNegativeNumber(serving.alcohol);

  return {
    serving,
    grams,
    kcal,
    protein,
    fat,
    carbs,
    fiber,
    sugars,
    saturatedFat,
    saltGrams,
    alcohol,
  };
}

function buildRawServingDescription(serving: FatSecretServing): string {
  const desc = toTrimmedString(serving.serving_description);
  if (desc) return desc;
  const units = toTrimmedString(serving.number_of_units);
  const measurement = toTrimmedString(serving.measurement_description);
  return [units, measurement].filter(Boolean).join(" ").trim();
}

function formatServingLabel(rawDesc: string, grams: number): string {
  if (!rawDesc) return `${grams} g`;
  if (/\(\s*\d+(?:[.,]\d+)?\s*(?:g|ml)\s*\)/i.test(rawDesc) || /^\d+(?:[.,]\d+)?\s*(?:g|ml)$/i.test(rawDesc)) {
    return rawDesc;
  }
  return `${rawDesc} (${grams} g)`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeServingsList(food: FatSecretFoodDetail | FatSecretFoodSummary): ReadonlyArray<FatSecretServing> {
  if (!("servings" in food) || !isPlainRecord(food.servings)) return [];
  const raw = food.servings.serving;
  if (Array.isArray(raw)) {
    return raw.filter((item): item is FatSecretServing => isPlainRecord(item));
  }
  if (isPlainRecord(raw)) return [raw as FatSecretServing];
  return [];
}

/**
 * Maps a FatSecret food detail or search summary into a Diana `FoodItem` tagged `source: "fatsecret"`.
 * Returns `null` if the food lacks a valid ID, name, positive metric gram/ml weight, or valid macros.
 */
export function mapFatSecretFoodToFoodItem(
  food: FatSecretFoodDetail | FatSecretFoodSummary,
  opts?: { barcode?: string },
): FoodItem | null {
  if (!isPlainRecord(food)) return null;
  const foodId = toTrimmedString(food.food_id);
  const name = toTrimmedString(food.food_name);
  if (!foodId || !name) return null;

  const brand = toTrimmedString(food.brand_name) || undefined;
  const barcode = toTrimmedString(opts?.barcode) || undefined;

  const validServings = normalizeServingsList(food)
    .map(parseValidMetricServing)
    .filter((entry): entry is ValidMetricServing => entry !== null);

  let per100g: FoodItem["per100g"];
  const servings: ServingOption[] = [
    { id: "g", label: "g", grams: 1 },
    { id: "g100", label: "100 g", grams: 100 },
  ];

  if (validServings.length > 0) {
    const baseServing =
      validServings.find((entry) => Math.abs(entry.grams - 100) < 0.01) ??
      validServings.reduce((best, cur) => (cur.grams > best.grams ? cur : best));
    if (!baseServing) return null;

    const factor = 100 / baseServing.grams;
    const kcal = roundKcal(baseServing.kcal * factor);
    const protein = roundMacro(baseServing.protein * factor);
    const fat = roundMacro(baseServing.fat * factor);
    const carbs = roundMacro(baseServing.carbs * factor);
    const alcohol =
      baseServing.alcohol !== null
        ? roundMacro(baseServing.alcohol * factor)
        : estimateAlcoholPer100g({ name, brand, kcal, protein, fat, carbs });
    per100g = {
      kcal,
      protein,
      fat,
      carbs,
      ...(baseServing.fiber !== null ? { fiber: roundMacro(baseServing.fiber * factor) } : {}),
      ...(baseServing.sugars !== null ? { sugars: roundMacro(baseServing.sugars * factor) } : {}),
      ...(baseServing.saturatedFat !== null ? { saturatedFat: roundMacro(baseServing.saturatedFat * factor) } : {}),
      ...(baseServing.saltGrams !== null ? { salt: roundSalt(baseServing.saltGrams * factor) } : {}),
      ...(alcohol !== null ? { alcohol } : {}),
    };

    const seenIds = new Set<string>(["g", "g100"]);
    const seenKeys = new Set<string>(["g|1", "100 g|100"]);

    validServings.forEach((entry, index) => {
      const roundedGrams = roundMacro(entry.grams);
      if (roundedGrams <= 0) return;

      const rawDesc = buildRawServingDescription(entry.serving);
      if (Math.abs(roundedGrams - 100) < 0.01 && (!rawDesc || /^100(?:\.0+)?\s*(?:g|ml)$/i.test(rawDesc))) {
        return;
      }

      const label = formatServingLabel(rawDesc, roundedGrams);
      const rawServingId = toTrimmedString(entry.serving.serving_id);
      const id = rawServingId ? `fs-${rawServingId}` : `fs-s${index}`;
      const dedupeKey = `${label.toLowerCase()}|${roundedGrams}`;

      if (seenIds.has(id) || seenKeys.has(dedupeKey)) return;
      seenIds.add(id);
      seenKeys.add(dedupeKey);
      servings.push({ id, label, grams: roundedGrams });
    });
  } else {
    const parsedDesc =
      typeof food.food_description === "string" ? parseFatSecretDescription(food.food_description) : null;
    if (!parsedDesc) return null;

    const factor = 100 / parsedDesc.grams;
    const kcal = roundKcal(parsedDesc.kcal * factor);
    const protein = roundMacro(parsedDesc.protein * factor);
    const fat = roundMacro(parsedDesc.fat * factor);
    const carbs = roundMacro(parsedDesc.carbs * factor);
    const alcohol = estimateAlcoholPer100g({ name, brand, kcal, protein, fat, carbs });
    per100g = {
      kcal,
      protein,
      fat,
      carbs,
      ...(alcohol !== null ? { alcohol } : {}),
    };
  }

  const candidate = {
    id: `fs-${foodId}`,
    name,
    ...(brand ? { brand } : {}),
    ...(barcode ? { barcode } : {}),
    source: "fatsecret" as const,
    per100g,
    servings,
    defaultServingId: servings[2]?.id ?? "g100",
    defaultAmount: 1,
  };

  const validated = FoodItemSchema.safeParse(candidate);
  return validated.success ? validated.data : null;
}
