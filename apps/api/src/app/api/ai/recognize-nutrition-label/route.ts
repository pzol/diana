import type { NextResponse } from "next/server";
import {
  AI_PHOTO_MAX_BODY_BYTES,
  AiNutritionLabelRequestSchema,
  AiNutritionLabelResponseSchema,
} from "@diana/contracts";
import { AiGatewayError, getConfiguredGeminiModel, recognizeNutritionLabelWithGemini } from "@/lib/aiGateway";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { recordAiUsageEvent } from "@/lib/diagnosticsDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, checkRateLimitByKey, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const DEFAULT_AI_LABEL_DAILY_LIMIT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function getAiLabelDailyLimit(): number {
  const raw = process.env.DIANA_AI_LABEL_DAILY_LIMIT?.trim();
  if (!raw) return DEFAULT_AI_LABEL_DAILY_LIMIT;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_AI_LABEL_DAILY_LIMIT;
}

export function OPTIONS(request: Request): NextResponse {
  return optionsCors(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/ai/recognize-nutrition-label", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "ai-label");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const bearerToken = extractBearerToken(request);
    if (!bearerToken) {
      return jsonNoStore({ ok: false, error: "Authentication required" }, 401, request);
    }

    const { client } = getDefaultSyncDb();
    let session;
    try {
      session = await getAuthSessionByToken(client, bearerToken);
    } catch {
      return jsonNoStore({ ok: false, error: "Auth database temporarily unavailable" }, 503, request);
    }
    if (!session) {
      return jsonNoStore({ ok: false, error: "Invalid or expired session token" }, 401, request);
    }

    const ownerRl = checkRateLimitByKey(`ai-label-owner:${session.ownerId}`, {
      maxRequests: getAiLabelDailyLimit(),
      windowMs: DAY_MS,
    });
    if (!ownerRl.allowed) {
      return rateLimitedResponse(ownerRl.retryAfterSec, request);
    }

    let rawBody: string;
    try {
      rawBody = await readBoundedText(request, AI_PHOTO_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonNoStore({ ok: false, error: error.message }, 413, request);
      }
      return jsonNoStore({ ok: false, error: "Invalid request body" }, 400, request);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonNoStore({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    const parsed = AiNutritionLabelRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: "Invalid nutrition label request",
          issues: parsed.error.issues,
        },
        400,
        request,
      );
    }

    const model = getConfiguredGeminiModel();
    addAttrs({ "ai.model": model });

    const startedAtMs = Date.now();
    try {
      const recognition = await recognizeNutritionLabelWithGemini(parsed.data);
      const durationMs = Math.max(0, Date.now() - startedAtMs);

      try {
        await recordAiUsageEvent(client, {
          feature: "nutrition_label",
          model: recognition.model,
          inputTokens: recognition.usage.inputTokens,
          outputTokens: recognition.usage.outputTokens,
          cachedTokens: recognition.usage.cachedTokens,
          estimatedCostUsd: recognition.usage.estimatedCostUsd,
          durationMs,
          status: "success",
        });
      } catch {
        // Usage telemetry must never block the response.
      }

      const validated = AiNutritionLabelResponseSchema.parse({
        ok: true,
        per100g: recognition.per100g,
        ...(recognition.servingGrams !== undefined ? { servingGrams: recognition.servingGrams } : {}),
        ...(recognition.servingLabel !== undefined ? { servingLabel: recognition.servingLabel } : {}),
        ...(recognition.atwaterWarning !== undefined ? { atwaterWarning: recognition.atwaterWarning } : {}),
        confidence: recognition.confidence,
        warnings: recognition.warnings,
        model: recognition.model,
      });

      addAttrs({
        "ai.model": validated.model,
        "ai.confidence": validated.confidence,
        "ai.usage.input": recognition.usage.inputTokens,
        "ai.usage.output": recognition.usage.outputTokens,
        "ai.estimated_cost_usd": recognition.usage.estimatedCostUsd,
      });

      return jsonNoStore(validated, 200, request);
    } catch (error) {
      const durationMs = Math.max(0, Date.now() - startedAtMs);
      const errorUsage = error instanceof AiGatewayError ? error.usage : undefined;

      try {
        await recordAiUsageEvent(client, {
          feature: "nutrition_label",
          model,
          inputTokens: errorUsage?.inputTokens ?? 0,
          outputTokens: errorUsage?.outputTokens ?? 0,
          cachedTokens: errorUsage?.cachedTokens ?? 0,
          estimatedCostUsd: errorUsage?.estimatedCostUsd ?? 0,
          durationMs,
          status: "error",
        });
      } catch {
        // Best-effort telemetry.
      }

      if (error instanceof AiGatewayError) {
        addAttrs({ "ai.error_code": error.code });
        return jsonNoStore(
          {
            ok: false,
            error: error.message,
            code: error.code,
          },
          error.status,
          request,
        );
      }

      addAttrs({ "ai.error_code": "AI_UPSTREAM_ERROR" });
      return jsonNoStore(
        {
          ok: false,
          error: "AI nutrition label recognition failed. Please try again.",
          code: "AI_UPSTREAM_ERROR",
        },
        502,
        request,
      );
    }
  });
}
