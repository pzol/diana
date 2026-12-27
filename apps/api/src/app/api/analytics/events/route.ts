import {
  APP_ANALYTICS_MAX_BODY_BYTES,
  AppAnalyticsBatchRequestSchema,
  AppAnalyticsBatchResponseSchema,
} from "@diana/contracts";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { ingestAnalyticsBatch } from "@/lib/diagnosticsDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/analytics/events", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "analytics");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let rawText: string;
    try {
      rawText = await readBoundedText(request, APP_ANALYTICS_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonWithCors(
          { ok: false, error: `Analytics batch exceeds ${APP_ANALYTICS_MAX_BODY_BYTES} byte limit` },
          413,
          request,
        );
      }
      return jsonWithCors({ ok: false, error: "Invalid request body" }, 400, request);
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return jsonWithCors({ ok: false, error: "Invalid JSON body" }, 400, request);
    }

    const parsed = AppAnalyticsBatchRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonWithCors(
        {
          ok: false,
          error: "Invalid analytics batch payload",
          issues: parsed.error.issues,
        },
        400,
        request,
      );
    }

    if (parsed.data.consent.analytics !== true) {
      return jsonWithCors({ ok: false, error: "Analytics consent is required" }, 400, request);
    }

    addAttrs({
      "analytics.platform": parsed.data.user_properties.platform,
      "analytics.app_version": parsed.data.user_properties.app_version,
      "analytics.events_in": parsed.data.events.length,
    });

    try {
      const { client } = getDefaultSyncDb();
      const result = await ingestAnalyticsBatch(client, parsed.data);
      const validated = AppAnalyticsBatchResponseSchema.parse(result);
      addAttrs({
        "analytics.accepted": validated.accepted,
        "analytics.dropped": validated.dropped,
      });
      return jsonWithCors(validated, 202, request);
    } catch {
      return jsonWithCors({ ok: false, error: "Analytics database temporarily unavailable" }, 503, request);
    }
  });
}
