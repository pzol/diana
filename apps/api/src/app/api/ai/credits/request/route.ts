import type { NextResponse } from "next/server";
import { AiCreditRequestCreateBodySchema, AiCreditRequestCreateResponseSchema } from "@diana/contracts";
import { createAiCreditRequest } from "@/lib/aiCreditsDb";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const MAX_REQUEST_BODY_BYTES = 4096;
const WEBHOOK_TIMEOUT_MS = 3000;

interface CreditRequestWebhookPayload {
  event: "ai_credit_request";
  requestId: string;
  ownerId: string;
  requestedAmount: number;
  note: string | null;
  createdAt: string;
}

function fireCreditRequestWebhook(payload: CreditRequestWebhookPayload): void {
  const webhookUrl = process.env.DIANA_CREDIT_REQUEST_WEBHOOK_URL?.trim();
  if (!webhookUrl) return;
  if (!webhookUrl.startsWith("https://") && !webhookUrl.startsWith("http://")) return;

  void fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
  }).catch(() => {
    // Best-effort notification: ignore network/HTTP failures and never log secrets.
  });
}

export function OPTIONS(request: Request): NextResponse {
  return optionsCors(request);
}

export async function POST(request: Request): Promise<NextResponse> {
  return withOtelRoute("POST /api/ai/credits/request", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "ai-credits-request");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const bearerToken = extractBearerToken(request);
    if (!bearerToken) {
      return jsonNoStore({ ok: false, error: "Authentication required" }, 401, request);
    }

    let ownerId: string;
    let client: ReturnType<typeof getDefaultSyncDb>["client"];
    try {
      client = getDefaultSyncDb().client;
      const session = await getAuthSessionByToken(client, bearerToken);
      if (!session) {
        return jsonNoStore({ ok: false, error: "Invalid or expired session token" }, 401, request);
      }
      ownerId = session.ownerId;
    } catch {
      return jsonNoStore({ ok: false, error: "AI credits service temporarily unavailable" }, 503, request);
    }

    let rawText: string;
    try {
      rawText = await readBoundedText(request, MAX_REQUEST_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonNoStore({ ok: false, error: "Request body too large" }, 413, request);
      }
      return jsonNoStore({ ok: false, error: "Invalid request body" }, 400, request);
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawText);
    } catch {
      return jsonNoStore({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    const parsed = AiCreditRequestCreateBodySchema.safeParse(rawJson);
    if (!parsed.success) {
      return jsonNoStore({ ok: false, error: "Invalid credit request payload" }, 400, request);
    }

    try {
      const result = await createAiCreditRequest(client, ownerId, parsed.data.requestedAmount, {
        note: parsed.data.note,
      });
      const validated = AiCreditRequestCreateResponseSchema.parse({
        ok: true,
        alreadyPending: result.alreadyPending,
        request: result.request,
      });

      addAttrs({
        "ai.credit_request_amount": validated.request.requestedAmount,
        "ai.credit_request_already_pending": validated.alreadyPending,
      });

      if (!validated.alreadyPending) {
        fireCreditRequestWebhook({
          event: "ai_credit_request",
          requestId: validated.request.id,
          ownerId,
          requestedAmount: validated.request.requestedAmount,
          note: validated.request.note,
          createdAt: validated.request.createdAt,
        });
      }

      return jsonNoStore(validated, validated.alreadyPending ? 200 : 201, request);
    } catch {
      return jsonNoStore({ ok: false, error: "AI credits service temporarily unavailable" }, 503, request);
    }
  });
}
