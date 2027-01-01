import {
  normalizeAiConfidence,
  normalizeAiNutritionLabel,
  normalizeAiRecognizedItems,
  capAiMealTotalGrams,
  AI_MEAL_MAX_TOTAL_GRAMS,
  type AiConfidence,
  type AiFoodPhotoRequest,
  type AiNutritionLabelRequest,
  type AiPhotoMimeType,
  type AiRecognizedFoodItem,
  type NormalizedAiNutritionLabel,
  type RawAiItemInput,
  type RawAiNutritionLabelInput,
} from "@diana/contracts";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";
const DEFAULT_GEMINI_TIMEOUT_MS = 25_000;
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const DEFAULT_INPUT_USD_PER_1M = 0.3;
const DEFAULT_OUTPUT_USD_PER_1M = 2.5;
const DEFAULT_CACHED_USD_PER_1M = 0.075;

export interface GeminiModelPricing {
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  cachedUsdPer1M: number;
}

const MODEL_PRICING_TABLE: Record<string, GeminiModelPricing> = {
  "gemini-4-hydrogen": {
    inputUsdPer1M: DEFAULT_INPUT_USD_PER_1M,
    outputUsdPer1M: DEFAULT_OUTPUT_USD_PER_1M,
    cachedUsdPer1M: DEFAULT_CACHED_USD_PER_1M,
  },
  "gemini-2.5-flash": {
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 2.5,
    cachedUsdPer1M: 0.075,
  },
  "gemini-2.5-flash-lite": {
    inputUsdPer1M: 0.1,
    outputUsdPer1M: 0.4,
    cachedUsdPer1M: 0.025,
  },
};

export type AiGatewayErrorCode = "AI_NOT_CONFIGURED" | "AI_RATE_LIMITED" | "AI_TIMEOUT" | "AI_UPSTREAM_ERROR";

export class AiGatewayError extends Error {
  readonly status: 429 | 502 | 503 | 504;
  readonly code: AiGatewayErrorCode;
  readonly usage?: AiGatewayUsage;

  constructor(message: string, status: 429 | 502 | 503 | 504, code: AiGatewayErrorCode, usage?: AiGatewayUsage) {
    super(message);
    this.name = "AiGatewayError";
    this.status = status;
    this.code = code;
    if (usage) {
      this.usage = usage;
    }
  }
}

export interface AiGatewayUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimatedCostUsd: number;
}

export interface RecognizeFoodResult {
  mealTitle: string;
  items: AiRecognizedFoodItem[];
  confidence: AiConfidence;
  warnings: string[];
  model: string;
  usage: AiGatewayUsage;
}

export interface RecognizeNutritionLabelResult extends NormalizedAiNutritionLabel {
  model: string;
  usage: AiGatewayUsage;
}

export interface RecognizeFoodOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

type TestRecognizerOverride = (
  request: AiFoodPhotoRequest,
  opts?: RecognizeFoodOptions,
) => Promise<RecognizeFoodResult>;

type TestLabelRecognizerOverride = (
  request: AiNutritionLabelRequest,
  opts?: RecognizeFoodOptions,
) => Promise<RecognizeNutritionLabelResult>;

let testRecognizerOverride: TestRecognizerOverride | null = null;
let testLabelRecognizerOverride: TestLabelRecognizerOverride | null = null;

export function setAiGatewayForTests(override: TestRecognizerOverride | null): void {
  testRecognizerOverride = override;
}

export function setAiLabelGatewayForTests(override: TestLabelRecognizerOverride | null): void {
  testLabelRecognizerOverride = override;
}

export function getConfiguredGeminiModel(): string {
  return process.env.DIANA_GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

export function parseNonNegativeFloatEnv(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function getGeminiModelPricing(model: string): GeminiModelPricing {
  const base = MODEL_PRICING_TABLE[model] ?? {
    inputUsdPer1M: DEFAULT_INPUT_USD_PER_1M,
    outputUsdPer1M: DEFAULT_OUTPUT_USD_PER_1M,
    cachedUsdPer1M: DEFAULT_CACHED_USD_PER_1M,
  };

  return {
    inputUsdPer1M: parseNonNegativeFloatEnv("DIANA_GEMINI_INPUT_USD_PER_1M") ?? base.inputUsdPer1M,
    outputUsdPer1M: parseNonNegativeFloatEnv("DIANA_GEMINI_OUTPUT_USD_PER_1M") ?? base.outputUsdPer1M,
    cachedUsdPer1M: parseNonNegativeFloatEnv("DIANA_GEMINI_CACHED_USD_PER_1M") ?? base.cachedUsdPer1M,
  };
}

export function computeGeminiCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const pricing = getGeminiModelPricing(model);
  const safeInput = Number.isFinite(inputTokens) && inputTokens > 0 ? Math.floor(inputTokens) : 0;
  const safeOutput = Number.isFinite(outputTokens) && outputTokens > 0 ? Math.floor(outputTokens) : 0;
  const safeCached =
    Number.isFinite(cachedTokens) && cachedTokens > 0 ? Math.min(safeInput, Math.floor(cachedTokens)) : 0;
  const uncachedInput = Math.max(0, safeInput - safeCached);

  const rawUsd =
    (uncachedInput * pricing.inputUsdPer1M +
      safeCached * pricing.cachedUsdPer1M +
      safeOutput * pricing.outputUsdPer1M) /
    1_000_000;

  if (!Number.isFinite(rawUsd) || rawUsd <= 0) return 0;
  return Math.round(rawUsd * 1_000_000) / 1_000_000;
}

const FOOD_RECOGNITION_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: ["mealTitle", "confidence", "warnings", "items"],
  properties: {
    mealTitle: { type: "STRING" },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    warnings: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["name", "estimatedGrams", "per100g", "confidence"],
        properties: {
          name: { type: "STRING" },
          estimatedGrams: { type: "NUMBER" },
          per100g: {
            type: "OBJECT",
            required: ["kcal", "protein", "fat", "carbs", "fiber", "alcohol"],
            properties: {
              kcal: { type: "NUMBER" },
              protein: { type: "NUMBER" },
              fat: { type: "NUMBER" },
              carbs: { type: "NUMBER" },
              fiber: { type: "NUMBER" },
              alcohol: { type: "NUMBER" },
            },
          },
          glycemicIndex: { type: "INTEGER" },
          confidence: { type: "STRING", enum: ["high", "medium", "low"] },
          notes: { type: "STRING" },
        },
      },
    },
  },
} as const;

function buildNutritionPrompt(locale?: "pl" | "en", note?: string): string {
  const langInstruction =
    locale === "pl"
      ? "Write mealTitle, item names, notes, and warnings in Polish."
      : locale === "en"
        ? "Write mealTitle, item names, notes, and warnings in English."
        : "Use Polish or English matching the user's note (default to Polish for Polish dishes, otherwise English).";

  const lines = [
    "You are a nutrition analysis assistant for a calorie and macro tracking app.",
    "Analyze the food photo and return an itemized breakdown of each visible food component.",
    langInstruction,
    "Estimate portions top-down, not item by item. First judge the total weight of food actually visible, using the plate, bowl, cutlery or hands for scale: a typical single restaurant plate or bowl holds about 350–550 g of food in total, a light plate less, a large or shared platter more. Then split that total among the components by the share of the plate each one visibly covers and its height, so the estimatedGrams of all items add up to that realistic total.",
    "Keep components that cover only a small part of the plate small: garnishes, sauces, dips, dressings and toppings are usually 5–30 g each. Fold tiny garnishes (herbs, seeds, a drizzle) into the item they sit on rather than listing them separately.",
    "For each item, estimate a realistic portion weight in grams (estimatedGrams) and accurate nutritional values per 100g (kcal, protein, fat, carbs, fiber, alcohol) consistent with Atwater factors (4*P + 9*F + 4*C + 7*A ≈ kcal). Estimate dietary fiber in grams per 100g (use 0 for pure animal foods, oils, and fats without plant ingredients). Always populate per100g.alcohol (pure ethanol in grams per 100g): use 0 for non-alcoholic foods and drinks; for any alcoholic beverage (wine, sangria, beer, cider, cocktails, spirits) compute from ABV% × 0.789 (e.g. 5% beer ≈ 3.9 g/100g, 7% sangria ≈ 5.5 g/100g, 13% wine ≈ 10.3 g/100g) and ensure kcal includes 7 kcal/g from alcohol.",
    "Also estimate glycemicIndex as an integer from 0 to 100 for each item (use 0 for zero-carb foods like meat, fish, eggs, and oils; omit if genuinely uncertain).",
    "Include short notes when helpful (e.g. estimated cooking oil, dressing, or preparation assumptions).",
    "Set confidence ('high', 'medium', or 'low') honestly. Add concise warnings if portion size, hidden fats/sauces, or image clarity make estimates uncertain.",
    "If no food or drink is recognizable in the image, return an empty items array and explain why in warnings.",
  ];

  if (note && note.trim().length > 0) {
    lines.push(`User context note: ${note.trim()}`);
  }

  return lines.join("\n");
}

const NUTRITION_LABEL_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: ["per100g", "confidence", "warnings"],
  properties: {
    per100g: {
      type: "OBJECT",
      properties: {
        kcal: { type: "NUMBER", nullable: true },
        protein: { type: "NUMBER", nullable: true },
        fat: { type: "NUMBER", nullable: true },
        carbs: { type: "NUMBER", nullable: true },
        fiber: { type: "NUMBER", nullable: true },
        sugars: { type: "NUMBER", nullable: true },
        saturatedFat: { type: "NUMBER", nullable: true },
        salt: { type: "NUMBER", nullable: true },
      },
    },
    servingGrams: { type: "NUMBER", nullable: true },
    servingLabel: { type: "STRING", nullable: true },
    confidence: { type: "STRING", enum: ["high", "medium", "low"] },
    warnings: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
} as const;

function buildNutritionLabelPrompt(locale?: "pl" | "en"): string {
  const langInstruction =
    locale === "pl"
      ? "Write warnings and servingLabel in Polish."
      : locale === "en"
        ? "Write warnings and servingLabel in English."
        : "Write warnings and servingLabel in the language printed on the label (default to Polish for Polish labels, otherwise English).";

  return [
    "You are a nutrition label OCR assistant for a calorie and macro tracking app.",
    "Read the printed Polish or EU nutrition facts table ('Wartość odżywcza' / 'Nutrition facts' / 'Nutrition information') in the image.",
    langInstruction,
    "Always prefer the per 100 g or per 100 ml column over per-portion or per-serving columns.",
    "Ignore '% RWS', '% RI', and '% DV' reference intake percentage columns.",
    "Extract per 100 g / 100 ml values into per100g: kcal, protein (Białko), fat (Tłuszcz), carbs (Węglowodany), and when present fiber (Błonnik), sugars (w tym cukry), saturatedFat (w tym kwasy tłuszczowe nasycone), and salt (Sól).",
    "If energy is printed only in kJ without kcal, convert it to kcal via kJ / 4.184. If both kJ and kcal are printed, read kcal directly.",
    "Treat values printed as '<0.5 g', '<0.1 g', or trace ('śladowe ilości' / 'trace') as 0.",
    "If a serving/portion weight in grams (or ml) is clearly printed (e.g. 'porcja 30 g', '1 batonik 45 g'), also return servingGrams and a concise servingLabel.",
    "Omit or set to null any field that is not printed or cannot be read reliably. Never guess or fabricate missing values.",
    "Set confidence ('high', 'medium', or 'low') honestly. If no nutrition facts table is visible or readable, return an empty per100g object, confidence 'low', and explain why in warnings.",
  ].join("\n");
}

function stripJsonCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1] ? match[1].trim() : trimmed;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError";
}

interface GeminiStructuredJsonCall {
  prompt: string;
  mimeType: AiPhotoMimeType;
  imageBase64: string;
  responseSchema: Record<string, unknown>;
  temperature: number;
  opts?: RecognizeFoodOptions;
}

interface GeminiStructuredJsonResult {
  parsed: Record<string, unknown>;
  model: string;
  usage: AiGatewayUsage;
}

async function callGeminiStructuredJson(call: GeminiStructuredJsonCall): Promise<GeminiStructuredJsonResult> {
  const apiKey = call.opts?.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiGatewayError("AI recognition is not configured on this server", 503, "AI_NOT_CONFIGURED");
  }

  const model = call.opts?.model?.trim() || getConfiguredGeminiModel();
  const timeoutMs = call.opts?.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const fetchImpl = call.opts?.fetchImpl ?? fetch;

  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
  const payload = {
    contents: [
      {
        role: "user",
        parts: [
          { text: call.prompt },
          {
            inline_data: {
              mime_type: call.mimeType,
              data: call.imageBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: call.responseSchema,
      temperature: call.temperature,
    },
  };

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new AiGatewayError("AI recognition timed out. Please try again.", 504, "AI_TIMEOUT");
    }
    throw new AiGatewayError("AI recognition service is temporarily unavailable.", 502, "AI_UPSTREAM_ERROR");
  }

  if (response.status === 429) {
    throw new AiGatewayError("AI service is temporarily busy. Please try again shortly.", 429, "AI_RATE_LIMITED");
  }

  if (!response.ok) {
    throw new AiGatewayError("AI recognition failed upstream. Please try again.", 502, "AI_UPSTREAM_ERROR");
  }

  let body: GeminiGenerateContentResponse;
  try {
    body = (await response.json()) as GeminiGenerateContentResponse;
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new AiGatewayError("AI recognition timed out. Please try again.", 504, "AI_TIMEOUT");
    }
    throw new AiGatewayError("AI service returned an invalid response.", 502, "AI_UPSTREAM_ERROR");
  }

  const inputTokens = Math.max(0, Math.floor(Number(body.usageMetadata?.promptTokenCount ?? 0) || 0));
  const candidatesTokens = Math.max(0, Math.floor(Number(body.usageMetadata?.candidatesTokenCount ?? 0) || 0));
  const thoughtsTokens = Math.max(0, Math.floor(Number(body.usageMetadata?.thoughtsTokenCount ?? 0) || 0));
  const outputTokens = candidatesTokens + thoughtsTokens;
  const cachedTokens = Math.max(0, Math.floor(Number(body.usageMetadata?.cachedContentTokenCount ?? 0) || 0));
  const estimatedCostUsd = computeGeminiCostUsd(model, inputTokens, outputTokens, cachedTokens);
  const usage: AiGatewayUsage = {
    inputTokens,
    outputTokens,
    cachedTokens,
    estimatedCostUsd,
  };

  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const rawText = parts
    .map((p) => (typeof p.text === "string" ? p.text : ""))
    .join("")
    .trim();

  if (!rawText) {
    throw new AiGatewayError("AI service returned an empty response.", 502, "AI_UPSTREAM_ERROR", usage);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonCodeFence(rawText));
  } catch {
    throw new AiGatewayError("AI service returned malformed JSON.", 502, "AI_UPSTREAM_ERROR", usage);
  }

  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    throw new AiGatewayError("AI service returned an unexpected response structure.", 502, "AI_UPSTREAM_ERROR", usage);
  }

  return {
    parsed: parsedJson as Record<string, unknown>,
    model,
    usage,
  };
}

export async function recognizeFoodWithGemini(
  request: AiFoodPhotoRequest,
  opts?: RecognizeFoodOptions,
): Promise<RecognizeFoodResult> {
  if (testRecognizerOverride) {
    return testRecognizerOverride(request, opts);
  }

  const { parsed, model, usage } = await callGeminiStructuredJson({
    prompt: buildNutritionPrompt(request.locale, request.note),
    mimeType: request.mimeType,
    imageBase64: request.imageBase64,
    responseSchema: FOOD_RECOGNITION_RESPONSE_SCHEMA,
    temperature: 0.2,
    opts,
  });

  const rawObj = parsed as {
    mealTitle?: unknown;
    confidence?: unknown;
    warnings?: unknown;
    items?: unknown;
  };

  if (!Array.isArray(rawObj.items)) {
    throw new AiGatewayError("AI service returned an unexpected items structure.", 502, "AI_UPSTREAM_ERROR", usage);
  }

  const { items, scaledFromGrams } = capAiMealTotalGrams(normalizeAiRecognizedItems(rawObj.items as RawAiItemInput[]));

  const fallbackTitle = request.locale === "pl" ? "Rozpoznany posiłek" : "Recognized meal";
  const mealTitle =
    typeof rawObj.mealTitle === "string" && rawObj.mealTitle.trim().length > 0
      ? rawObj.mealTitle.trim().slice(0, 120)
      : fallbackTitle;

  const warnings: string[] = [];
  if (Array.isArray(rawObj.warnings)) {
    for (const w of rawObj.warnings) {
      if (warnings.length >= 10) break;
      if (typeof w === "string" && w.trim().length > 0) {
        warnings.push(w.trim().slice(0, 200));
      }
    }
  }
  if (scaledFromGrams !== undefined) {
    warnings.unshift(
      request.locale === "pl"
        ? `Porcje zmniejszono z ${scaledFromGrams} g do ${AI_MEAL_MAX_TOTAL_GRAMS} g łącznie – sprawdź wagi.`
        : `Portions scaled down from ${scaledFromGrams} g to ${AI_MEAL_MAX_TOTAL_GRAMS} g in total – check the weights.`,
    );
    warnings.splice(10);
  }

  return {
    mealTitle,
    items,
    confidence: normalizeAiConfidence(rawObj.confidence),
    warnings,
    model,
    usage,
  };
}

export async function recognizeNutritionLabelWithGemini(
  request: AiNutritionLabelRequest,
  opts?: RecognizeFoodOptions,
): Promise<RecognizeNutritionLabelResult> {
  if (testLabelRecognizerOverride) {
    return testLabelRecognizerOverride(request, opts);
  }

  const { parsed, model, usage } = await callGeminiStructuredJson({
    prompt: buildNutritionLabelPrompt(request.locale),
    mimeType: request.mimeType,
    imageBase64: request.imageBase64,
    responseSchema: NUTRITION_LABEL_RESPONSE_SCHEMA,
    temperature: 0.1,
    opts,
  });

  const normalized = normalizeAiNutritionLabel(parsed as RawAiNutritionLabelInput);

  return {
    ...normalized,
    model,
    usage,
  };
}
