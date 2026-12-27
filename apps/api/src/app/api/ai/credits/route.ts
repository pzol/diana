import type { NextResponse } from "next/server";
import { AiCreditsBalanceResponseSchema } from "@diana/contracts";
import { getOrCreateAiCredits } from "@/lib/aiCreditsDb";
import { extractBearerToken, getAuthSessionByToken } from "@/lib/authDb";
import { jsonNoStore, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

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

      const credits = await getOrCreateAiCredits(client, session.ownerId);
      const validated = AiCreditsBalanceResponseSchema.parse({
        ok: true,
        ...credits,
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
