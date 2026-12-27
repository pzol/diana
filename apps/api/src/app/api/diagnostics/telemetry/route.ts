import { OtlpTelemetryRequestSchema, TELEMETRY_MAX_BODY_BYTES, TelemetryIntakeResponseSchema } from "@diana/contracts";
import { PayloadTooLargeError, readBoundedText } from "@/lib/bodyLimit";
import { jsonWithCors, optionsCors } from "@/lib/cors";
import { ingestTelemetryBatch } from "@/lib/diagnosticsDb";
import { withOtelRoute } from "@/lib/otel";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rateLimit";
import { getDefaultSyncDb } from "@/lib/syncDb";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export async function POST(request: Request) {
  return withOtelRoute("POST /api/diagnostics/telemetry", request, async (_trace, addAttrs) => {
    const rl = checkRateLimit(request, "diagnostics");
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSec, request);
    }

    let rawText: string;
    try {
      rawText = await readBoundedText(request, TELEMETRY_MAX_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return jsonWithCors(
          { ok: false, error: `Telemetry payload exceeds ${TELEMETRY_MAX_BODY_BYTES} byte limit` },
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

    const parsed = OtlpTelemetryRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonWithCors(
        {
          ok: false,
          error: "Invalid OTLP telemetry payload",
          issues: parsed.error.issues,
        },
        400,
        request,
      );
    }

    try {
      const { client } = getDefaultSyncDb();
      const result = await ingestTelemetryBatch(client, parsed.data);
      const validated = TelemetryIntakeResponseSchema.parse(result);
      addAttrs({
        "telemetry.spans_accepted": validated.accepted.spans,
        "telemetry.spans_dropped": validated.dropped.spans,
        "telemetry.logs_accepted": validated.accepted.logs,
        "telemetry.logs_dropped": validated.dropped.logs,
      });
      return jsonWithCors(validated, 202, request);
    } catch {
      return jsonWithCors({ ok: false, error: "Diagnostics database temporarily unavailable" }, 503, request);
    }
  });
}
