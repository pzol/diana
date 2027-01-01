import { z } from "zod";
import { inferMissingAlcoholFromAbv } from "./alcoholEstimation";
import { ALCOHOL_KCAL_PER_GRAM, roundKcal, roundMacro, roundSalt } from "./nutrition";
import { DateKeySchema, GlycemicIndexSchema, type Macros, MacrosSchema } from "./schemas";

export const AI_CREDITS_MAX_TZ_OFFSET_MINUTES = 840;

export function clampTzOffsetMinutes(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(AI_CREDITS_MAX_TZ_OFFSET_MINUTES, Math.max(-AI_CREDITS_MAX_TZ_OFFSET_MINUTES, Math.trunc(raw)));
}

export const AI_PHOTO_MAX_BODY_BYTES = 4 * 1024 * 1024;
export const AI_PHOTO_MAX_BASE64_LENGTH = 4_000_000;
export const AI_PHOTO_MAX_NOTE_LENGTH = 240;
export const AI_DEFAULT_INITIAL_FREE_CREDITS = 100;
export const AI_DEFAULT_CREDIT_PRICE_USD = 0.05;
export const AI_DEFAULT_PAYMENT_FEE_RATE = 0.15;
export const AI_CREDIT_REQUEST_PRESET_AMOUNTS = [50, 100, 200] as const;
export const AI_CREDIT_REQUEST_MAX_NOTE_LENGTH = 240;
export const AI_CREDIT_LOW_THRESHOLD = 5;
export const AI_CREDIT_MAX_GRANT_AMOUNT = 10_000;

const AI_MAX_ITEMS = 20;
const AI_MAX_ITEM_NAME_LENGTH = 120;
const AI_MAX_ITEM_NOTES_LENGTH = 160;
const AI_MAX_ESTIMATED_GRAMS = 5000;
/** Most food one photo of a meal can realistically show; alcoholic drinks are not counted. */
export const AI_MEAL_MAX_TOTAL_GRAMS = 1500;
const AI_MAX_KCAL_PER_100G = 900;
const AI_MAX_SINGLE_MACRO_PER_100G = 100;
const AI_MAX_MACRO_SUM_PER_100G = 105;
const AI_ATWATER_TOLERANCE = 0.25;
const AI_LABEL_MAX_SERVING_GRAMS = 2000;
const AI_LABEL_MAX_SERVING_LABEL_LENGTH = 80;
const AI_LABEL_MAX_WARNINGS = 10;
const AI_LABEL_MAX_WARNING_LENGTH = 200;

export const AiPhotoMimeTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
export type AiPhotoMimeType = z.infer<typeof AiPhotoMimeTypeSchema>;

export const AiConfidenceSchema = z.enum(["high", "medium", "low"]);
export type AiConfidence = z.infer<typeof AiConfidenceSchema>;

const AI_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const AiImageBase64Schema = z
  .string()
  .min(16)
  .max(AI_PHOTO_MAX_BASE64_LENGTH)
  .regex(AI_BASE64_RE, "Expected standard base64 string")
  .refine((value) => value.length % 4 === 0, "Base64 length must be a multiple of 4");

export const AiFoodPhotoRequestSchema = z.object({
  imageBase64: AiImageBase64Schema,
  mimeType: AiPhotoMimeTypeSchema,
  note: z.string().trim().max(AI_PHOTO_MAX_NOTE_LENGTH).optional(),
  locale: z.enum(["pl", "en"]).optional(),
});
export type AiFoodPhotoRequest = z.infer<typeof AiFoodPhotoRequestSchema>;

export const AiNutritionLabelRequestSchema = z.object({
  imageBase64: AiImageBase64Schema,
  mimeType: AiPhotoMimeTypeSchema,
  locale: z.enum(["pl", "en"]).optional(),
});
export type AiNutritionLabelRequest = z.infer<typeof AiNutritionLabelRequestSchema>;

export const AiNutritionLabelPer100gSchema = z.object({
  kcal: z.number().finite().min(0).max(AI_MAX_KCAL_PER_100G).optional(),
  protein: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  fat: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  carbs: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  fiber: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  sugars: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  saturatedFat: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
  salt: z.number().finite().min(0).max(AI_MAX_SINGLE_MACRO_PER_100G).optional(),
});
export type AiNutritionLabelPer100g = z.infer<typeof AiNutritionLabelPer100gSchema>;

export const AiNutritionLabelResponseSchema = z.object({
  ok: z.literal(true),
  per100g: AiNutritionLabelPer100gSchema,
  servingGrams: z.number().int().min(1).max(AI_LABEL_MAX_SERVING_GRAMS).optional(),
  servingLabel: z.string().trim().min(1).max(AI_LABEL_MAX_SERVING_LABEL_LENGTH).optional(),
  atwaterWarning: z.string().trim().min(1).max(240).optional(),
  confidence: AiConfidenceSchema,
  warnings: z.array(z.string().max(AI_LABEL_MAX_WARNING_LENGTH)).max(AI_LABEL_MAX_WARNINGS),
  model: z.string().min(1).max(80),
});
export type AiNutritionLabelResponse = z.infer<typeof AiNutritionLabelResponseSchema>;

export const AiRecognizedFoodItemSchema = z.object({
  name: z.string().trim().min(1).max(AI_MAX_ITEM_NAME_LENGTH),
  estimatedGrams: z.number().positive().max(AI_MAX_ESTIMATED_GRAMS),
  per100g: MacrosSchema,
  glycemicIndex: GlycemicIndexSchema.optional(),
  confidence: AiConfidenceSchema,
  notes: z.string().trim().max(AI_MAX_ITEM_NOTES_LENGTH).optional(),
  atwaterWarning: z.string().trim().max(160).optional(),
});
export type AiRecognizedFoodItem = z.infer<typeof AiRecognizedFoodItemSchema>;

export const AiFoodPhotoResponseSchema = z.object({
  ok: z.literal(true),
  mealTitle: z.string().trim().min(1).max(120),
  items: z.array(AiRecognizedFoodItemSchema).max(AI_MAX_ITEMS),
  confidence: AiConfidenceSchema,
  warnings: z.array(z.string().max(200)).max(10),
  model: z.string().min(1).max(80),
  creditsRemaining: z.number().int().min(0),
});
export type AiFoodPhotoResponse = z.infer<typeof AiFoodPhotoResponseSchema>;

export const AiCreditsDailyUsagePointSchema = z.object({
  date: DateKeySchema,
  creditsUsed: z.number().int().min(0),
});
export type AiCreditsDailyUsagePoint = z.infer<typeof AiCreditsDailyUsagePointSchema>;

export const AiCreditRequestAmountSchema = z.union([z.literal(50), z.literal(100), z.literal(200)]);
export type AiCreditRequestAmount = z.infer<typeof AiCreditRequestAmountSchema>;

export const AiCreditRequestStatusSchema = z.enum(["pending", "approved", "declined"]);
export type AiCreditRequestStatus = z.infer<typeof AiCreditRequestStatusSchema>;

export const AiPendingCreditRequestSchema = z.object({
  id: z.string().min(1),
  requestedAmount: z.number().int().min(1),
  note: z.string().max(AI_CREDIT_REQUEST_MAX_NOTE_LENGTH).nullable(),
  createdAt: z.string().min(1),
});
export type AiPendingCreditRequest = z.infer<typeof AiPendingCreditRequestSchema>;

export const AiCreditRequestCreateBodySchema = z.object({
  requestedAmount: AiCreditRequestAmountSchema,
  note: z.string().trim().max(AI_CREDIT_REQUEST_MAX_NOTE_LENGTH).optional(),
});
export type AiCreditRequestCreateBody = z.infer<typeof AiCreditRequestCreateBodySchema>;

export const AiCreditRequestCreateResponseSchema = z.object({
  ok: z.literal(true),
  alreadyPending: z.boolean(),
  request: AiPendingCreditRequestSchema,
});
export type AiCreditRequestCreateResponse = z.infer<typeof AiCreditRequestCreateResponseSchema>;

export const DiagnosticsAiCreditRequestActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    requestId: z.string().min(1).max(128),
    grantAmount: z.number().int().min(1).max(AI_CREDIT_MAX_GRANT_AMOUNT).optional(),
  }),
  z.object({
    action: z.literal("decline"),
    requestId: z.string().min(1).max(128),
  }),
]);
export type DiagnosticsAiCreditRequestAction = z.infer<typeof DiagnosticsAiCreditRequestActionSchema>;

export const AiCreditsBalanceResponseSchema = z.object({
  ok: z.literal(true),
  balance: z.number().int().min(0),
  totalGranted: z.number().int().min(0),
  totalSpent: z.number().int().min(0),
  initialFreeGrant: z.number().int().min(0),
  dailyUsageLast7d: z.array(AiCreditsDailyUsagePointSchema).length(7).optional(),
  pendingRequest: AiPendingCreditRequestSchema.nullable().optional(),
});
export type AiCreditsBalanceResponse = z.infer<typeof AiCreditsBalanceResponseSchema>;

export const AiUsageModelBreakdownSchema = z.object({
  model: z.string(),
  requests: z.number().int().min(0),
  successCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
});
export type AiUsageModelBreakdown = z.infer<typeof AiUsageModelBreakdownSchema>;

export const AiUsageFeatureBreakdownSchema = z.object({
  feature: z.string(),
  requests: z.number().int().min(0),
  successCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
});
export type AiUsageFeatureBreakdown = z.infer<typeof AiUsageFeatureBreakdownSchema>;

export const AiUsageSummarySchema = z.object({
  requests: z.number().int().min(0),
  successCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  insufficientCreditsCount: z.number().int().min(0),
  creditsSpent: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cachedTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  avgCostPerRequestUsd: z.number().min(0),
  grossRevenueUsd: z.number().min(0),
  netRevenueUsd: z.number().min(0),
  netProfitUsd: z.number(),
  creditPriceUsd: z.number().min(0),
  paymentFeeRate: z.number().min(0).max(1),
  unitNetRevenueUsd: z.number().min(0),
  unitProfitUsd: z.number(),
  unitMarginPct: z.number(),
  byModel: z.array(AiUsageModelBreakdownSchema),
  byFeature: z.array(AiUsageFeatureBreakdownSchema).optional(),
});
export type AiUsageSummary = z.infer<typeof AiUsageSummarySchema>;

export interface RawAiItemInput {
  name?: unknown;
  estimatedGrams?: unknown;
  per100g?: {
    kcal?: unknown;
    protein?: unknown;
    fat?: unknown;
    carbs?: unknown;
    fiber?: unknown;
    alcohol?: unknown;
  } | null;
  glycemicIndex?: unknown;
  confidence?: unknown;
  notes?: unknown;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function normalizeAiConfidence(raw: unknown): AiConfidence {
  if (raw === "high" || raw === "medium" || raw === "low") {
    return raw;
  }
  return "medium";
}

/**
 * Returns an Atwater consistency warning when kcal deviates > 25% from 4*P + 9*F + 4*C + 7*A.
 */
export function computeAtwaterWarning(per100g: Macros): string | undefined {
  const expectedKcal =
    4 * per100g.protein + 9 * per100g.fat + 4 * per100g.carbs + ALCOHOL_KCAL_PER_GRAM * (per100g.alcohol ?? 0);
  const diffRatio = Math.abs(per100g.kcal - expectedKcal) / Math.max(per100g.kcal, 1);
  if (diffRatio > AI_ATWATER_TOLERANCE) {
    return `Calories (${per100g.kcal} kcal) differ from macro math (~${Math.round(expectedKcal)} kcal).`;
  }
  return undefined;
}

/**
 * Filters out invalid or physically impossible AI food items, normalizes rounding,
 * and attaches an Atwater consistency warning when kcal deviates > 25% from 4*P + 9*F + 4*C + 7*A.
 */
export function normalizeAiRecognizedItems(rawItems: readonly RawAiItemInput[]): AiRecognizedFoodItem[] {
  const normalized: AiRecognizedFoodItem[] = [];

  for (const raw of rawItems) {
    if (normalized.length >= AI_MAX_ITEMS) break;
    if (!raw || typeof raw !== "object") continue;

    if (typeof raw.name !== "string") continue;
    const name = raw.name.trim().slice(0, AI_MAX_ITEM_NAME_LENGTH);
    if (!name) continue;

    if (typeof raw.estimatedGrams !== "number" || !Number.isFinite(raw.estimatedGrams) || raw.estimatedGrams <= 0) {
      continue;
    }
    const estimatedGrams = Math.max(1, Math.min(AI_MAX_ESTIMATED_GRAMS, Math.round(raw.estimatedGrams)));

    const rawMacros = raw.per100g;
    if (!rawMacros || typeof rawMacros !== "object") continue;
    if (
      !isFiniteNonNegative(rawMacros.kcal) ||
      !isFiniteNonNegative(rawMacros.protein) ||
      !isFiniteNonNegative(rawMacros.fat) ||
      !isFiniteNonNegative(rawMacros.carbs)
    ) {
      continue;
    }

    const kcal = roundKcal(rawMacros.kcal);
    const protein = roundMacro(rawMacros.protein);
    const fat = roundMacro(rawMacros.fat);
    const carbs = roundMacro(rawMacros.carbs);

    if (kcal > AI_MAX_KCAL_PER_100G || protein + fat + carbs > AI_MAX_MACRO_SUM_PER_100G) {
      continue;
    }

    const fiber = isFiniteNonNegative(rawMacros.fiber) ? roundMacro(Math.min(100, rawMacros.fiber)) : undefined;
    const alcohol = isFiniteNonNegative(rawMacros.alcohol) ? roundMacro(Math.min(100, rawMacros.alcohol)) : undefined;
    const notes = typeof raw.notes === "string" ? raw.notes.trim().slice(0, AI_MAX_ITEM_NOTES_LENGTH) : "";
    const per100g: Macros = {
      kcal,
      protein,
      fat,
      carbs,
      ...(fiber !== undefined ? { fiber } : {}),
      ...(alcohol !== undefined ? { alcohol } : {}),
    };
    const inferredAlcohol = inferMissingAlcoholFromAbv({
      name,
      notes,
      kcal,
      protein,
      fat,
      carbs,
      ...(alcohol !== undefined ? { alcohol } : {}),
    });
    if (inferredAlcohol !== undefined) {
      per100g.alcohol = inferredAlcohol;
    }
    const atwaterWarning = computeAtwaterWarning(per100g);

    const glycemicIndex =
      typeof raw.glycemicIndex === "number" && Number.isFinite(raw.glycemicIndex)
        ? Math.min(100, Math.max(0, Math.round(raw.glycemicIndex)))
        : undefined;

    normalized.push({
      name,
      estimatedGrams,
      per100g,
      ...(glycemicIndex !== undefined ? { glycemicIndex } : {}),
      confidence: normalizeAiConfidence(raw.confidence),
      ...(notes ? { notes } : {}),
      ...(atwaterWarning ? { atwaterWarning } : {}),
    });
  }

  return normalized;
}

export interface AiMealTotalCap {
  items: AiRecognizedFoodItem[];
  /** The food total in grams before scaling; absent when the meal was within the cap. */
  scaledFromGrams?: number;
}

/**
 * Scales food items down proportionally when their total exceeds what one photo of a meal can
 * realistically hold. Alcoholic drinks are left as they are and do not count towards the total.
 */
export function capAiMealTotalGrams(
  items: readonly AiRecognizedFoodItem[],
  maxGrams: number = AI_MEAL_MAX_TOTAL_GRAMS,
): AiMealTotalCap {
  const isDrink = (item: AiRecognizedFoodItem) => (item.per100g.alcohol ?? 0) > 0;
  const foodGrams = items.reduce((sum, item) => (isDrink(item) ? sum : sum + item.estimatedGrams), 0);
  if (foodGrams <= maxGrams) {
    return { items: [...items] };
  }
  const factor = maxGrams / foodGrams;
  return {
    items: items.map((item) =>
      isDrink(item) ? item : { ...item, estimatedGrams: Math.max(1, Math.round(item.estimatedGrams * factor)) },
    ),
    scaledFromGrams: foodGrams,
  };
}

export interface RawAiNutritionLabelInput {
  per100g?: {
    kcal?: unknown;
    protein?: unknown;
    fat?: unknown;
    carbs?: unknown;
    fiber?: unknown;
    sugars?: unknown;
    saturatedFat?: unknown;
    salt?: unknown;
  } | null;
  servingGrams?: unknown;
  servingLabel?: unknown;
  confidence?: unknown;
  warnings?: unknown;
}

export interface NormalizedAiNutritionLabel {
  per100g: AiNutritionLabelPer100g;
  servingGrams?: number;
  servingLabel?: string;
  atwaterWarning?: string;
  confidence: AiConfidence;
  warnings: string[];
}

/**
 * Normalizes raw Gemini nutrition-label output using the same physiological bounds, rounding,
 * macro-sum guard, and Atwater sanity check as on-device `parseNutritionLabelText`.
 */
export function normalizeAiNutritionLabel(raw: RawAiNutritionLabelInput): NormalizedAiNutritionLabel {
  const per100g: AiNutritionLabelPer100g = {};
  const normalizationWarnings: string[] = [];
  const rawMacros = raw.per100g && typeof raw.per100g === "object" ? raw.per100g : undefined;

  if (rawMacros) {
    if (isFiniteNonNegative(rawMacros.kcal)) {
      const rounded = roundKcal(rawMacros.kcal);
      if (rounded <= AI_MAX_KCAL_PER_100G) {
        per100g.kcal = rounded;
      } else {
        normalizationWarnings.push(
          `Ignored out-of-range energy reading (${rounded} kcal/100g). Please enter manually.`,
        );
      }
    }

    const coreKeys = ["protein", "fat", "carbs"] as const;
    for (const key of coreKeys) {
      const value = rawMacros[key];
      if (!isFiniteNonNegative(value)) continue;
      const rounded = roundMacro(value);
      if (rounded <= AI_MAX_SINGLE_MACRO_PER_100G) {
        per100g[key] = rounded;
      } else {
        normalizationWarnings.push(`Ignored out-of-range ${key} reading (${rounded} g/100g). Please enter manually.`);
      }
    }

    const extendedMacroKeys = ["fiber", "sugars", "saturatedFat"] as const;
    for (const key of extendedMacroKeys) {
      const value = rawMacros[key];
      if (!isFiniteNonNegative(value)) continue;
      const rounded = roundMacro(value);
      if (rounded <= AI_MAX_SINGLE_MACRO_PER_100G) {
        per100g[key] = rounded;
      }
    }

    if (isFiniteNonNegative(rawMacros.salt)) {
      const rounded = roundSalt(rawMacros.salt);
      if (rounded <= AI_MAX_SINGLE_MACRO_PER_100G) {
        per100g.salt = rounded;
      }
    }
  }

  const macroSum = (per100g.protein ?? 0) + (per100g.fat ?? 0) + (per100g.carbs ?? 0);
  if (macroSum > AI_MAX_MACRO_SUM_PER_100G) {
    delete per100g.protein;
    delete per100g.fat;
    delete per100g.carbs;
    normalizationWarnings.push(
      `Parsed macros summed to ${roundMacro(macroSum)} g per 100 g (>105 g). Cleared macros for manual review.`,
    );
  }

  let atwaterWarning: string | undefined;
  if (
    per100g.kcal !== undefined &&
    per100g.protein !== undefined &&
    per100g.fat !== undefined &&
    per100g.carbs !== undefined
  ) {
    const expectedKcal = Math.round(4 * per100g.protein + 9 * per100g.fat + 4 * per100g.carbs);
    const absDiff = Math.abs(per100g.kcal - expectedKcal);
    const diffRatio = absDiff / Math.max(per100g.kcal, 1);
    if (absDiff > 15 && diffRatio > AI_ATWATER_TOLERANCE) {
      atwaterWarning = `Calories (${per100g.kcal} kcal) differ from macro math (~${expectedKcal} kcal). Please verify before saving.`;
    }
  }

  let servingGrams: number | undefined;
  let servingLabel: string | undefined;
  if (
    typeof raw.servingGrams === "number" &&
    Number.isFinite(raw.servingGrams) &&
    raw.servingGrams >= 1 &&
    raw.servingGrams <= AI_LABEL_MAX_SERVING_GRAMS
  ) {
    const rounded = Math.round(raw.servingGrams);
    servingGrams = rounded;
    const trimmedLabel =
      typeof raw.servingLabel === "string" ? raw.servingLabel.trim().slice(0, AI_LABEL_MAX_SERVING_LABEL_LENGTH) : "";
    servingLabel = trimmedLabel || `porcja (${rounded} g)`;
  }

  const coreCount =
    (per100g.kcal !== undefined ? 1 : 0) +
    (per100g.protein !== undefined ? 1 : 0) +
    (per100g.fat !== undefined ? 1 : 0) +
    (per100g.carbs !== undefined ? 1 : 0);

  const reportedConfidence = normalizeAiConfidence(raw.confidence);
  let confidence: AiConfidence;
  if (coreCount === 4 && !atwaterWarning) {
    confidence = reportedConfidence;
  } else if (coreCount >= 2) {
    confidence = reportedConfidence === "low" ? "low" : "medium";
  } else {
    confidence = "low";
  }

  const warnings: string[] = [];
  const seenWarnings = new Set<string>();
  const pushWarning = (entry: unknown) => {
    if (warnings.length >= AI_LABEL_MAX_WARNINGS) return;
    if (typeof entry !== "string") return;
    const trimmed = entry.trim().slice(0, AI_LABEL_MAX_WARNING_LENGTH);
    if (!trimmed || seenWarnings.has(trimmed)) return;
    seenWarnings.add(trimmed);
    warnings.push(trimmed);
  };
  for (const w of normalizationWarnings) pushWarning(w);
  if (Array.isArray(raw.warnings)) {
    for (const w of raw.warnings) pushWarning(w);
  }

  return {
    per100g,
    ...(servingGrams !== undefined ? { servingGrams } : {}),
    ...(servingLabel !== undefined ? { servingLabel } : {}),
    ...(atwaterWarning !== undefined ? { atwaterWarning } : {}),
    confidence,
    warnings,
  };
}

export interface AiProfitSummaryInput {
  requests: number;
  successCount?: number;
  estimatedCostUsd: number;
  grossRevenueUsd: number;
  creditPriceUsd: number;
  paymentFeeRate: number;
}

export interface AiProfitSummary {
  avgCostPerRequestUsd: number;
  netRevenueUsd: number;
  netProfitUsd: number;
  unitNetRevenueUsd: number;
  unitProfitUsd: number;
  unitMarginPct: number;
}

function roundUsd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function roundPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Computes realized net profit and per-snap unit economics safely with finite rounding.
 */
export function computeAiProfitSummary(input: AiProfitSummaryInput): AiProfitSummary {
  const rawSuccessCount = input.successCount !== undefined ? input.successCount : input.requests;
  const safeSuccessCount = Number.isFinite(rawSuccessCount) && rawSuccessCount > 0 ? Math.floor(rawSuccessCount) : 0;
  const estimatedCostUsd =
    Number.isFinite(input.estimatedCostUsd) && input.estimatedCostUsd > 0 ? input.estimatedCostUsd : 0;
  const grossRevenueUsd =
    Number.isFinite(input.grossRevenueUsd) && input.grossRevenueUsd > 0 ? input.grossRevenueUsd : 0;
  const creditPriceUsd = Number.isFinite(input.creditPriceUsd) && input.creditPriceUsd > 0 ? input.creditPriceUsd : 0;
  const paymentFeeRate = Number.isFinite(input.paymentFeeRate) ? Math.min(1, Math.max(0, input.paymentFeeRate)) : 0;

  const avgCostPerRequestUsd = safeSuccessCount > 0 ? roundUsd(estimatedCostUsd / safeSuccessCount) : 0;
  const netRevenueUsd = roundUsd(grossRevenueUsd * (1 - paymentFeeRate));
  const netProfitUsd = roundUsd(netRevenueUsd - estimatedCostUsd);
  const unitNetRevenueUsd = roundUsd(creditPriceUsd * (1 - paymentFeeRate));
  const unitProfitUsd = roundUsd(unitNetRevenueUsd - avgCostPerRequestUsd);
  const unitMarginPct = unitNetRevenueUsd > 0 ? roundPct((unitProfitUsd / unitNetRevenueUsd) * 100) : 0;

  return {
    avgCostPerRequestUsd,
    netRevenueUsd,
    netProfitUsd,
    unitNetRevenueUsd,
    unitProfitUsd,
    unitMarginPct,
  };
}
