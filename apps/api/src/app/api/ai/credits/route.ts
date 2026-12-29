import type { NextResponse } from "next/server";
import { AiCreditsBalanceResponseSchema, clampTzOffsetMinutes } from "@diana/contracts";
import { getAiCreditsDailyUsage, getOrCreateAiCredits, getPendingAiCreditRequest } from "@/lib/aiCreditsDb";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

const STRICT_INT_RE = /^-?\d+$/;

function parseTzOffsetMinutes(request: Request): number {
  const raw = new URL(request.url).searchParams.get("tzOffsetMinutes")?.trim();
  if (!raw || !STRICT_INT_RE.test(raw)) {
    return 0;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed)) {
    return 0;
  }
  return clampTzOffsetMinutes(parsed);
}

export function OPTIONS(request: Request): NextResponse {
  return optionsCors(request);
}

export async function GET(request: Request): Promise<NextResponse> {
  return withOtelRoute("GET /api/ai/credits", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "ai-credits");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const bearerToken = extractBearerToken(request);
    if (!bearerToken) {
      return jsonNoStore({ ok: false, error: "Authentication required" }, 401, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const session = await getAuthSessionByToken(client, bearerToken);
      if (!session) {
        return jsonNoStore({ ok: false, error: "Invalid or expired session token" }, 401, request);
      }

      const tzOffsetMinutes = parseTzOffsetMinutes(request);
      const credits = await getOrCreateAiCredits(client, session.ownerId);
      const [dailyUsageLast7d, pendingRequest] = await Promise.all([
        getAiCreditsDailyUsage(client, session.ownerId, {
          days: 7,
          tzOffsetMinutes,
        }),
        getPendingAiCreditRequest(client, session.ownerId),
      ]);
      const validated = AiCreditsBalanceResponseSchema.parse({
        ok: true,
        ...credits,
        dailyUsageLast7d,
        pendingRequest,
      });

      addAttrs({
        "ai.credits_remaining": validated.balance,
        "ai.credits_spent": validated.totalSpent,
      });

      return jsonNoStore(validated, 200, request);
    } catch {
      return jsonNoStore({ ok: false, error: "AI credits service temporarily unavailable" }, 503, request);
    }
  });
}
