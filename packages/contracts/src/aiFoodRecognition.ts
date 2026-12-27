import { z } from "zod";
import { roundKcal, roundMacro } from "./nutrition";
import { DateKeySchema, type Macros, MacrosSchema } from "./schemas";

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

const AI_MAX_ITEMS = 20;
const AI_MAX_ITEM_NAME_LENGTH = 120;
const AI_MAX_ITEM_NOTES_LENGTH = 160;
const AI_MAX_ESTIMATED_GRAMS = 5000;
const AI_MAX_KCAL_PER_100G = 900;
const AI_MAX_MACRO_SUM_PER_100G = 105;
const AI_ATWATER_TOLERANCE = 0.25;

export const AiPhotoMimeTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
export type AiPhotoMimeType = z.infer<typeof AiPhotoMimeTypeSchema>;

export const AiConfidenceSchema = z.enum(["high", "medium", "low"]);
export type AiConfidence = z.infer<typeof AiConfidenceSchema>;

const AI_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export const AiFoodPhotoRequestSchema = z.object({
  imageBase64: z
    .string()
    .min(16)
    .max(AI_PHOTO_MAX_BASE64_LENGTH)
    .regex(AI_BASE64_RE, "Expected standard base64 string")
    .refine((value) => value.length % 4 === 0, "Base64 length must be a multiple of 4"),
  mimeType: AiPhotoMimeTypeSchema,
  note: z.string().trim().max(AI_PHOTO_MAX_NOTE_LENGTH).optional(),
  locale: z.enum(["pl", "en"]).optional(),
});
export type AiFoodPhotoRequest = z.infer<typeof AiFoodPhotoRequestSchema>;

export const AiRecognizedFoodItemSchema = z.object({
  name: z.string().trim().min(1).max(AI_MAX_ITEM_NAME_LENGTH),
  estimatedGrams: z.number().positive().max(AI_MAX_ESTIMATED_GRAMS),
  per100g: MacrosSchema,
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

export const AiCreditsBalanceResponseSchema = z.object({
  ok: z.literal(true),
  balance: z.number().int().min(0),
  totalGranted: z.number().int().min(0),
  totalSpent: z.number().int().min(0),
  initialFreeGrant: z.number().int().min(0),
  dailyUsageLast7d: z.array(AiCreditsDailyUsagePointSchema).length(7).optional(),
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
  } | null;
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
 * Returns an Atwater consistency warning when kcal deviates > 25% from 4*P + 9*F + 4*C.
 */
export function computeAtwaterWarning(per100g: Macros): string | undefined {
  const expectedKcal = 4 * per100g.protein + 9 * per100g.fat + 4 * per100g.carbs;
  const diffRatio = Math.abs(per100g.kcal - expectedKcal) / Math.max(per100g.kcal, 1);
  if (diffRatio > AI_ATWATER_TOLERANCE) {
    return `Calories (${per100g.kcal} kcal) differ from macro math (~${Math.round(expectedKcal)} kcal).`;
  }
  return undefined;
}

/**
 * Filters out invalid or physically impossible AI food items, normalizes rounding,
 * and attaches an Atwater consistency warning when kcal deviates > 25% from 4*P + 9*F + 4*C.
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

    const per100g: Macros = { kcal, protein, fat, carbs };
    const atwaterWarning = computeAtwaterWarning(per100g);

    const notes = typeof raw.notes === "string" ? raw.notes.trim().slice(0, AI_MAX_ITEM_NOTES_LENGTH) : "";

    normalized.push({
      name,
      estimatedGrams,
      per100g,
      confidence: normalizeAiConfidence(raw.confidence),
      ...(notes ? { notes } : {}),
      ...(atwaterWarning ? { atwaterWarning } : {}),
    });
  }

  return normalized;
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
