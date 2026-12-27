import { GetShareResponseSchema, ShareIdSchema } from "@diana/contracts";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getSharedMeal } from "@/lib/shareDb";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function GET(request: Request, context: { params: Promise<{ shareId: string }> }) {
  return withOtelRoute("GET /api/shares/[shareId]", request, async () => {
    const rl = checkRateLimit(request, "share");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    const { shareId } = await context.params;
    const parsedId = ShareIdSchema.safeParse(shareId);
    if (!parsedId.success) {
      return jsonWithCors({ ok: false, error: "Invalid share ID" }, 400, request);
    }

    try {
      const { client } = getDefaultSyncDb();
      const record = await getSharedMeal(client, parsedId.data);
      if (!record) {
        return jsonWithCors({ ok: false, error: "Shared meal not found" }, 404, request);
      }

      const validated = GetShareResponseSchema.parse({ ok: true, ...record });
      const res = jsonWithCors(validated, 200, request);
      res.headers.set("Cache-Control", "public, max-age=3600, immutable");
      return res;
    } catch {
      return jsonWithCors({ ok: false, error: "Share service temporarily unavailable" }, 503, request);
    }
  });
}
