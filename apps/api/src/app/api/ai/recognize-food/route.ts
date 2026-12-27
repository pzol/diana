import { randomUUID } from "node:crypto";
import type { NextResponse } from "next/server";
import { AI_PHOTO_MAX_BODY_BYTES, AiFoodPhotoRequestSchema, AiFoodPhotoResponseSchema } from "@diana/contracts";
import { deductAiCredit, refundAiCredit } from "@/lib/aiCreditsDb";
import { AiGatewayError, getConfiguredGeminiModel, recognizeFoodWithGemini } from "@/lib/aiGateway";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { recordAiUsageEvent } from "@/lib/diagnosticsDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request: Request): NextResponse {
  return optionsCors(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/ai/recognize-food", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "ai");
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

    const parsed = AiFoodPhotoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: "Invalid food photo request",
          issues: parsed.error.issues,
        },
        400,
        request,
      );
    }

    const requestId = randomUUID();
    const model = getConfiguredGeminiModel();
    addAttrs({ "ai.model": model });

    let deductResult: { ok: boolean; balance: number };
    try {
      deductResult = await deductAiCredit(client, session.ownerId, "food_photo_snap", `snap:${requestId}`);
    } catch {
      return jsonNoStore({ ok: false, error: "AI credits service temporarily unavailable" }, 503, request);
    }

    if (!deductResult.ok) {
      addAttrs({ "ai.credits_remaining": 0, "ai.status": "insufficient_credits" });
      try {
        await recordAiUsageEvent(client, {
          feature: "food_photo",
          model,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          estimatedCostUsd: 0,
          durationMs: 0,
          status: "insufficient_credits",
        });
      } catch {
        // Usage telemetry must never block the response.
      }
      return jsonNoStore(
        {
          ok: false,
          error: "Out of AI credits",
          code: "INSUFFICIENT_CREDITS",
          creditsRemaining: 0,
        },
        402,
        request,
      );
    }

    const startedAtMs = Date.now();
    try {
      const recognition = await recognizeFoodWithGemini(parsed.data);
      const durationMs = Math.max(0, Date.now() - startedAtMs);

      try {
        await recordAiUsageEvent(client, {
          feature: "food_photo",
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

      const validated = AiFoodPhotoResponseSchema.parse({
        ok: true,
        mealTitle: recognition.mealTitle,
        items: recognition.items,
        confidence: recognition.confidence,
        warnings: recognition.warnings,
        model: recognition.model,
        creditsRemaining: deductResult.balance,
      });

      addAttrs({
        "ai.model": validated.model,
        "ai.item_count": validated.items.length,
        "ai.credits_remaining": validated.creditsRemaining,
        "ai.usage.input": recognition.usage.inputTokens,
        "ai.usage.output": recognition.usage.outputTokens,
        "ai.estimated_cost_usd": recognition.usage.estimatedCostUsd,
      });

      return jsonNoStore(validated, 200, request);
    } catch (error) {
      const durationMs = Math.max(0, Date.now() - startedAtMs);
      let creditsRemaining = deductResult.balance;
      let refundSucceeded = false;
      const refundRefId = `refund:${requestId}`;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const refunded = await refundAiCredit(client, session.ownerId, "refund_upstream_error", refundRefId);
          creditsRemaining = refunded.balance;
          refundSucceeded = refunded.refunded || Boolean(refunded.alreadyRefunded);
          break;
        } catch (refundErr) {
          if (attempt === 1) {
            console.error("[ai/recognize-food] Failed to refund AI credit after retry", {
              requestId,
              error: refundErr instanceof Error ? refundErr.message : String(refundErr),
            });
            addAttrs({ "ai.refund_failed": true });
          }
        }
      }

      const errorUsage = error instanceof AiGatewayError ? error.usage : undefined;
      try {
        await recordAiUsageEvent(client, {
          feature: "food_photo",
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
        addAttrs({
          "ai.error_code": error.code,
          "ai.credits_remaining": creditsRemaining,
        });
        return jsonNoStore(
          {
            ok: false,
            error: error.message,
            code: error.code,
            creditsRemaining,
          },
          error.status,
          request,
        );
      }

      addAttrs({
        "ai.error_code": "AI_UPSTREAM_ERROR",
        "ai.credits_remaining": creditsRemaining,
      });
      return jsonNoStore(
        {
          ok: false,
          error: refundSucceeded
            ? "AI recognition failed. Your credit has been refunded."
            : "AI recognition failed. Please try again.",
          code: "AI_UPSTREAM_ERROR",
          creditsRemaining,
        },
        502,
        request,
      );
    }
  });
}
